import { DurableObject } from "cloudflare:workers";
import type { HandMotion } from "@/lib/pife/types";
import type {
  CfDurableObjectState,
  CfWebSocket,
  CfWebSocketPairConstructor,
  CloudflareWorkerEnv,
} from "./cloudflare-types";
import {
  buildChannelKey,
  parseWsRoute,
  roomSnapshotSignature,
  wsClientMessageSchema,
  type WsGame,
  type WsParsedRoute,
  type WsRoomSnapshot,
  type WsServerMessage,
} from "./protocol";
import {
  executeWsAction,
  formatWsDbError,
  resolveDatabaseUrl,
  syncAndInspectRoom,
  touchPlayerPresence,
  validateRoomMember,
} from "./room-engine.server";

type SocketAttachment = {
  route: WsParsedRoute;
  player_id?: string;
  player_secret?: string;
  memberVerified?: boolean;
};

type InternalNotifyBody =
  | { kind: "room"; game: WsGame; roomId: string }
  | { kind: "lobbies"; game: WsGame }
  | { kind: "motion"; game: "pife"; roomId: string; user_id: string; motion: HandMotion | null };

function safeSend(ws: CfWebSocket, message: WsServerMessage): void {
  try {
    ws.send(JSON.stringify(message));
  } catch {
    // Ignore closed sockets
  }
}

export class GameRoomHub extends DurableObject<CloudflareWorkerEnv> {
  private metaInitialized = false;

  constructor(ctx: CfDurableObjectState, env: CloudflareWorkerEnv) {
    super(ctx, env);
  }

  private ensureMetaTable(): void {
    if (this.metaInitialized) return;
    this.ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS hub_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)",
    );
    this.metaInitialized = true;
  }

  private getMeta(key: string): string | null {
    this.ensureMetaTable();
    const rows = this.ctx.storage.sql
      .exec<{ v: string }>("SELECT v FROM hub_meta WHERE k = ?", key)
      .toArray();
    return rows[0]?.v ?? null;
  }

  private setMeta(key: string, value: string): void {
    this.ensureMetaTable();
    this.ctx.storage.sql.exec("INSERT OR REPLACE INTO hub_meta (k, v) VALUES (?, ?)", key, value);
  }

  private saveRoute(route: WsParsedRoute): void {
    this.setMeta("route", JSON.stringify(route));
  }

  private loadRoute(): WsParsedRoute | null {
    const raw = this.getMeta("route");
    if (!raw) return null;
    try {
      return JSON.parse(raw) as WsParsedRoute;
    } catch {
      return null;
    }
  }

  private getDatabaseUrl(): string {
    return resolveDatabaseUrl(this.env);
  }

  private broadcast(message: WsServerMessage, exclude?: CfWebSocket): void {
    const encoded = JSON.stringify(message);
    for (const ws of this.ctx.getWebSockets()) {
      if (exclude && ws === exclude) continue;
      try {
        ws.send(encoded);
      } catch {
        // Ignore broken sockets
      }
    }
  }

  private async notifyOtherChannel(channelKey: string, body: InternalNotifyBody): Promise<void> {
    if (!this.env.ROOM_HUB) return;
    try {
      const stub = this.env.ROOM_HUB.get(this.env.ROOM_HUB.idFromName(channelKey));
      await stub.fetch("https://internal/notify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch {
      // Non-fatal cross-DO notification
    }
  }

  private async scheduleRoomSync(nextDelayMs: number | null): Promise<void> {
    if (nextDelayMs === null) {
      await this.ctx.storage.deleteAlarm();
      return;
    }
    await this.ctx.storage.setAlarm(Date.now() + nextDelayMs);
  }

  private async syncRoomAndBroadcast(
    game: WsGame,
    roomId: string,
    options: { runSync: boolean; forceBroadcast?: boolean; notifyLobbiesOnChange?: boolean },
  ): Promise<WsRoomSnapshot> {
    const { snapshot, nextSyncDelayMs } = await syncAndInspectRoom({
      databaseUrl: this.getDatabaseUrl(),
      game,
      room: roomId,
      runSync: options.runSync,
    });

    const sig = roomSnapshotSignature(snapshot);
    const prevSig = this.getMeta("last_sig");
    const changed = prevSig !== sig;
    if (changed) {
      this.setMeta("last_sig", sig);
    }

    if (changed || options.forceBroadcast) {
      this.broadcast({ type: "room_changed", ...snapshot });
      if (options.notifyLobbiesOnChange && changed) {
        await this.notifyOtherChannel(buildChannelKey(game), { kind: "lobbies", game });
      }
    }

    // Only keep alarms running when room still exists and has an active timer or connected viewers
    if (snapshot.deleted) {
      await this.scheduleRoomSync(null);
    } else if (nextSyncDelayMs !== null) {
      await this.scheduleRoomSync(nextSyncDelayMs);
    } else {
      await this.scheduleRoomSync(null);
    }

    return snapshot;
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    // Internal cross-DO / server-function notification endpoint
    if (url.pathname === "/notify" && request.method === "POST") {
      try {
        const body = (await request.json()) as InternalNotifyBody;
        if (body.kind === "lobbies") {
          this.saveRoute({
            kind: "lobbies",
            game: body.game,
            channelKey: buildChannelKey(body.game),
          });
          this.broadcast({ type: "lobbies_changed", game: body.game, ts: Date.now() });
          return new Response("ok");
        }
        if (body.kind === "motion") {
          this.broadcast({
            type: "motion",
            room: body.roomId,
            user_id: body.user_id,
            motion: body.motion,
          });
          return new Response("ok");
        }
        if (body.kind === "room") {
          this.saveRoute({
            kind: "room",
            game: body.game,
            roomId: body.roomId,
            channelKey: buildChannelKey(body.game, body.roomId),
          });
          await this.syncRoomAndBroadcast(body.game, body.roomId, {
            runSync: false,
            forceBroadcast: true,
          });
          return new Response("ok");
        }
      } catch (err) {
        console.error("[GameRoomHub] notify error:", err);
      }
      return new Response("ok");
    }

    const upgradeHeader = request.headers.get("upgrade");
    if (!upgradeHeader || upgradeHeader.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket upgrade", { status: 426 });
    }

    const route = parseWsRoute(url.pathname);
    if (!route) {
      return new Response("Invalid WebSocket channel", { status: 404 });
    }

    this.saveRoute(route);

    const WsPair = (globalThis as unknown as { WebSocketPair: CfWebSocketPairConstructor })
      .WebSocketPair;
    const pair = new WsPair();
    const client = pair[0];
    const server = pair[1];

    const attachment: SocketAttachment = { route };
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment(attachment);

    safeSend(server, {
      type: "connected",
      channel: route.channelKey,
      server_now: new Date().toISOString(),
    });

    if (route.kind === "room") {
      this.ctx.waitUntil(
        this.syncRoomAndBroadcast(route.game, route.roomId, {
          runSync: true,
          forceBroadcast: false,
          notifyLobbiesOnChange: true,
        }).catch(() => {}),
      );
    }

    return new Response(null, {
      status: 101,
      webSocket: client,
    } as ResponseInit & { webSocket: CfWebSocket });
  }

  override async webSocketMessage(
    ws: CfWebSocket,
    rawMessage: string | ArrayBuffer,
  ): Promise<void> {
    const text = typeof rawMessage === "string" ? rawMessage : new TextDecoder().decode(rawMessage);
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(text);
    } catch {
      safeSend(ws, { type: "error", error: "Mensagem JSON inválida." });
      return;
    }

    const parsed = wsClientMessageSchema.safeParse(parsedJson);
    if (!parsed.success) {
      safeSend(ws, { type: "error", error: "Formato de mensagem WebSocket inválido." });
      return;
    }

    const msg = parsed.data;
    const attachment = (ws.deserializeAttachment() as SocketAttachment | null) ?? null;
    const route = attachment?.route ?? this.loadRoute();
    if (!route) {
      safeSend(ws, { type: "error", error: "Canal WebSocket não inicializado." });
      return;
    }

    if (msg.type === "ping") {
      safeSend(ws, msg.ts !== undefined ? { type: "pong", ts: msg.ts } : { type: "pong" });
      return;
    }

    if (msg.type === "auth") {
      const nextAttachment: SocketAttachment = {
        route,
        player_id: msg.player_id,
        player_secret: msg.player_secret,
        memberVerified: false,
      };
      ws.serializeAttachment(nextAttachment);
      safeSend(ws, { type: "auth_ok", player_id: msg.player_id });

      if (route.kind === "room") {
        try {
          const dbUrl = this.getDatabaseUrl();
          await touchPlayerPresence({
            databaseUrl: dbUrl,
            game: route.game,
            room: route.roomId,
            player_id: msg.player_id,
            player_secret: msg.player_secret,
          });
          const verified = await validateRoomMember({
            databaseUrl: dbUrl,
            game: route.game,
            room: route.roomId,
            player_id: msg.player_id,
            player_secret: msg.player_secret,
          });
          if (verified) {
            nextAttachment.memberVerified = true;
            ws.serializeAttachment(nextAttachment);
          }
        } catch {
          // Non-fatal
        }
      }
      return;
    }

    if (msg.type === "heartbeat") {
      if (route.kind === "room" && attachment?.player_id && attachment.player_secret) {
        try {
          await touchPlayerPresence({
            databaseUrl: this.getDatabaseUrl(),
            game: route.game,
            room: route.roomId,
            player_id: attachment.player_id,
            player_secret: attachment.player_secret,
          });
        } catch {
          // Non-fatal
        }
      }
      return;
    }

    if (msg.type === "sync") {
      if (route.kind === "room") {
        try {
          await this.syncRoomAndBroadcast(route.game, route.roomId, {
            runSync: true,
            forceBroadcast: false,
            notifyLobbiesOnChange: true,
          });
        } catch {
          // Non-fatal
        }
      }
      return;
    }

    if (msg.type === "motion") {
      if (route.kind !== "room" || route.game !== "pife") return;
      if (!attachment?.player_id || !attachment.player_secret) return;

      let verified = Boolean(attachment.memberVerified);
      if (!verified) {
        try {
          verified = await validateRoomMember({
            databaseUrl: this.getDatabaseUrl(),
            game: "pife",
            room: route.roomId,
            player_id: attachment.player_id,
            player_secret: attachment.player_secret,
          });
          if (verified) {
            ws.serializeAttachment({ ...attachment, memberVerified: true });
          }
        } catch {
          verified = false;
        }
      }
      if (!verified) return;

      const motion: HandMotion | null =
        msg.kind === "idle"
          ? null
          : {
              kind: msg.kind,
              from_idx: msg.from_idx ?? 0,
              to_idx: msg.to_idx ?? 0,
              seq: msg.seq ?? Date.now(),
              updated_at: new Date().toISOString(),
            };
      this.broadcast(
        {
          type: "motion",
          room: route.roomId,
          user_id: attachment.player_id,
          motion,
        },
        ws,
      );
      return;
    }

    if (msg.type === "action") {
      const playerId = msg.player_id ?? attachment?.player_id;
      const playerSecret = msg.player_secret ?? attachment?.player_secret;
      if (!playerId || !playerSecret) {
        safeSend(ws, {
          type: "ack",
          reqId: msg.reqId,
          ok: false,
          error: "Sessão do jogador não autenticada no WebSocket.",
        });
        return;
      }

      const targetRoomId = route.kind === "room" ? route.roomId : msg.room;
      try {
        const result = await executeWsAction({
          databaseUrl: this.getDatabaseUrl(),
          game: route.game,
          action: msg.action,
          player_id: playerId,
          player_secret: playerSecret,
          room: targetRoomId,
          payload: msg.payload,
        });

        safeSend(ws, {
          type: "ack",
          reqId: msg.reqId,
          ok: true,
          id: result.id,
        });

        if (route.kind === "room") {
          await this.syncRoomAndBroadcast(route.game, route.roomId, {
            runSync: false,
            forceBroadcast: true,
            notifyLobbiesOnChange: false,
          });
          if (result.lobbyListChanged) {
            await this.notifyOtherChannel(buildChannelKey(route.game), {
              kind: "lobbies",
              game: route.game,
            });
          }
        } else {
          // Lobbies channel action (create / join / invite)
          this.broadcast({ type: "lobbies_changed", game: route.game, ts: Date.now() });
          if (result.affectedRoomId) {
            await this.notifyOtherChannel(buildChannelKey(route.game, result.affectedRoomId), {
              kind: "room",
              game: route.game,
              roomId: result.affectedRoomId,
            });
          }
        }
      } catch (error) {
        safeSend(ws, {
          type: "ack",
          reqId: msg.reqId,
          ok: false,
          error: formatWsDbError(error),
        });
      }
    }
  }

  override async webSocketClose(ws: CfWebSocket): Promise<void> {
    try {
      ws.close();
    } catch {
      // Already closed
    }
  }

  override async webSocketError(ws: CfWebSocket): Promise<void> {
    try {
      ws.close();
    } catch {
      // Already closed
    }
  }

  override async alarm(): Promise<void> {
    const route = this.loadRoute();
    if (!route || route.kind !== "room") return;
    try {
      await this.syncRoomAndBroadcast(route.game, route.roomId, {
        runSync: true,
        forceBroadcast: false,
        notifyLobbiesOnChange: true,
      });
    } catch (err) {
      console.error("[GameRoomHub] alarm sync error:", err);
    }
  }
}
