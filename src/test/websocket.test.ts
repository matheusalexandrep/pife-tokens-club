import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { neon } from "@neondatabase/serverless";
import { attachLocalWebSocketServer } from "@/lib/ws/dev-hub.server";
import {
  buildChannelKey,
  buildWsPath,
  parseWsRoute,
  roomSnapshotSignature,
  type WsServerMessage,
} from "@/lib/ws/protocol";
import {
  computePifeNextSyncDelayMs,
  computePokerNextSyncDelayMs,
} from "@/lib/ws/room-engine.server";

describe("WebSocket protocol & timer scheduling", () => {
  it("parses valid Pife and Poker WebSocket paths and rejects invalid ones", () => {
    const roomId = "11111111-2222-3333-4444-555555555555";
    expect(parseWsRoute(buildWsPath("pife"))).toEqual({
      kind: "lobbies",
      game: "pife",
      channelKey: buildChannelKey("pife"),
    });
    expect(parseWsRoute(buildWsPath("poker"))).toEqual({
      kind: "lobbies",
      game: "poker",
      channelKey: buildChannelKey("poker"),
    });
    expect(parseWsRoute(buildWsPath("pife", roomId))).toEqual({
      kind: "room",
      game: "pife",
      roomId,
      channelKey: buildChannelKey("pife", roomId),
    });
    expect(parseWsRoute(buildWsPath("poker", roomId))).toEqual({
      kind: "room",
      game: "poker",
      roomId,
      channelKey: buildChannelKey("poker", roomId),
    });

    expect(parseWsRoute("/api/ws/pife/room/not-a-uuid")).toBeNull();
    expect(parseWsRoute("/api/ws/blackjack/lobbies")).toBeNull();
    expect(parseWsRoute("/other/path")).toBeNull();
  });

  it("produces stable signatures for room snapshots", () => {
    expect(
      roomSnapshotSignature({
        game: "poker",
        room: "r1",
        revision: 4,
        status: "playing",
        player_count: 3,
        phase: "flop",
      }),
    ).toBe("4:playing:3:flop");
    expect(
      roomSnapshotSignature({
        game: "pife",
        room: "r1",
        revision: 0,
        status: "deleted",
        player_count: 0,
        deleted: true,
      }),
    ).toBe("deleted");
  });

  it("computes accurate next-sync delays for Pife timers", () => {
    const now = "2026-12-07T12:00:10.000Z";
    const resolvedDelay = computePifeNextSyncDelayMs({
      revision: 2,
      status: "playing",
      player_count: 2,
      empty_since: null,
      phase: "initial_draw",
      updated_at: "2026-12-07T12:00:08.000Z",
      initial_draw_resolved_at: "2026-12-07T12:00:08.000Z",
      earliest_left_at: null,
      server_now: now,
      motions: {},
    });
    expect(resolvedDelay).toBeGreaterThanOrEqual(1500);
    expect(resolvedDelay).toBeLessThanOrEqual(2000);

    const turnDelay = computePifeNextSyncDelayMs({
      revision: 3,
      status: "playing",
      player_count: 2,
      empty_since: null,
      phase: "draw",
      updated_at: "2026-12-07T12:00:00.000Z",
      initial_draw_resolved_at: null,
      earliest_left_at: null,
      server_now: now,
      motions: {},
    });
    expect(turnDelay).toBeGreaterThanOrEqual(9900);
    expect(turnDelay).toBeLessThanOrEqual(10500);
  });

  it("computes accurate next-sync delays for Poker dealer_draw, turn, and showdown timers", () => {
    const now = "2026-12-07T12:00:10.000Z";
    const revealDelay = computePokerNextSyncDelayMs({
      revision: 2,
      status: "playing",
      player_count: 2,
      empty_since: null,
      phase: "dealer_draw",
      updated_at: now,
      hand_ended_at: null,
      dealer_draw_stage_at: "2026-12-07T12:00:09.500Z",
      dealer_draw_revealed: false,
      dealer_draw_winner_id: null,
      earliest_left_at: null,
      server_now: now,
    });
    expect(revealDelay).toBeGreaterThanOrEqual(1000);
    expect(revealDelay).toBeLessThanOrEqual(1400);

    const showdownDelay = computePokerNextSyncDelayMs({
      revision: 9,
      status: "playing",
      player_count: 2,
      empty_since: null,
      phase: "showdown",
      updated_at: now,
      hand_ended_at: "2026-12-07T12:00:06.000Z",
      dealer_draw_stage_at: null,
      dealer_draw_revealed: null,
      dealer_draw_winner_id: null,
      earliest_left_at: null,
      server_now: now,
    });
    expect(showdownDelay).toBeGreaterThanOrEqual(3000);
    expect(showdownDelay).toBeLessThanOrEqual(3400);
  });
});

const DB_URL = process.env["DATABASE_URL"] || process.env["NEON_DATABASE_URL"];

type WsClientHandle = {
  sendJson: (msg: unknown) => void;
  waitFor: <T extends WsServerMessage>(
    predicate: (msg: WsServerMessage) => msg is T,
    timeoutMs?: number,
  ) => Promise<T>;
  action: (
    action: string,
    opts?: {
      room?: string;
      payload?: Record<string, string | number | boolean>;
    },
  ) => Promise<string | null>;
  messages: WsServerMessage[];
  close: () => Promise<void>;
};

describe.skipIf(!DB_URL)("WebSocket end-to-end real-time Pife & Poker flows (Neon)", () => {
  let server: Server;
  let baseWsUrl: string;
  let closeWsHub: () => Promise<void>;
  const createdPifeRooms: string[] = [];
  const createdPokerRooms: string[] = [];

  async function openClient(
    path: string,
    creds?: { id: string; secret: string },
  ): Promise<WsClientHandle> {
    const wsModName = "ws";
    const { WebSocket: NodeWebSocket } = (await import(/* @vite-ignore */ wsModName)) as {
      WebSocket: new (url: string) => {
        send(data: string): void;
        close(): void;
        on(event: "open", cb: () => void): void;
        on(event: "message", cb: (data: Buffer | string) => void): void;
        on(event: "close", cb: () => void): void;
        on(event: "error", cb: (err: Error) => void): void;
      };
    };

    const ws = new NodeWebSocket(`${baseWsUrl}${path}`);
    const messages: WsServerMessage[] = [];
    const waiters: Array<(msg: WsServerMessage) => boolean> = [];

    ws.on("message", (raw) => {
      const parsed = JSON.parse(String(raw)) as WsServerMessage;
      messages.push(parsed);
      for (let i = waiters.length - 1; i >= 0; i--) {
        if (waiters[i]?.(parsed)) {
          waiters.splice(i, 1);
        }
      }
    });

    await new Promise<void>((resolve, reject) => {
      ws.on("open", () => resolve());
      ws.on("error", (err) => reject(err));
    });

    const waitFor = <T extends WsServerMessage>(
      predicate: (msg: WsServerMessage) => msg is T,
      timeoutMs = 8000,
    ): Promise<T> => {
      const existingIdx = messages.findIndex((m) => predicate(m));
      if (existingIdx >= 0) {
        const [found] = messages.splice(existingIdx, 1);
        return Promise.resolve(found as T);
      }
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error(`Timeout waiting for WS message on ${path}`));
        }, timeoutMs);
        waiters.push((msg) => {
          if (predicate(msg)) {
            clearTimeout(timer);
            const idx = messages.indexOf(msg);
            if (idx >= 0) messages.splice(idx, 1);
            resolve(msg);
            return true;
          }
          return false;
        });
      });
    };

    await waitFor(
      (m): m is Extract<WsServerMessage, { type: "connected" }> => m.type === "connected",
    );

    const sendJson = (msg: unknown) => ws.send(JSON.stringify(msg));

    if (creds) {
      sendJson({ type: "auth", player_id: creds.id, player_secret: creds.secret });
      await waitFor(
        (m): m is Extract<WsServerMessage, { type: "auth_ok" }> => m.type === "auth_ok",
      );
    }

    let reqCounter = 0;
    const action = async (
      actionName: string,
      opts?: { room?: string; payload?: Record<string, string | number | boolean> },
    ): Promise<string | null> => {
      reqCounter += 1;
      const reqId = `t_${reqCounter}_${Date.now()}`;
      sendJson({
        type: "action",
        reqId,
        action: actionName,
        ...(opts?.room ? { room: opts.room } : {}),
        ...(opts?.payload ? { payload: opts.payload } : {}),
      });
      const ack = await waitFor(
        (m): m is Extract<WsServerMessage, { type: "ack" }> =>
          m.type === "ack" && m.reqId === reqId,
      );
      if (!ack.ok) throw new Error(ack.error);
      return ack.id;
    };

    const close = async () => {
      await new Promise<void>((resolve) => {
        ws.on("close", () => resolve());
        ws.close();
        setTimeout(resolve, 200);
      });
    };

    return { sendJson, waitFor, action, messages, close };
  }

  beforeAll(async () => {
    server = createServer((_req, res) => {
      res.writeHead(404);
      res.end();
    });
    const attached = await attachLocalWebSocketServer(server, DB_URL);
    closeWsHub = attached.close;
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const addr = server.address() as AddressInfo;
    baseWsUrl = `ws://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    if (DB_URL) {
      const sql = neon(DB_URL);
      for (const id of createdPifeRooms) {
        await sql.query("DELETE FROM public.lobbies WHERE id = $1::uuid", [id]).catch(() => {});
      }
      for (const id of createdPokerRooms) {
        await sql
          .query("DELETE FROM public.poker_lobbies WHERE id = $1::uuid", [id])
          .catch(() => {});
      }
    }
    await closeWsHub();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("executes full real-time Pife lifecycle and hand motions over WebSocket without leaking cards", async () => {
    const p1 = { id: randomUUID(), secret: randomUUID(), name: "WS Pife 1" };
    const p2 = { id: randomUUID(), secret: randomUUID(), name: "WS Pife 2" };

    const lobby1 = await openClient(buildWsPath("pife"), p1);
    const lobby2 = await openClient(buildWsPath("pife"), p2);

    const roomId = await lobby1.action("create", {
      payload: {
        name: "Mesa WS Pife",
        capacity: 2,
        match_tokens: 5,
        loss_penalty: 1,
        win_cards: 9,
        private: false,
        player_name: p1.name,
      },
    });
    expect(roomId).toBeTruthy();
    createdPifeRooms.push(roomId!);

    const lobbyEvent = await lobby2.waitFor(
      (m): m is Extract<WsServerMessage, { type: "lobbies_changed" }> =>
        m.type === "lobbies_changed" && m.game === "pife",
    );
    expect(lobbyEvent.game).toBe("pife");

    await lobby2.action("join", { room: roomId!, payload: { player_name: p2.name } });

    const r1 = await openClient(buildWsPath("pife", roomId!), p1);
    const r2 = await openClient(buildWsPath("pife", roomId!), p2);

    // Start match over WebSocket -> triggers initial_draw
    await r1.action("start");
    const startedMsg = await r2.waitFor(
      (m): m is Extract<WsServerMessage, { type: "room_changed" }> =>
        m.type === "room_changed" && m.phase === "initial_draw",
    );
    expect(startedMsg.status).toBe("playing");
    // Security guarantee: no private cards or secrets ever appear in WS broadcast
    const rawStarted = JSON.stringify(startedMsg);
    expect(rawStarted).not.toContain(p1.secret);
    expect(rawStarted).not.toContain(p2.secret);
    expect(rawStarted).not.toContain('"hand"');
    expect(rawStarted).not.toContain('"deck"');

    // Initial draw picks over WebSocket (loop in case of random tie-breaker rounds)
    const sql = neon(DB_URL!);
    for (let round = 0; round < 8; round++) {
      const [row] = (await sql.query(
        "SELECT public.pife_room($1::uuid, $2::uuid, $3::uuid) AS room",
        [roomId, p1.id, p1.secret],
      )) as Array<{
        room: {
          phase: string;
          initial_starter_id?: string | null;
          initial_draw_participants?: string[];
          initial_draw_picks?: Record<string, unknown>;
        };
      }>;
      const curr = row!.room;
      if (curr.phase !== "initial_draw" || curr.initial_starter_id) break;
      const participants = curr.initial_draw_participants ?? [p1.id, p2.id];
      const picks = curr.initial_draw_picks ?? {};
      if (participants.includes(p1.id) && !(p1.id in picks)) {
        await r1.action("initial_draw_pick");
      }
      if (participants.includes(p2.id) && !(p2.id in picks)) {
        await r2.action("initial_draw_pick");
      }
    }

    // Begin round 1 over WebSocket
    await r1.action("begin_after_draw");
    const drawPhaseMsg = await r2.waitFor(
      (m): m is Extract<WsServerMessage, { type: "room_changed" }> =>
        m.type === "room_changed" && m.phase === "draw" && m.revision > startedMsg.revision,
    );
    expect(drawPhaseMsg.revision).toBeGreaterThan(startedMsg.revision);

    // Live hand motion broadcast over WebSocket
    r1.sendJson({ type: "motion", kind: "reorder", from_idx: 1, to_idx: 4, seq: 101 });
    const motionMsg = await r2.waitFor(
      (m): m is Extract<WsServerMessage, { type: "motion" }> => m.type === "motion",
    );
    expect(motionMsg.user_id).toBe(p1.id);
    expect(motionMsg.motion?.kind).toBe("reorder");
    expect(motionMsg.motion?.from_idx).toBe(1);
    expect(motionMsg.motion?.to_idx).toBe(4);

    // Check who has the active turn via secure RPC and play draw + discard over WebSocket
    const [stateRow] = (await sql.query(
      "SELECT public.pife_room($1::uuid, $2::uuid, $3::uuid) AS room",
      [roomId, p1.id, p1.secret],
    )) as Array<{ room: { turn_id: string; players: Array<{ user_id: string; hand: number[] }> } }>;
    const actorClient = stateRow!.room.turn_id === p1.id ? r1 : r2;
    const peerClient = stateRow!.room.turn_id === p1.id ? r2 : r1;
    const actorCred = stateRow!.room.turn_id === p1.id ? p1 : p2;

    await actorClient.action("draw");
    const afterDraw = await peerClient.waitFor(
      (m): m is Extract<WsServerMessage, { type: "room_changed" }> =>
        m.type === "room_changed" && m.phase === "discard",
    );
    expect(afterDraw.revision).toBeGreaterThan(drawPhaseMsg.revision);

    const [actorView] = (await sql.query(
      "SELECT public.pife_room($1::uuid, $2::uuid, $3::uuid) AS room",
      [roomId, actorCred.id, actorCred.secret],
    )) as Array<{ room: { players: Array<{ user_id: string; hand: number[] }> } }>;
    const cardToDiscard = actorView!.room.players.find((x) => x.user_id === actorCred.id)!.hand[0]!;

    await actorClient.action("discard", { payload: { card: cardToDiscard } });
    const afterDiscard = await peerClient.waitFor(
      (m): m is Extract<WsServerMessage, { type: "room_changed" }> =>
        m.type === "room_changed" && m.phase === "draw" && m.revision > afterDraw.revision,
    );
    expect(afterDiscard.revision).toBeGreaterThan(afterDraw.revision);

    await Promise.all([r1.close(), r2.close(), lobby1.close(), lobby2.close()]);
  }, 20_000);

  it("executes full real-time Poker lifecycle over WebSocket without leaking cards", async () => {
    const p1 = { id: randomUUID(), secret: randomUUID(), name: "WS Poker 1" };
    const p2 = { id: randomUUID(), secret: randomUUID(), name: "WS Poker 2" };

    const lobby1 = await openClient(buildWsPath("poker"), p1);
    const lobby2 = await openClient(buildWsPath("poker"), p2);

    const roomId = await lobby1.action("create", {
      payload: {
        name: "Mesa WS Poker",
        capacity: 6,
        starting_chips: 1000,
        small_blind: 10,
        big_blind: 20,
        private: false,
        player_name: p1.name,
      },
    });
    expect(roomId).toBeTruthy();
    createdPokerRooms.push(roomId!);

    const lobbyEvent = await lobby2.waitFor(
      (m): m is Extract<WsServerMessage, { type: "lobbies_changed" }> =>
        m.type === "lobbies_changed" && m.game === "poker",
    );
    expect(lobbyEvent.game).toBe("poker");

    await lobby2.action("join", { room: roomId!, payload: { player_name: p2.name } });

    const r1 = await openClient(buildWsPath("poker", roomId!), p1);
    const r2 = await openClient(buildWsPath("poker", roomId!), p2);

    // Start -> enters dealer_draw
    await r1.action("start");
    const dealerDrawMsg = await r2.waitFor(
      (m): m is Extract<WsServerMessage, { type: "room_changed" }> =>
        m.type === "room_changed" && m.phase === "dealer_draw",
    );
    expect(dealerDrawMsg.status).toBe("playing");

    // Advance Dealer Draw over WebSocket until Hand #1 preflop starts
    const sql = neon(DB_URL!);
    for (let step = 0; step < 12; step++) {
      const [row] = (await sql.query(
        "SELECT public.poker_room($1::uuid, $2::uuid, $3::uuid) AS room",
        [roomId, p1.id, p1.secret],
      )) as Array<{
        room: {
          phase: string;
          dealer_draw_revealed?: boolean;
          dealer_draw_winner_id?: string | null;
        };
      }>;
      const curr = row!.room;
      if (curr.phase === "preflop") break;
      if (!curr.dealer_draw_revealed) {
        await r1.action("dealer_draw_reveal");
      } else if (!curr.dealer_draw_winner_id) {
        await r1.action("dealer_draw_tiebreak");
      } else {
        await r1.action("begin_after_dealer_draw");
      }
    }

    const preflopMsg = await r2.waitFor(
      (m): m is Extract<WsServerMessage, { type: "room_changed" }> =>
        m.type === "room_changed" && m.phase === "preflop",
    );
    // Security guarantee: no hole cards or secrets leak over WS broadcast
    const rawPreflop = JSON.stringify(preflopMsg);
    expect(rawPreflop).not.toContain(p1.secret);
    expect(rawPreflop).not.toContain(p2.secret);
    expect(rawPreflop).not.toContain('"hand"');
    expect(rawPreflop).not.toContain('"deck"');

    // Play a live Poker betting action (fold) over WebSocket -> triggers showdown broadcast
    const [preflopRow] = (await sql.query(
      "SELECT public.poker_room($1::uuid, $2::uuid, $3::uuid) AS room",
      [roomId, p1.id, p1.secret],
    )) as Array<{ room: { turn_id: string } }>;
    const actorClient = preflopRow!.room.turn_id === p1.id ? r1 : r2;
    const peerClient = preflopRow!.room.turn_id === p1.id ? r2 : r1;

    await actorClient.action("fold");
    const showdownMsg = await peerClient.waitFor(
      (m): m is Extract<WsServerMessage, { type: "room_changed" }> =>
        m.type === "room_changed" && m.phase === "showdown",
    );
    expect(showdownMsg.revision).toBeGreaterThan(preflopMsg.revision);

    await Promise.all([r1.close(), r2.close(), lobby1.close(), lobby2.close()]);
  }, 20_000);
});
