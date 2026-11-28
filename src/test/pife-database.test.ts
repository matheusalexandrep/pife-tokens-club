// @vitest-environment node
import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/integrations/supabase/types";
import type { Room } from "@/lib/pife/types";
const url = process.env["SUPABASE_URL"],
  key = process.env["SUPABASE_PUBLISHABLE_KEY"],
  adminKey = process.env["SUPABASE_SERVICE_ROLE_KEY"];
const clients: SupabaseClient<Database>[] = [],
  users: string[] = [],
  rooms: string[] = [];
let admin: SupabaseClient<Database>;
function client(k: string) {
  if (!url) throw new Error("Test database unavailable");
  return createClient<Database>(url, k, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, init) => {
        const h = new Headers(init?.headers);
        if (k.startsWith("sb_") && h.get("Authorization") === `Bearer ${k}`)
          h.delete("Authorization");
        h.set("apikey", k);
        return fetch(input, { ...init, headers: h });
      },
    },
  });
}
async function action(
  c: SupabaseClient<Database>,
  name: string,
  room?: string,
  payload: Json = {},
) {
  const r = await c.rpc("pife_action", { action: name, ...(room ? { room } : {}), payload });
  if (r.error) throw new Error(r.error.message);
  return r.data;
}
async function state(c: SupabaseClient<Database>, id: string) {
  const r = await c.rpc("pife_room", { room: id });
  if (r.error) throw new Error(r.error.message);
  return r.data as unknown as Room;
}
async function makeRoom(capacity = 2, entry = 0, win_cards = 9, privateRoom = false) {
  const c = clients[0];
  if (!c) throw new Error("Missing test player");
  const id = await action(c, "create", undefined, {
    name: "Teste de regras",
    capacity,
    entry,
    initial_points: 100,
    win_cards,
    private: privateRoom,
  });
  if (!id) throw new Error("Room missing");
  rooms.push(id);
  return id;
}
async function fullRoom(capacity = 2, entry = 0, win_cards = 9) {
  const id = await makeRoom(capacity, entry, win_cards);
  for (let i = 1; i < capacity; i++) {
    const c = clients[i];
    if (c) await action(c, "join", id);
  }
  const host = clients[0];
  if (host) await action(host, "start", id);
  return id;
}
async function balance(uid: string) {
  const r = await admin.from("wallets").select("balance").eq("user_id", uid).single();
  if (r.error) throw new Error(r.error.message);
  return r.data.balance;
}
describe.skipIf(!url || !key || !adminKey)("Authoritative Pife database", () => {
  beforeAll(async () => {
    if (!key || !adminKey) throw new Error("Missing test credentials");
    admin = client(adminKey);
    for (let i = 0; i < 4; i++) {
      const email = `pife-test-${crypto.randomUUID()}@example.com`,
        password = crypto.randomUUID() + "aA9!";
      const r = await admin.auth.admin.createUser({ email, password, email_confirm: true });
      if (r.error || !r.data.user) throw new Error("Test account creation failed");
      users.push(r.data.user.id);
      const c = client(key);
      const s = await c.auth.signInWithPassword({ email, password });
      if (s.error) throw new Error("Test login failed");
      clients.push(c);
    }
  }, 60000);
  afterAll(async () => {
    if (!admin) return;
    if (rooms.length) {
      await admin.from("match_results").delete().in("lobby_id", rooms);
      await admin.from("token_transactions").delete().in("lobby_id", rooms);
      await admin.from("lobbies").delete().in("id", rooms);
    }
    if (users.length) {
      await admin.from("token_transactions").delete().in("user_id", users);
      await admin.from("wallets").delete().in("user_id", users);
      for (const id of users) await admin.auth.admin.deleteUser(id);
    }
  }, 60000);
  it("gives a new account 1000 virtual tokens and records the grant", async () => {
    const id = users[0];
    if (!id) throw new Error("Missing account");
    expect(await balance(id)).toBe(1000);
    const r = await admin.from("token_transactions").select("amount,kind").eq("user_id", id);
    expect(r.data).toEqual([{ amount: 1000, kind: "welcome" }]);
  });
  it("allows different-suit kings as a set", async () => {
    const c = clients[0];
    if (!c) throw new Error("Missing account");
    const r = await c.rpc("valid_meld", { cards: [12, 25, 38] });
    expect(r.data).toBe(true);
  });
  it("allows 4-5-6 of clubs as a run", async () => {
    const c = clients[0];
    if (!c) throw new Error("Missing account");
    expect((await c.rpc("valid_meld", { cards: [3, 4, 5] })).data).toBe(true);
  });
  it("rejects repeated suits in sets from the two decks", async () => {
    const c = clients[0];
    if (!c) throw new Error("Missing account");
    expect((await c.rpc("valid_meld", { cards: [12, 64, 25] })).data).toBe(false);
  });
  it("rejects mixed-suit runs", async () => {
    const c = clients[0];
    if (!c) throw new Error("Missing account");
    expect((await c.rpc("valid_meld", { cards: [3, 17, 5] })).data).toBe(false);
  });
  it("starts everyone with nine distinct physical cards and equal 100 points", async () => {
    const id = await fullRoom(4),
      c = clients[0];
    if (!c) throw new Error("Missing player");
    const s = await state(c, id);
    expect(s.players.map((p) => p.card_count)).toEqual([9, 9, 9, 9]);
    expect(s.players.map((p) => p.points)).toEqual([100, 100, 100, 100]);
    expect(s.deck_count).toBe(67);
    const r = await admin.from("lobby_members").select("hand").eq("lobby_id", id);
    const all = r.data?.flatMap((p) => p.hand) ?? [];
    expect(new Set(all).size).toBe(36);
  });
  it("does not disclose opponents cards or grant direct state access", async () => {
    const id = await fullRoom(),
      c = clients[0],
      uid = users[0];
    if (!c || !uid) throw new Error("Missing player");
    const s = await state(c, id);
    expect(s.players.find((p) => p.user_id !== uid)?.hand).toEqual([]);
    expect(s.players.find((p) => p.user_id === uid)?.hand).toHaveLength(9);
    expect((await c.from("game_states").select("*")).data).toEqual([]);
  });
  it("rejects an out-of-turn purchase", async () => {
    const id = await fullRoom(),
      c = clients[0];
    if (!c) throw new Error("Missing player");
    const s = await state(c, id),
      index = users.findIndex((u) => u !== s.turn_id),
      other = clients[index];
    if (!other) throw new Error("Missing opponent");
    await expect(action(other, "draw", id)).rejects.toThrow("Aguarde a sua vez");
  });
  it("requires one draw, forbids a second draw and advances after discard", async () => {
    const id = await fullRoom(),
      c = clients[0];
    if (!c) throw new Error("Missing player");
    const s = await state(c, id),
      turn = clients[users.indexOf(s.turn_id ?? "")];
    if (!turn) throw new Error("Missing turn player");
    await expect(action(turn, "discard", id, { card: 0 })).rejects.toThrow("Compre");
    await action(turn, "draw", id);
    const after = await state(turn, id),
      mine = after.players.find((p) => p.user_id === after.turn_id);
    expect(mine?.hand).toHaveLength(10);
    await expect(action(turn, "draw", id)).rejects.toThrow("já comprou");
    const card = mine?.hand[0];
    if (card === undefined) throw new Error("Card missing");
    await action(turn, "discard", id, { card });
    expect((await state(turn, id)).turn_id).not.toBe(after.turn_id);
  });
  it("keeps private rooms inaccessible without the invitation", async () => {
    const id = await makeRoom(2, 0, 9, true),
      other = clients[1],
      host = clients[0];
    if (!other || !host) throw new Error("Missing players");
    await expect(action(other, "join", id)).rejects.toThrow("código de convite");
    const invite = (await state(host, id)).invite;
    expect(invite).toHaveLength(10);
    await action(other, "invite", undefined, { code: invite ?? "" });
    expect((await state(other, id)).players).toHaveLength(2);
  });
  it("rejects insufficient tokens without creating a lobby or negative balance", async () => {
    const c = clients[0],
      uid = users[0];
    if (!c || !uid) throw new Error("Missing player");
    await expect(makeRoom(2, 100000)).rejects.toThrow("Tokens insuficientes");
    expect(await balance(uid)).toBeGreaterThanOrEqual(0);
  });
  it("deducts 100 from each of four players at start and awards exactly 400 once", async () => {
    const uid = users[0],
      host = clients[0];
    if (!uid || !host) throw new Error("Missing player");
    const before = await Promise.all(users.map(balance));
    const id = await fullRoom(4, 100);
    for (let i = 0; i < 4; i++) {
      const u = users[i],
        b = before[i];
      if (!u || b === undefined) throw new Error("Missing player");
      expect(await balance(u)).toBe(b - 100);
    }
    expect((await state(host, id)).pot).toBe(400);
    await admin.from("game_states").update({ turn_id: uid, phase: "discard" }).eq("lobby_id", id);
    await admin
      .from("lobby_members")
      .update({ hand: [0, 1, 2, 16, 17, 18, 32, 33, 34, 50] })
      .eq("lobby_id", id)
      .eq("user_id", uid);
    await action(host, "win", id, { card: 50 });
    expect(await balance(uid)).toBe((before[0] ?? 0) + 300);
    expect((await state(host, id)).revealed).toHaveLength(3);
    await expect(action(host, "win", id, { card: 50 })).rejects.toThrow();
    expect(await balance(uid)).toBe((before[0] ?? 0) + 300);
  });
  it("wins with all ten cards without a discard", async () => {
    const id = await fullRoom(2, 0, 10),
      uid = users[0],
      host = clients[0];
    if (!uid || !host) throw new Error("Missing player");
    await admin.from("game_states").update({ turn_id: uid, phase: "discard" }).eq("lobby_id", id);
    await admin
      .from("lobby_members")
      .update({ hand: [0, 1, 2, 3, 16, 17, 18, 32, 33, 34] })
      .eq("lobby_id", id)
      .eq("user_id", uid);
    await action(host, "win", id);
    const s = await state(host, id);
    expect(s.lobby.status).toBe("finished");
    expect(s.players.find((p) => p.user_id === uid)?.hand).toHaveLength(10);
  });
  it("rejects a win with an invalid hand", async () => {
    const id = await fullRoom(),
      uid = users[0],
      host = clients[0];
    if (!uid || !host) throw new Error("Missing player");
    await admin.from("game_states").update({ turn_id: uid, phase: "discard" }).eq("lobby_id", id);
    await admin
      .from("lobby_members")
      .update({ hand: [0, 4, 7, 13, 18, 23, 29, 33, 40, 50] })
      .eq("lobby_id", id)
      .eq("user_id", uid);
    await expect(action(host, "win", id, { card: 50 })).rejects.toThrow("não formam jogos válidos");
  });
  it("free rooms leave wallet balances unchanged", async () => {
    const uid = users[0];
    if (!uid) throw new Error("Missing player");
    const before = await balance(uid);
    await fullRoom(2, 0);
    expect(await balance(uid)).toBe(before);
  });
});
