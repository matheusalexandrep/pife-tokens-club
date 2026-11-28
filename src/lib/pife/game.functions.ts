import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Database, Json } from "@/integrations/supabase/types";
import type { Room, Ranking } from "./types";
export const publicLobbies = createServerFn({ method: "GET" }).handler(async () => {
  const url = process.env["SUPABASE_URL"],
    key = process.env["SUPABASE_PUBLISHABLE_KEY"];
  if (!url || !key) throw new Error("As salas estão temporariamente indisponíveis.");
  const client = createClient<Database>(url, key, {
    auth: { persistSession: false },
    global: {
      fetch: (input, init) => {
        const h = new Headers(init?.headers);
        if (key.startsWith("sb_") && h.get("Authorization") === `Bearer ${key}`)
          h.delete("Authorization");
        h.set("apikey", key);
        return fetch(input, { ...init, headers: h });
      },
    },
  });
  const { data, error } = await client
    .from("lobbies")
    .select("*")
    .neq("status", "finished")
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw new Error("Não foi possível carregar as salas.");
  return data;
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
    "leave",
    "timeout",
  ]),
  room: z.string().uuid().optional(),
  payload: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
});
export const gameAction = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(actionSchema)
  .handler(async ({ data, context }) => {
    const { data: result, error } = await context.supabase.rpc("pife_action", {
      action: data.action,
      ...(data.room ? { room: data.room } : {}),
      payload: (data.payload ?? {}) as Json,
    });
    if (error) throw new Error(error.message);
    return result;
  });
export const roomState = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ room: z.string().uuid() }))
  .handler(async ({ data, context }) => {
    const { data: result, error } = await context.supabase.rpc("pife_room", { room: data.room });
    if (error) throw new Error(error.message);
    return result as unknown as Room;
  });
export const myAccount = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const [wallet, history, ledger, rooms, rank] = await Promise.all([
      context.supabase.from("wallets").select("balance").eq("user_id", context.userId).single(),
      context.supabase
        .from("match_results")
        .select("*,lobbies(name)")
        .eq("user_id", context.userId)
        .order("created_at", { ascending: false })
        .limit(50),
      context.supabase
        .from("token_transactions")
        .select("*")
        .eq("user_id", context.userId)
        .order("created_at", { ascending: false })
        .limit(50),
      context.supabase
        .from("lobbies")
        .select("*")
        .neq("status", "finished")
        .order("created_at", { ascending: false })
        .limit(100),
      context.supabase.rpc("pife_ranking"),
    ]);
    if (wallet.error || history.error || ledger.error || rooms.error || rank.error)
      throw new Error("Não foi possível carregar sua conta.");
    return {
      balance: wallet.data.balance,
      history: history.data,
      ledger: ledger.data,
      rooms: rooms.data,
      ranking: rank.data as unknown as Ranking[],
    };
  });
