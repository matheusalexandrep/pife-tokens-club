import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { isLobbyVisible, type HandMotion, type Lobby, type Room } from "./types";

function formatDbError(error: unknown): Error {
  if (error instanceof Error) {
    const code = (error as { code?: string }).code;
    if (code === "42P01" || code === "42883") {
      return new Error(
        "As tabelas/funções ainda não foram criadas no Neon. Execute `npm run db:setup` após configurar DATABASE_URL.",
      );
    }
    return new Error(error.message);
  }
  return new Error("Não foi possível completar a operação no banco de dados.");
}

export const publicLobbies = createServerFn({ method: "GET" }).handler(async () => {
  const { getNeonSql } = await import("@/lib/db/neon.server");
  try {
    const sql = getNeonSql();
    await sql.query("SELECT public.pife_cleanup_empty_lobbies()");
    const rows = await sql.query(
      `SELECT id, name, host_id, capacity, match_tokens, loss_penalty, win_cards,
              private, status, player_count, revision, empty_since, created_at
       FROM public.lobbies
       WHERE status <> 'finished' AND NOT private
       ORDER BY created_at DESC
       LIMIT 100`,
    );
    const now = Date.now();
    return (rows as unknown as Lobby[]).filter((lobby) => isLobbyVisible(lobby, now));
  } catch (error) {
    throw formatDbError(error);
  }
});

export const roomRevision = createServerFn({ method: "POST" })
  .inputValidator(
    z.object({
      room: z.string().uuid(),
      player_id: z.string().uuid().optional(),
      player_secret: z.string().uuid().optional(),
    }),
  )
  .handler(async ({ data }) => {
    const { getNeonSql } = await import("@/lib/db/neon.server");
    try {
      const sql = getNeonSql();
      if (data.player_id && data.player_secret) {
        await sql.query(
          `UPDATE public.lobby_members
           SET last_seen_at = now(), left_at = NULL
           WHERE lobby_id = $1::uuid
             AND user_id = $2::uuid
             AND player_secret = $3::uuid
             AND NOT abandoned
             AND (left_at IS NOT NULL OR last_seen_at < now() - interval '5 seconds')`,
          [data.room, data.player_id, data.player_secret],
        );
      }
      await sql.query("SELECT public.pife_sync_room($1::uuid)", [data.room]);
      const rows = (await sql.query(
        `SELECT l.revision, l.status, l.player_count,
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
         WHERE l.id = $1::uuid`,
        [data.room],
      )) as Array<{
        revision: number;
        status: string;
        player_count: number;
        motions: Record<string, HandMotion>;
      }>;
      return rows[0] ?? null;
    } catch (error) {
      throw formatDbError(error);
    }
  });

const motionSchema = z.object({
  room: z.string().uuid(),
  player_id: z.string().uuid(),
  player_secret: z.string().uuid(),
  kind: z.enum(["idle", "drag_hand", "drag_table", "reorder", "sort"]),
  from_idx: z.number().int().min(0).max(9).optional(),
  to_idx: z.number().int().min(0).max(9).optional(),
  seq: z.number().int().optional(),
});

export const reportHandMotion = createServerFn({ method: "POST" })
  .inputValidator(motionSchema)
  .handler(async ({ data }) => {
    const { getNeonSql } = await import("@/lib/db/neon.server");
    const { notifyWsHandMotion } = await import("@/lib/ws/notify.server");
    try {
      const sql = getNeonSql();
      await sql.query(
        "SELECT public.pife_hand_motion($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7)",
        [
          data.room,
          data.player_id,
          data.player_secret,
          data.kind,
          data.from_idx ?? null,
          data.to_idx ?? null,
          data.seq ?? null,
        ],
      );
      await notifyWsHandMotion(
        data.room,
        data.player_id,
        data.kind === "idle"
          ? null
          : {
              kind: data.kind,
              from_idx: data.from_idx ?? 0,
              to_idx: data.to_idx ?? 0,
              seq: data.seq ?? Date.now(),
              updated_at: new Date().toISOString(),
            },
      );
      return true;
    } catch {
      return false;
    }
  });

const actionSchema = z.object({
  action: z.enum([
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
  ]),
  player_id: z.string().uuid(),
  player_secret: z.string().uuid(),
  room: z.string().uuid().optional(),
  payload: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
});

export const gameAction = createServerFn({ method: "POST" })
  .inputValidator(actionSchema)
  .handler(async ({ data }) => {
    const { getNeonSql } = await import("@/lib/db/neon.server");
    const { notifyWsLobbiesChanged, notifyWsRoomChanged } = await import("@/lib/ws/notify.server");
    try {
      const sql = getNeonSql();
      const rows = (await sql.query(
        "SELECT public.pife_action($1, $2::uuid, $3::uuid, $4::uuid, $5::jsonb) AS id",
        [
          data.action,
          data.player_id,
          data.player_secret,
          data.room ?? null,
          JSON.stringify(data.payload ?? {}),
        ],
      )) as Array<{ id: string | null }>;
      const id = rows[0]?.id ?? null;
      const targetRoom = data.room ?? id;
      if (targetRoom) {
        void notifyWsRoomChanged("pife", targetRoom);
      }
      void notifyWsLobbiesChanged("pife");
      return id;
    } catch (error) {
      throw formatDbError(error);
    }
  });

export const roomState = createServerFn({ method: "POST" })
  .inputValidator(
    z.object({
      room: z.string().uuid(),
      player_id: z.string().uuid(),
      player_secret: z.string().uuid(),
    }),
  )
  .handler(async ({ data }) => {
    const { getNeonSql } = await import("@/lib/db/neon.server");
    try {
      const sql = getNeonSql();
      const rows = (await sql.query(
        "SELECT public.pife_room($1::uuid, $2::uuid, $3::uuid) AS room",
        [data.room, data.player_id, data.player_secret],
      )) as Array<{ room: Room }>;
      const room = rows[0]?.room;
      if (!room) throw new Error("Sala não encontrada.");
      return room;
    } catch (error) {
      throw formatDbError(error);
    }
  });
