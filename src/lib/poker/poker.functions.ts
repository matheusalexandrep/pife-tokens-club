import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { isPokerLobbyVisible, type PokerLobby, type PokerRoom } from "./types";

function formatDbError(error: unknown): Error {
  if (error instanceof Error) {
    const code = (error as { code?: string }).code;
    if (code === "42P01" || code === "42883") {
      return new Error(
        "As tabelas/funções de Poker ainda não foram criadas no Neon. Execute `npm run db:setup` após configurar DATABASE_URL.",
      );
    }
    return new Error(error.message);
  }
  return new Error("Não foi possível completar a operação no banco de dados.");
}

export const publicPokerLobbies = createServerFn({ method: "GET" }).handler(async () => {
  const { getNeonSql } = await import("@/lib/db/neon.server");
  try {
    const sql = getNeonSql();
    await sql.query("SELECT public.poker_cleanup_empty_lobbies()");
    const rows = await sql.query(
      `SELECT id, name, host_id, capacity, starting_chips, small_blind, big_blind,
              private, status, player_count, revision, empty_since, created_at
       FROM public.poker_lobbies
       WHERE status <> 'finished' AND NOT private
       ORDER BY created_at DESC
       LIMIT 100`,
    );
    return (rows as unknown as PokerLobby[]).filter((lobby) => isPokerLobbyVisible(lobby));
  } catch (error) {
    throw formatDbError(error);
  }
});

export const pokerRevision = createServerFn({ method: "POST" })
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
          `UPDATE public.poker_members
           SET last_seen_at = now(), left_at = NULL
           WHERE lobby_id = $1::uuid
             AND user_id = $2::uuid
             AND player_secret = $3::uuid
             AND NOT abandoned
             AND (left_at IS NOT NULL OR last_seen_at < now() - interval '5 seconds')`,
          [data.room, data.player_id, data.player_secret],
        );
      }
      await sql.query("SELECT public.poker_sync_room($1::uuid)", [data.room]);
      const rows = (await sql.query(
        `SELECT l.revision, l.status, l.player_count, g.phase
         FROM public.poker_lobbies l
         LEFT JOIN public.poker_states g ON g.lobby_id = l.id
         WHERE l.id = $1::uuid`,
        [data.room],
      )) as Array<{
        revision: number;
        status: string;
        player_count: number;
        phase: string | null;
      }>;
      return rows[0] ?? null;
    } catch (error) {
      throw formatDbError(error);
    }
  });

const pokerActionSchema = z.object({
  action: z.enum([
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
  ]),
  player_id: z.string().uuid(),
  player_secret: z.string().uuid(),
  room: z.string().uuid().optional(),
  payload: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
});

export const pokerAction = createServerFn({ method: "POST" })
  .inputValidator(pokerActionSchema)
  .handler(async ({ data }) => {
    const { getNeonSql } = await import("@/lib/db/neon.server");
    const { notifyWsLobbiesChanged, notifyWsRoomChanged } = await import("@/lib/ws/notify.server");
    try {
      const sql = getNeonSql();
      const rows = (await sql.query(
        "SELECT public.poker_action($1, $2::uuid, $3::uuid, $4::uuid, $5::jsonb) AS id",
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
        void notifyWsRoomChanged("poker", targetRoom);
      }
      void notifyWsLobbiesChanged("poker");
      return id;
    } catch (error) {
      throw formatDbError(error);
    }
  });

export const pokerRoomState = createServerFn({ method: "POST" })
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
        "SELECT public.poker_room($1::uuid, $2::uuid, $3::uuid) AS room",
        [data.room, data.player_id, data.player_secret],
      )) as Array<{ room: PokerRoom }>;
      const room = rows[0]?.room;
      if (!room) throw new Error("Mesa de Poker não encontrada.");
      return room;
    } catch (error) {
      throw formatDbError(error);
    }
  });
