import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import type { HandMotion } from "@/lib/pife/types";
import type { LocalWsNotifyPayload } from "./notify.server";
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

interface NodeWsLike {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  on(event: "message", cb: (raw: unknown) => void): void;
  on(event: "close", cb: () => void): void;
  on(event: "error", cb: () => void): void;
}

interface NodeWssLike {
  handleUpgrade(
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    cb: (ws: NodeWsLike) => void,
  ): void;
  close(cb?: () => void): void;
}

type PeerState = {
  ws: NodeWsLike;
  route: WsParsedRoute;
  player_id?: string;
  player_secret?: string;
  memberVerified: boolean;
};

type ChannelBucket = {
  route: WsParsedRoute;
  peers: Set<PeerState>;
  lastSig: string | null;
  syncTimer: ReturnType<typeof setTimeout> | null;
};

const WS_OPEN = 1;

function safeSend(ws: NodeWsLike, message: WsServerMessage): void {
  if (ws.readyState !== WS_OPEN) return;
  try {
    ws.send(JSON.stringify(message));
  } catch {
    // Ignore closed sockets
  }
}

export class LocalWebSocketHub {
  private readonly channels = new Map<string, ChannelBucket>();
  private readonly getDbUrl: () => string;

  constructor(databaseUrlOverride?: string) {
    this.getDbUrl = () => (databaseUrlOverride ? databaseUrlOverride : resolveDatabaseUrl());
  }

  private getOrCreateBucket(route: WsParsedRoute): ChannelBucket {
    let bucket = this.channels.get(route.channelKey);
    if (!bucket) {
      bucket = {
        route,
        peers: new Set(),
        lastSig: null,
        syncTimer: null,
      };
      this.channels.set(route.channelKey, bucket);
    }
    return bucket;
  }

  private broadcast(channelKey: string, message: WsServerMessage, exclude?: PeerState): void {
    const bucket = this.channels.get(channelKey);
    if (!bucket) return;
    const encoded = JSON.stringify(message);
    for (const peer of bucket.peers) {
      if (exclude && peer === exclude) continue;
      if (peer.ws.readyState !== WS_OPEN) continue;
      try {
        peer.ws.send(encoded);
      } catch {
        // Ignore broken sockets
      }
    }
  }

  private scheduleBucketSync(bucket: ChannelBucket, delayMs: number | null): void {
    if (bucket.syncTimer) {
      clearTimeout(bucket.syncTimer);
      bucket.syncTimer = null;
    }
    if (delayMs === null || bucket.route.kind !== "room") return;
    const { game, roomId } = bucket.route;
    bucket.syncTimer = setTimeout(() => {
      bucket.syncTimer = null;
      void this.syncRoomAndBroadcast(game, roomId, {
        runSync: true,
        forceBroadcast: false,
        notifyLobbiesOnChange: true,
      }).catch(() => {});
    }, delayMs);
  }

  async syncRoomAndBroadcast(
    game: WsGame,
    roomId: string,
    options: { runSync: boolean; forceBroadcast?: boolean; notifyLobbiesOnChange?: boolean },
  ): Promise<WsRoomSnapshot> {
    const route: WsParsedRoute = {
      kind: "room",
      game,
      roomId,
      channelKey: buildChannelKey(game, roomId),
    };
    const bucket = this.getOrCreateBucket(route);
    const { snapshot, nextSyncDelayMs } = await syncAndInspectRoom({
      databaseUrl: this.getDbUrl(),
      game,
      room: roomId,
      runSync: options.runSync,
    });

    const sig = roomSnapshotSignature(snapshot);
    const changed = bucket.lastSig !== sig;
    if (changed) {
      bucket.lastSig = sig;
    }

    if (changed || options.forceBroadcast) {
      this.broadcast(route.channelKey, { type: "room_changed", ...snapshot });
      if (options.notifyLobbiesOnChange && changed) {
        this.broadcast(buildChannelKey(game), {
          type: "lobbies_changed",
          game,
          ts: Date.now(),
        });
      }
    }

    if (snapshot.deleted || (bucket.peers.size === 0 && snapshot.status !== "playing")) {
      this.scheduleBucketSync(bucket, null);
    } else {
      this.scheduleBucketSync(bucket, nextSyncDelayMs);
    }

    return snapshot;
  }

  async handleNotify(payload: LocalWsNotifyPayload): Promise<void> {
    if (payload.type === "lobbies_notify") {
      this.broadcast(buildChannelKey(payload.game), {
        type: "lobbies_changed",
        game: payload.game,
        ts: Date.now(),
      });
      return;
    }
    if (payload.type === "motion_notify") {
      this.broadcast(buildChannelKey("pife", payload.roomId), {
        type: "motion",
        room: payload.roomId,
        user_id: payload.user_id,
        motion: payload.motion,
      });
      return;
    }
    await this.syncRoomAndBroadcast(payload.game, payload.roomId, {
      runSync: false,
      forceBroadcast: true,
    });
  }

  attachPeer(ws: NodeWsLike, route: WsParsedRoute): void {
    const bucket = this.getOrCreateBucket(route);
    const peer: PeerState = {
      ws,
      route,
      memberVerified: false,
    };
    bucket.peers.add(peer);

    safeSend(ws, {
      type: "connected",
      channel: route.channelKey,
      server_now: new Date().toISOString(),
    });

    if (route.kind === "room") {
      void this.syncRoomAndBroadcast(route.game, route.roomId, {
        runSync: true,
        forceBroadcast: false,
        notifyLobbiesOnChange: true,
      }).catch(() => {});
    }

    ws.on("message", (raw) => {
      void this.handleMessage(peer, raw);
    });

    const cleanup = () => {
      bucket.peers.delete(peer);
      if (bucket.peers.size === 0 && bucket.route.kind === "lobbies") {
        this.channels.delete(bucket.route.channelKey);
      }
    };
    ws.on("close", cleanup);
    ws.on("error", cleanup);
  }

  private async handleMessage(peer: PeerState, raw: unknown): Promise<void> {
    const text =
      typeof raw === "string" ? raw : Buffer.isBuffer(raw) ? raw.toString("utf8") : String(raw);

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(text);
    } catch {
      safeSend(peer.ws, { type: "error", error: "Mensagem JSON inválida." });
      return;
    }

    const parsed = wsClientMessageSchema.safeParse(parsedJson);
    if (!parsed.success) {
      safeSend(peer.ws, { type: "error", error: "Formato de mensagem WebSocket inválido." });
      return;
    }

    const msg = parsed.data;
    const { route } = peer;

    if (msg.type === "ping") {
      safeSend(peer.ws, msg.ts !== undefined ? { type: "pong", ts: msg.ts } : { type: "pong" });
      return;
    }

    if (msg.type === "auth") {
      peer.player_id = msg.player_id;
      peer.player_secret = msg.player_secret;
      peer.memberVerified = false;
      safeSend(peer.ws, { type: "auth_ok", player_id: msg.player_id });

      if (route.kind === "room") {
        try {
          const dbUrl = this.getDbUrl();
          await touchPlayerPresence({
            databaseUrl: dbUrl,
            game: route.game,
            room: route.roomId,
            player_id: msg.player_id,
            player_secret: msg.player_secret,
          });
          peer.memberVerified = await validateRoomMember({
            databaseUrl: dbUrl,
            game: route.game,
            room: route.roomId,
            player_id: msg.player_id,
            player_secret: msg.player_secret,
          });
        } catch {
          // Non-fatal
        }
      }
      return;
    }

    if (msg.type === "heartbeat") {
      if (route.kind === "room" && peer.player_id && peer.player_secret) {
        try {
          await touchPlayerPresence({
            databaseUrl: this.getDbUrl(),
            game: route.game,
            room: route.roomId,
            player_id: peer.player_id,
            player_secret: peer.player_secret,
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
      if (!peer.player_id || !peer.player_secret) return;

      if (!peer.memberVerified) {
        try {
          peer.memberVerified = await validateRoomMember({
            databaseUrl: this.getDbUrl(),
            game: "pife",
            room: route.roomId,
            player_id: peer.player_id,
            player_secret: peer.player_secret,
          });
        } catch {
          peer.memberVerified = false;
        }
      }
      if (!peer.memberVerified) return;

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
        route.channelKey,
        {
          type: "motion",
          room: route.roomId,
          user_id: peer.player_id,
          motion,
        },
        peer,
      );
      return;
    }

    if (msg.type === "action") {
      const playerId = msg.player_id ?? peer.player_id;
      const playerSecret = msg.player_secret ?? peer.player_secret;
      if (!playerId || !playerSecret) {
        safeSend(peer.ws, {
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
          databaseUrl: this.getDbUrl(),
          game: route.game,
          action: msg.action,
          player_id: playerId,
          player_secret: playerSecret,
          room: targetRoomId,
          payload: msg.payload,
        });

        safeSend(peer.ws, {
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
            this.broadcast(buildChannelKey(route.game), {
              type: "lobbies_changed",
              game: route.game,
              ts: Date.now(),
            });
          }
        } else {
          this.broadcast(buildChannelKey(route.game), {
            type: "lobbies_changed",
            game: route.game,
            ts: Date.now(),
          });
          if (result.affectedRoomId) {
            await this.syncRoomAndBroadcast(route.game, result.affectedRoomId, {
              runSync: false,
              forceBroadcast: true,
              notifyLobbiesOnChange: false,
            });
          }
        }
      } catch (error) {
        safeSend(peer.ws, {
          type: "ack",
          reqId: msg.reqId,
          ok: false,
          error: formatWsDbError(error),
        });
      }
    }
  }

  dispose(): void {
    for (const bucket of this.channels.values()) {
      if (bucket.syncTimer) {
        clearTimeout(bucket.syncTimer);
        bucket.syncTimer = null;
      }
      for (const peer of bucket.peers) {
        try {
          peer.ws.close(1001, "Server shutdown");
        } catch {
          // Ignore
        }
      }
    }
    this.channels.clear();
  }
}

export async function attachLocalWebSocketServer(
  httpServer: {
    on(
      event: "upgrade",
      listener: (req: IncomingMessage, socket: Duplex, head: Buffer) => void,
    ): unknown;
    on(event: "close", listener: () => void): unknown;
  },
  databaseUrlOverride?: string,
): Promise<{ hub: LocalWebSocketHub; close: () => Promise<void> }> {
  // Dynamically load `ws` only in Node dev/test runtime (never bundled into Worker)
  const wsModName = "ws";
  const wsMod = (await import(/* @vite-ignore */ wsModName)) as {
    WebSocketServer: new (opts: { noServer: true }) => NodeWssLike;
  };
  const wss = new wsMod.WebSocketServer({ noServer: true });
  const hub = new LocalWebSocketHub(databaseUrlOverride);

  (
    globalThis as { __pifeWsNotify__?: (p: LocalWsNotifyPayload) => Promise<void> }
  ).__pifeWsNotify__ = (payload) => hub.handleNotify(payload);

  httpServer.on("upgrade", (req, socket, head) => {
    const pathname = new URL(req.url || "/", "http://localhost").pathname;
    if (!pathname.startsWith("/api/ws/")) return;

    const route = parseWsRoute(pathname);
    if (!route) {
      socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      hub.attachPeer(ws, route);
    });
  });

  const close = async () => {
    hub.dispose();
    await new Promise<void>((resolve) => wss.close(() => resolve()));
  };

  httpServer.on("close", () => {
    void close();
  });

  return { hub, close };
}
