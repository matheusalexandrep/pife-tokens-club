import { z } from "zod";
import type { HandMotion, HandMotionKind } from "@/lib/pife/types";

export type WsGame = "pife" | "poker";

export const PIFE_ACTIONS = [
  "create",
  "join",
  "invite",
  "start",
  "initial_draw_pick",
  "begin_after_draw",
  "draw",
  "pickup",
  "discard",
  "win",
  "win_discard",
  "next_round",
  "new_match",
  "leave",
  "timeout",
] as const;

export type PifeActionName = (typeof PIFE_ACTIONS)[number];

export const POKER_ACTIONS = [
  "create",
  "join",
  "invite",
  "start",
  "dealer_draw_reveal",
  "dealer_draw_tiebreak",
  "begin_after_dealer_draw",
  "fold",
  "check",
  "call",
  "bet",
  "raise",
  "all_in",
  "next_hand",
  "new_match",
  "leave",
  "timeout",
] as const;

export type PokerActionName = (typeof POKER_ACTIONS)[number];

export const HAND_MOTION_KINDS = [
  "idle",
  "drag_hand",
  "drag_table",
  "reorder",
  "sort",
] as const satisfies readonly HandMotionKind[];

export const wsActionPayloadSchema = z
  .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
  .optional();

export const wsClientMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("auth"),
    player_id: z.string().uuid(),
    player_secret: z.string().uuid(),
  }),
  z.object({
    type: z.literal("action"),
    reqId: z.string().min(1).max(64),
    action: z.string().min(1).max(40),
    room: z.string().uuid().optional(),
    player_id: z.string().uuid().optional(),
    player_secret: z.string().uuid().optional(),
    payload: wsActionPayloadSchema,
  }),
  z.object({
    type: z.literal("motion"),
    kind: z.enum(HAND_MOTION_KINDS),
    from_idx: z.number().int().min(0).max(9).optional(),
    to_idx: z.number().int().min(0).max(9).optional(),
    seq: z.number().int().optional(),
  }),
  z.object({
    type: z.literal("heartbeat"),
  }),
  z.object({
    type: z.literal("sync"),
  }),
  z.object({
    type: z.literal("ping"),
    ts: z.number().optional(),
  }),
]);

export type WsClientMessage = z.infer<typeof wsClientMessageSchema>;

export type WsRoomSnapshot = {
  game: WsGame;
  room: string;
  revision: number;
  status: string;
  player_count: number;
  phase?: string | null;
  deleted?: boolean;
  motions?: Record<string, HandMotion>;
};

export type WsServerMessage =
  | {
      type: "connected";
      channel: string;
      server_now: string;
    }
  | {
      type: "auth_ok";
      player_id: string;
    }
  | {
      type: "ack";
      reqId: string;
      ok: true;
      id: string | null;
    }
  | {
      type: "ack";
      reqId: string;
      ok: false;
      error: string;
    }
  | ({
      type: "room_changed";
    } & WsRoomSnapshot)
  | {
      type: "motion";
      room: string;
      user_id: string;
      motion: HandMotion | null;
    }
  | {
      type: "lobbies_changed";
      game: WsGame;
      ts: number;
    }
  | {
      type: "pong";
      ts?: number;
    }
  | {
      type: "error";
      error: string;
    };

export type WsParsedRoute =
  | { kind: "lobbies"; game: WsGame; channelKey: string }
  | { kind: "room"; game: WsGame; roomId: string; channelKey: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function buildWsPath(game: WsGame, roomId?: string): string {
  return roomId ? `/api/ws/${game}/room/${roomId}` : `/api/ws/${game}/lobbies`;
}

export function buildChannelKey(game: WsGame, roomId?: string): string {
  return roomId ? `room:${game}:${roomId}` : `lobbies:${game}`;
}

export function parseWsRoute(pathname: string): WsParsedRoute | null {
  const clean = pathname.replace(/\/+$/, "");
  const parts = clean.split("/").filter(Boolean);
  if (parts.length < 3 || parts[0] !== "api" || parts[1] !== "ws") return null;
  const game = parts[2];
  if (game !== "pife" && game !== "poker") return null;

  if (parts.length === 4 && parts[3] === "lobbies") {
    return { kind: "lobbies", game, channelKey: buildChannelKey(game) };
  }
  if (parts.length === 5 && parts[3] === "room" && parts[4] && UUID_RE.test(parts[4])) {
    const roomId = parts[4].toLowerCase();
    return { kind: "room", game, roomId, channelKey: buildChannelKey(game, roomId) };
  }
  return null;
}

export function roomSnapshotSignature(snapshot: WsRoomSnapshot): string {
  if (snapshot.deleted) return "deleted";
  return `${snapshot.revision}:${snapshot.status}:${snapshot.player_count}:${snapshot.phase ?? ""}`;
}
