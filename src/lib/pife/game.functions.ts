import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { isLobbyVisible, type Lobby, type Room } from "./types";

function createAnonSupabaseClient() {
  const url = process.env["SUPABASE_URL"];
  const key = process.env["SUPABASE_PUBLISHABLE_KEY"];
  if (!url || !key) throw new Error("As salas estão temporariamente indisponíveis.");
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, init) => {
        const h = new Headers(init?.headers);
        if (key.startsWith("sb_") && h.get("Authorization") === `Bearer ${key}`) {
          h.delete("Authorization");
        }
        h.set("apikey", key);
        return fetch(input, { ...init, headers: h });
      },
    },
  });
}

function formatRpcError(error: { code?: string; message: string }): Error {
  if (
    error.code === "PGRST202" ||
    error.code === "42501" ||
    error.message.includes("Entre na sua conta") ||
    error.message.includes("Could not find the function")
  ) {
    return new Error(
      "O banco de dados ainda precisa ser atualizado no Lovable para jogar sem login e com tokens por partida.",
    );
  }
  return new Error(error.message);
}

export const publicLobbies = createServerFn({ method: "GET" }).handler(async () => {
  const client = createAnonSupabaseClient();
  const { data, error } = await client
    .from("lobbies")
    .select("*")
    .neq("status", "finished")
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw new Error("Não foi possível carregar as salas.");
  const now = Date.now();
  return ((data ?? []) as unknown as Lobby[]).filter((lobby) => isLobbyVisible(lobby, now));
});

const actionSchema = z.object({
  action: z.enum([
    "create",
    "join",
    "invite",
    "start",
    "draw",
    "pickup",
    "discard",
    "win",
    "next_round",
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
    const client = createAnonSupabaseClient();
    const { data: result, error } = await client.rpc("pife_action", {
      action: data.action,
      player_id: data.player_id,
      player_secret: data.player_secret,
      ...(data.room ? { room: data.room } : {}),
      payload: data.payload ?? {},
    });
    if (error) throw formatRpcError(error);
    return result as string | null;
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
    const client = createAnonSupabaseClient();
    const { data: result, error } = await client.rpc("pife_room", {
      room: data.room,
      player_id: data.player_id,
      player_secret: data.player_secret,
    });
    if (error) throw formatRpcError(error);
    return result as unknown as Room;
  });
