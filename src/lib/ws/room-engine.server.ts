import { neon } from "@neondatabase/serverless";
import type { HandMotion } from "@/lib/pife/types";
import { PIFE_ACTIONS, POKER_ACTIONS, type WsGame, type WsRoomSnapshot } from "./protocol";

const PIFE_ACTION_SET = new Set<string>(PIFE_ACTIONS);
const POKER_ACTION_SET = new Set<string>(POKER_ACTIONS);

const LOBBY_LIST_MUTATING_ACTIONS = new Set<string>([
  "create",
  "join",
  "invite",
  "start",
  "leave",
  "new_match",
  "win",
  "win_discard",
  "timeout",
  "fold",
  "call",
  "bet",
  "raise",
  "all_in",
  "next_hand",
]);

export function resolveDatabaseUrl(envOverride?: {
  DATABASE_URL?: string;
  NEON_DATABASE_URL?: string;
}): string {
  const url =
    envOverride?.DATABASE_URL ||
    envOverride?.NEON_DATABASE_URL ||
    (typeof process !== "undefined"
      ? process.env["DATABASE_URL"] || process.env["NEON_DATABASE_URL"]
      : undefined);
  if (!url) {
    throw new Error(
      "Banco Neon não configurado. Defina DATABASE_URL nas variáveis de ambiente do servidor.",
    );
  }
  return url;
}

export function formatWsDbError(error: unknown): string {
  if (error instanceof Error) {
    const code = (error as { code?: string }).code;
    if (code === "42P01" || code === "42883") {
      return "As tabelas/funções ainda não foram criadas no Neon. Execute `npm run db:setup`.";
    }
    return error.message;
  }
  return "Não foi possível completar a operação no banco de dados.";
}

export async function executeWsAction(params: {
  databaseUrl: string;
  game: WsGame;
  action: string;
  player_id: string;
  player_secret: string;
  room?: string | undefined;
  payload?: Record<string, string | number | boolean> | undefined;
}): Promise<{
  id: string | null;
  affectedRoomId: string | null;
  lobbyListChanged: boolean;
}> {
  const allowed = params.game === "pife" ? PIFE_ACTION_SET : POKER_ACTION_SET;
  if (!allowed.has(params.action)) {
    throw new Error(`Ação inválida para ${params.game}: ${params.action}`);
  }

  const sql = neon(params.databaseUrl);
  const rpc = params.game === "pife" ? "public.pife_action" : "public.poker_action";
  const rows = (await sql.query(
    `SELECT ${rpc}($1, $2::uuid, $3::uuid, $4::uuid, $5::jsonb) AS id`,
    [
      params.action,
      params.player_id,
      params.player_secret,
      params.room ?? null,
      JSON.stringify(params.payload ?? {}),
    ],
  )) as Array<{ id: string | null }>;

  const id = rows[0]?.id ?? null;
  const affectedRoomId = params.room ?? id;
  return {
    id,
    affectedRoomId,
    lobbyListChanged: LOBBY_LIST_MUTATING_ACTIONS.has(params.action),
  };
}

export async function touchPlayerPresence(params: {
  databaseUrl: string;
  game: WsGame;
  room: string;
  player_id: string;
  player_secret: string;
}): Promise<boolean> {
  const sql = neon(params.databaseUrl);
  const table = params.game === "pife" ? "public.lobby_members" : "public.poker_members";
  const rows = (await sql.query(
    `UPDATE ${table}
     SET last_seen_at = now(), left_at = NULL
     WHERE lobby_id = $1::uuid
       AND user_id = $2::uuid
       AND player_secret = $3::uuid
       AND NOT abandoned
       AND (left_at IS NOT NULL OR last_seen_at < now() - interval '5 seconds')
     RETURNING user_id`,
    [params.room, params.player_id, params.player_secret],
  )) as Array<{ user_id: string }>;
  return rows.length > 0;
}

export async function validateRoomMember(params: {
  databaseUrl: string;
  game: WsGame;
  room: string;
  player_id: string;
  player_secret: string;
}): Promise<boolean> {
  const sql = neon(params.databaseUrl);
  const table = params.game === "pife" ? "public.lobby_members" : "public.poker_members";
  const rows = (await sql.query(
    `SELECT 1 AS ok
     FROM ${table}
     WHERE lobby_id = $1::uuid
       AND user_id = $2::uuid
       AND player_secret = $3::uuid
       AND NOT abandoned
     LIMIT 1`,
    [params.room, params.player_id, params.player_secret],
  )) as Array<{ ok: number }>;
  return rows.length > 0;
}

type PifeInspectRow = {
  revision: number;
  status: string;
  player_count: number;
  empty_since: string | null;
  phase: string | null;
  updated_at: string | null;
  initial_draw_resolved_at: string | null;
  earliest_left_at: string | null;
  server_now: string;
  motions: Record<string, HandMotion>;
};

type PokerInspectRow = {
  revision: number;
  status: string;
  player_count: number;
  empty_since: string | null;
  phase: string | null;
  updated_at: string | null;
  hand_ended_at: string | null;
  dealer_draw_stage_at: string | null;
  dealer_draw_revealed: boolean | null;
  dealer_draw_winner_id: string | null;
  earliest_left_at: string | null;
  server_now: string;
};

function remainingUntil(nowMs: number, isoTs: string | null, durationMs: number): number | null {
  if (!isoTs) return null;
  const start = Date.parse(isoTs);
  if (Number.isNaN(start)) return null;
  const remaining = start + durationMs - nowMs;
  return Math.max(250, remaining + 180);
}

function minDelay(candidates: Array<number | null>): number | null {
  let best: number | null = null;
  for (const ms of candidates) {
    if (ms === null || !Number.isFinite(ms)) continue;
    if (best === null || ms < best) best = ms;
  }
  if (best === null) return null;
  return Math.max(250, Math.min(35_000, Math.round(best)));
}

export function computePifeNextSyncDelayMs(row: PifeInspectRow): number | null {
  const nowMs = Date.parse(row.server_now) || Date.now();
  const candidates: Array<number | null> = [];

  if (row.earliest_left_at) {
    candidates.push(remainingUntil(nowMs, row.earliest_left_at, 10_000));
  }
  if (row.empty_since && row.player_count === 0) {
    candidates.push(remainingUntil(nowMs, row.empty_since, 60_000));
  }

  if (row.status === "playing") {
    if (row.phase === "initial_draw") {
      if (row.initial_draw_resolved_at) {
        candidates.push(remainingUntil(nowMs, row.initial_draw_resolved_at, 3_500));
      } else {
        candidates.push(remainingUntil(nowMs, row.updated_at, 20_000));
      }
    } else if (row.phase === "draw" || row.phase === "discard") {
      candidates.push(remainingUntil(nowMs, row.updated_at, 20_000));
    }
    // Check silent disconnects (20s heartbeat timeout) periodically while playing
    candidates.push(15_000);
  }

  return minDelay(candidates);
}

export function computePokerNextSyncDelayMs(row: PokerInspectRow): number | null {
  const nowMs = Date.parse(row.server_now) || Date.now();
  const candidates: Array<number | null> = [];

  if (row.earliest_left_at) {
    candidates.push(remainingUntil(nowMs, row.earliest_left_at, 10_000));
  }
  if (row.empty_since && row.player_count === 0) {
    candidates.push(remainingUntil(nowMs, row.empty_since, 60_000));
  }

  if (row.status === "playing") {
    if (row.phase === "dealer_draw") {
      if (!row.dealer_draw_revealed) {
        candidates.push(remainingUntil(nowMs, row.dealer_draw_stage_at, 1_500));
      } else if (!row.dealer_draw_winner_id) {
        candidates.push(remainingUntil(nowMs, row.dealer_draw_stage_at, 2_500));
      } else {
        candidates.push(remainingUntil(nowMs, row.dealer_draw_stage_at, 3_500));
      }
    } else if (
      row.phase === "preflop" ||
      row.phase === "flop" ||
      row.phase === "turn" ||
      row.phase === "river"
    ) {
      candidates.push(remainingUntil(nowMs, row.updated_at, 20_000));
    } else if (row.phase === "showdown" && row.hand_ended_at) {
      candidates.push(remainingUntil(nowMs, row.hand_ended_at, 7_000));
    }
    candidates.push(15_000);
  }

  return minDelay(candidates);
}

export async function syncAndInspectRoom(params: {
  databaseUrl: string;
  game: WsGame;
  room: string;
  runSync?: boolean;
}): Promise<{
  snapshot: WsRoomSnapshot;
  nextSyncDelayMs: number | null;
}> {
  const sql = neon(params.databaseUrl);
  const shouldSync = params.runSync ?? true;

  if (params.game === "pife") {
    if (shouldSync) {
      await sql.query("SELECT public.pife_sync_room($1::uuid)", [params.room]);
    }
    const rows = (await sql.query(
      `SELECT l.revision, l.status, l.player_count, l.empty_since,
              g.phase, g.updated_at, g.initial_draw_resolved_at,
              (
                SELECT min(m.left_at)
                FROM public.lobby_members m
                WHERE m.lobby_id = l.id AND NOT m.abandoned AND m.left_at IS NOT NULL
              ) AS earliest_left_at,
              now() AS server_now,
              coalesce(
                (
                  SELECT jsonb_object_agg(m.user_id::text, m.hand_motion)
                  FROM public.lobby_members m
                  WHERE m.lobby_id = l.id
                    AND NOT m.abandoned
                    AND m.hand_motion IS NOT NULL
                    AND coalesce((m.hand_motion->>'updated_at')::timestamptz, to_timestamp(0)) > now() - interval '8 seconds'
                ),
                '{}'::jsonb
              ) AS motions
       FROM public.lobbies l
       LEFT JOIN public.game_states g ON g.lobby_id = l.id
       WHERE l.id = $1::uuid`,
      [params.room],
    )) as PifeInspectRow[];

    const row = rows[0];
    if (!row) {
      return {
        snapshot: {
          game: "pife",
          room: params.room,
          revision: 0,
          status: "deleted",
          player_count: 0,
          deleted: true,
        },
        nextSyncDelayMs: null,
      };
    }

    return {
      snapshot: {
        game: "pife",
        room: params.room,
        revision: row.revision,
        status: row.status,
        player_count: row.player_count,
        phase: row.phase,
        motions: row.motions,
      },
      nextSyncDelayMs: computePifeNextSyncDelayMs(row),
    };
  }

  if (shouldSync) {
    await sql.query("SELECT public.poker_sync_room($1::uuid)", [params.room]);
  }
  const rows = (await sql.query(
    `SELECT l.revision, l.status, l.player_count, l.empty_since,
            g.phase, g.updated_at, g.hand_ended_at,
            g.dealer_draw_stage_at, g.dealer_draw_revealed, g.dealer_draw_winner_id,
            (
              SELECT min(m.left_at)
              FROM public.poker_members m
              WHERE m.lobby_id = l.id AND NOT m.abandoned AND m.left_at IS NOT NULL
            ) AS earliest_left_at,
            now() AS server_now
     FROM public.poker_lobbies l
     LEFT JOIN public.poker_states g ON g.lobby_id = l.id
     WHERE l.id = $1::uuid`,
    [params.room],
  )) as PokerInspectRow[];

  const row = rows[0];
  if (!row) {
    return {
      snapshot: {
        game: "poker",
        room: params.room,
        revision: 0,
        status: "deleted",
        player_count: 0,
        deleted: true,
      },
      nextSyncDelayMs: null,
    };
  }

  return {
    snapshot: {
      game: "poker",
      room: params.room,
      revision: row.revision,
      status: row.status,
      player_count: row.player_count,
      phase: row.phase,
    },
    nextSyncDelayMs: computePokerNextSyncDelayMs(row),
  };
}
