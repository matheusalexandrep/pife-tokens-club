// @vitest-environment node
import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Room } from "@/lib/pife/types";

const url = process.env["SUPABASE_URL"];
const key = process.env["SUPABASE_PUBLISHABLE_KEY"];
const adminKey = process.env["SUPABASE_SERVICE_ROLE_KEY"];

type GuestPlayer = { id: string; secret: string; name: string };
const players: GuestPlayer[] = [];
const rooms: string[] = [];
let anon: SupabaseClient;
let admin: SupabaseClient;

function makeClient(k: string) {
  if (!url) throw new Error("Test database unavailable");
  return createClient(url, k, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, init) => {
        const h = new Headers(init?.headers);
        if (k.startsWith("sb_") && h.get("Authorization") === `Bearer ${k}`) {
          h.delete("Authorization");
        }
        h.set("apikey", k);
        return fetch(input, { ...init, headers: h });
      },
    },
  });
}

async function action(
  p: GuestPlayer,
  name: string,
  room?: string,
  payload: Record<string, unknown> = {},
) {
  const r = await anon.rpc("pife_action", {
    action: name,
    player_id: p.id,
    player_secret: p.secret,
    ...(room ? { room } : {}),
    payload,
  });
  if (r.error) throw new Error(r.error.message);
  return r.data as string;
}

async function state(p: GuestPlayer, id: string) {
  const r = await anon.rpc("pife_room", {
    room: id,
    player_id: p.id,
    player_secret: p.secret,
  });
  if (r.error) throw new Error(r.error.message);
  return r.data as unknown as Room;
}

async function makeRoom(
  capacity = 2,
  matchTokens = 10,
  lossPenalty = 2,
  winCards = 9,
  privateRoom = false,
) {
  const host = players[0];
  if (!host) throw new Error("Missing test player");
  const id = await action(host, "create", undefined, {
    name: "Teste de regras",
    capacity,
    match_tokens: matchTokens,
    loss_penalty: lossPenalty,
    win_cards: winCards,
    private: privateRoom,
    player_name: host.name,
  });
  if (!id) throw new Error("Room missing");
  rooms.push(id);
  return id;
}

async function fullRoom(capacity = 2, matchTokens = 10, lossPenalty = 2, winCards = 9) {
  const id = await makeRoom(capacity, matchTokens, lossPenalty, winCards);
  for (let i = 1; i < capacity; i++) {
    const guest = players[i];
    if (guest) await action(guest, "join", id, { player_name: guest.name });
  }
  const host = players[0];
  if (host) await action(host, "start", id);
  return id;
}

describe.skipIf(!url || !key || !adminKey)("Authoritative Pife database (no-login)", () => {
  beforeAll(() => {
    if (!key || !adminKey) throw new Error("Missing test credentials");
    anon = makeClient(key);
    admin = makeClient(adminKey);
    for (let i = 0; i < 4; i++) {
      players.push({
        id: crypto.randomUUID(),
        secret: crypto.randomUUID(),
        name: `Jogador ${i + 1}`,
      });
    }
  });

  afterAll(async () => {
    if (!admin || !rooms.length) return;
    await admin.from("lobbies").delete().in("id", rooms);
  });

  it("starts players with configured match_tokens and 9 cards each", async () => {
    const id = await fullRoom(2, 10, 5);
    const host = players[0];
    if (!host) throw new Error("Missing player");
    const s = await state(host, id);
    expect(s.players.map((p) => p.card_count)).toEqual([9, 9]);
    expect(s.players.map((p) => p.points)).toEqual([10, 10]);
    expect(s.players.map((p) => p.player_name)).toEqual(["Jogador 1", "Jogador 2"]);
  });

  it("deducts loss_penalty from opponents on round win and eliminates at 0", async () => {
    const id = await fullRoom(2, 10, 5);
    const host = players[0];
    const opp = players[1];
    if (!host || !opp) throw new Error("Missing players");

    await admin
      .from("game_states")
      .update({ turn_id: host.id, phase: "discard" })
      .eq("lobby_id", id);
    await admin
      .from("lobby_members")
      .update({ hand: [0, 1, 2, 16, 17, 18, 32, 33, 34, 50] })
      .eq("lobby_id", id)
      .eq("user_id", host.id);

    await action(host, "win", id, { card: 50 });
    const afterRound1 = await state(host, id);
    expect(afterRound1.lobby.status).toBe("playing");
    expect(afterRound1.phase).toBe("round_end");
    expect(afterRound1.players.find((p) => p.user_id === host.id)?.points).toBe(10);
    expect(afterRound1.players.find((p) => p.user_id === opp.id)?.points).toBe(5);

    await action(host, "next_round", id);
    await admin
      .from("game_states")
      .update({ turn_id: host.id, phase: "discard" })
      .eq("lobby_id", id);
    await admin
      .from("lobby_members")
      .update({ hand: [0, 1, 2, 16, 17, 18, 32, 33, 34, 50] })
      .eq("lobby_id", id)
      .eq("user_id", host.id);

    await action(host, "win", id, { card: 50 });
    const finished = await state(host, id);
    expect(finished.lobby.status).toBe("finished");
    expect(finished.winner_id).toBe(host.id);
    expect(finished.players.find((p) => p.user_id === opp.id)?.points).toBe(0);
  });
});
