// @vitest-environment node
import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { neon } from "@neondatabase/serverless";
import type { Room } from "@/lib/pife/types";

const databaseUrl = process.env["DATABASE_URL"] || process.env["NEON_DATABASE_URL"];

type GuestPlayer = { id: string; secret: string; name: string };
const players: GuestPlayer[] = [];
const rooms: string[] = [];
let sql: ReturnType<typeof neon>;

async function action(
  p: GuestPlayer,
  name: string,
  room?: string,
  payload: Record<string, unknown> = {},
) {
  const rows = (await sql.query(
    "SELECT public.pife_action($1, $2::uuid, $3::uuid, $4::uuid, $5::jsonb) AS id",
    [name, p.id, p.secret, room ?? null, JSON.stringify(payload)],
  )) as Array<{ id: string }>;
  const id = rows[0]?.id;
  if (!id) throw new Error("Missing room id");
  return id;
}

async function state(p: GuestPlayer, id: string) {
  const rows = (await sql.query("SELECT public.pife_room($1::uuid, $2::uuid, $3::uuid) AS room", [
    id,
    p.id,
    p.secret,
  ])) as Array<{ room: Room }>;
  const room = rows[0]?.room;
  if (!room) throw new Error("Missing room state");
  return room;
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
    name: "Teste Neon",
    capacity,
    match_tokens: matchTokens,
    loss_penalty: lossPenalty,
    win_cards: winCards,
    private: privateRoom,
    player_name: host.name,
  });
  rooms.push(id);
  return id;
}

async function completeInitialDraw(id: string, seatedPlayers: GuestPlayer[]) {
  const byId = new Map(seatedPlayers.map((p) => [p.id, p]));
  const viewer = seatedPlayers[0]!;
  for (let guard = 0; guard < 12; guard++) {
    const curr = await state(viewer, id);
    if (curr.phase !== "initial_draw") return;
    if (curr.initial_draw_resolved_at) {
      await action(viewer, "begin_after_draw", id);
      return;
    }
    const participants = curr.initial_draw_participants ?? [];
    const picks = curr.initial_draw_picks ?? {};
    for (const uid of participants) {
      if (picks[uid] !== undefined) continue;
      const pl = byId.get(uid);
      if (pl) await action(pl, "initial_draw_pick", id);
    }
  }
  throw new Error("Initial draw did not resolve within expected rounds");
}

async function fullRoom(capacity = 2, matchTokens = 10, lossPenalty = 2, winCards = 9) {
  const id = await makeRoom(capacity, matchTokens, lossPenalty, winCards);
  const seated: GuestPlayer[] = [];
  const host = players[0];
  if (host) seated.push(host);
  for (let i = 1; i < capacity; i++) {
    const guest = players[i];
    if (guest) {
      await action(guest, "join", id, { player_name: guest.name });
      seated.push(guest);
    }
  }
  if (host) await action(host, "start", id);
  await completeInitialDraw(id, seated);
  return id;
}

describe.skipIf(!databaseUrl)("Authoritative Neon PostgreSQL Pife database", () => {
  beforeAll(() => {
    if (!databaseUrl) throw new Error("Missing DATABASE_URL");
    sql = neon(databaseUrl);
    for (let i = 0; i < 6; i++) {
      players.push({
        id: crypto.randomUUID(),
        secret: crypto.randomUUID(),
        name: `Jogador ${i + 1}`,
      });
    }
  });

  afterAll(async () => {
    if (!sql || !rooms.length) return;
    await sql.query("DELETE FROM public.lobbies WHERE id = ANY($1::uuid[])", [rooms]);
  });

  it("supports 6-player lobbies with 9 cards each and configured match tokens", async () => {
    const id = await fullRoom(6, 10, 2);
    const host = players[0];
    if (!host) throw new Error("Missing player");
    const s = await state(host, id);
    expect(s.players).toHaveLength(6);
    expect(s.players.map((p) => p.card_count)).toEqual([9, 9, 9, 9, 9, 9]);
    expect(s.players.map((p) => p.points)).toEqual([10, 10, 10, 10, 10, 10]);
    expect(s.deck_count).toBe(50);
    expect(s.top_discard).toBeNull();
  });

  it("transfers lost opponent tokens to the round winner and eliminates opponents at 0", async () => {
    const id = await fullRoom(2, 10, 5);
    const host = players[0];
    const opp = players[1];
    if (!host || !opp) throw new Error("Missing players");

    await sql.query(
      "UPDATE public.game_states SET turn_id = $1::uuid, phase = 'discard' WHERE lobby_id = $2::uuid",
      [host.id, id],
    );
    await sql.query(
      "UPDATE public.lobby_members SET hand = ARRAY[0,1,2,16,17,18,32,33,34,50] WHERE lobby_id = $1::uuid AND user_id = $2::uuid",
      [id, host.id],
    );

    await action(host, "win", id, { card: 50 });
    const afterRound1 = await state(host, id);
    expect(afterRound1.lobby.status).toBe("playing");
    expect(afterRound1.phase).toBe("round_end");
    expect(afterRound1.players.find((p) => p.user_id === host.id)?.points).toBe(15);
    expect(afterRound1.players.find((p) => p.user_id === opp.id)?.points).toBe(5);

    await action(host, "next_round", id);
    await sql.query(
      "UPDATE public.game_states SET turn_id = $1::uuid, phase = 'discard' WHERE lobby_id = $2::uuid",
      [host.id, id],
    );
    await sql.query(
      "UPDATE public.lobby_members SET hand = ARRAY[0,1,2,16,17,18,32,33,34,50] WHERE lobby_id = $1::uuid AND user_id = $2::uuid",
      [id, host.id],
    );

    await action(host, "win", id, { card: 50 });
    const finished = await state(host, id);
    expect(finished.lobby.status).toBe("finished");
    expect(finished.winner_id).toBe(host.id);
    expect(finished.players.find((p) => p.user_id === host.id)?.points).toBe(20);
    expect(finished.players.find((p) => p.user_id === opp.id)?.points).toBe(0);
  });

  it("dissolves a lobby immediately when the last player leaves", async () => {
    const id = await makeRoom(2, 10, 1);
    const host = players[0];
    if (!host) throw new Error("Missing player");

    await action(host, "leave", id);
    const rows = (await sql.query("SELECT id FROM public.lobbies WHERE id = $1::uuid", [
      id,
    ])) as Array<{ id: string }>;
    expect(rows).toHaveLength(0);
  });

  it("allows starting a 6-player lobby with 2 players and promotes mid-round joiners into the very next round", async () => {
    const id = await makeRoom(6, 10, 2);
    const host = players[0];
    const p2 = players[1];
    const p3 = players[2];
    if (!host || !p2 || !p3) throw new Error("Missing players");

    // 2nd player joins 6-seat lobby -> host can start immediately with 2 players
    await action(p2, "join", id, { player_name: p2.name });
    await action(host, "start", id);
    await completeInitialDraw(id, [host, p2]);

    // 3rd player joins while Round 1 is in progress -> enters queue for the NEXT ROUND (waiting_next_round)
    await action(p3, "join", id, { player_name: p3.name });
    const mid = await state(p3, id);
    const p3State = mid.players.find((p) => p.user_id === p3.id);
    expect(p3State?.waiting_next_round).toBe(true);
    expect(p3State?.waiting_next_match).toBe(false);
    expect(p3State?.card_count).toBe(0);
    expect(mid.lobby.player_count).toBe(3);

    // Host wins Round 1 (p2 loses 2 tokens; p3 is NOT penalized while waiting for Round 2)
    await sql.query(
      "UPDATE public.game_states SET turn_id = $1::uuid, phase = 'discard' WHERE lobby_id = $2::uuid",
      [host.id, id],
    );
    await sql.query(
      "UPDATE public.lobby_members SET hand = ARRAY[0,1,2,16,17,18,32,33,34,50] WHERE lobby_id = $1::uuid AND user_id = $2::uuid",
      [id, host.id],
    );
    await action(host, "win", id, { card: 50 });

    const roundEnd = await state(p3, id);
    expect(roundEnd.lobby.status).toBe("playing");
    expect(roundEnd.phase).toBe("round_end");
    expect(roundEnd.round_winner_id).toBe(host.id);
    expect(roundEnd.players.find((p) => p.user_id === host.id)?.points).toBe(12);
    expect(roundEnd.players.find((p) => p.user_id === p2.id)?.points).toBe(8);
    expect(roundEnd.players.find((p) => p.user_id === p3.id)?.points).toBe(10);
    expect(roundEnd.players.find((p) => p.user_id === p3.id)?.waiting_next_round).toBe(true);

    // Start Round 2 -> p3 automatically enters Round 2 with 9 cards and full 10 tokens!
    await action(host, "next_round", id);
    const round2 = await state(p3, id);
    expect(round2.lobby.status).toBe("playing");
    expect(round2.round_number).toBe(2);
    expect(round2.phase).toBe("draw");
    expect(round2.players).toHaveLength(3);
    expect(round2.players.every((p) => !p.waiting_next_round && !p.waiting_next_match)).toBe(true);
    expect(round2.players.map((p) => p.card_count)).toEqual([9, 9, 9]);
    expect(round2.players.find((p) => p.user_id === p3.id)?.points).toBe(10);
  });

  it("purges finished lobbies so no victory history accumulates in the database", async () => {
    const id = await fullRoom(2, 5, 5);
    const host = players[0];
    if (!host) throw new Error("Missing player");

    await sql.query(
      "UPDATE public.game_states SET turn_id = $1::uuid, phase = 'discard' WHERE lobby_id = $2::uuid",
      [host.id, id],
    );
    await sql.query(
      "UPDATE public.lobby_members SET hand = ARRAY[0,1,2,16,17,18,32,33,34,50] WHERE lobby_id = $1::uuid AND user_id = $2::uuid",
      [id, host.id],
    );
    await action(host, "win", id, { card: 50 });

    await sql.query(
      "UPDATE public.game_states SET updated_at = now() - interval '6 minutes' WHERE lobby_id = $1::uuid",
      [id],
    );
    await sql.query("SELECT public.pife_cleanup_empty_lobbies()");

    const rows = (await sql.query("SELECT id FROM public.lobbies WHERE id = $1::uuid", [
      id,
    ])) as Array<{ id: string }>;
    expect(rows).toHaveLength(0);
  });

  it("auto-discards the excess card on 9-card win even if player selected a winning card or none", async () => {
    const id = await fullRoom(2, 5, 5);
    const host = players[0];
    if (!host) throw new Error("Missing player");

    // Exact hand from bug report: A-2-3♣ (0,1,2), J-Q-K♥ (36,37,38), 8-9-10♣ (7,8,9) + extra card 20
    await sql.query(
      "UPDATE public.game_states SET turn_id = $1::uuid, phase = 'discard' WHERE lobby_id = $2::uuid",
      [host.id, id],
    );
    await sql.query(
      "UPDATE public.lobby_members SET hand = ARRAY[0,1,2,36,37,38,7,8,9,20] WHERE lobby_id = $1::uuid AND user_id = $2::uuid",
      [id, host.id],
    );

    // Player had 8♣ (id 7) selected instead of extra card 20 -> should still win!
    await action(host, "win", id, { card: 7 });
    const finished = await state(host, id);
    expect(finished.lobby.status).toBe("finished");
    expect(finished.winner_id).toBe(host.id);
    expect(finished.top_discard).toBe(20);
  });

  it("allows cutting in line out of turn with win_discard ONLY when top discard completes the winning hand", async () => {
    const id = await fullRoom(3, 5, 5);
    const p1 = players[0];
    const p2 = players[1];
    const p3 = players[2];
    if (!p1 || !p2 || !p3) throw new Error("Missing players");

    // p1 discards 8♣ (7), so it is now p2's turn (phase='draw'), NOT p3's turn.
    // p3 needs 8♣ (7) as the last card to complete A-2-3♣, J-Q-K♥, 8-9-10♣ (holding junk card 20).
    await sql.query(
      "UPDATE public.game_states SET turn_id = $1::uuid, phase = 'draw', discard = ARRAY[7], last_discard_by = $2::uuid WHERE lobby_id = $3::uuid",
      [p2.id, p1.id, id],
    );
    await sql.query(
      "UPDATE public.lobby_members SET hand = ARRAY[0,1,2,36,37,38,8,9,20] WHERE lobby_id = $1::uuid AND user_id = $2::uuid",
      [id, p3.id],
    );
    // p2 does NOT have a winning hand with 7 -> win_discard must fail
    await sql.query(
      "UPDATE public.lobby_members SET hand = ARRAY[0,4,10,14,20,25,30,35,40] WHERE lobby_id = $1::uuid AND user_id = $2::uuid",
      [id, p2.id],
    );
    await expect(action(p2, "win_discard", id)).rejects.toThrow("não fecha um jogo válido");

    // p3 cuts ahead of p2's turn and wins using 8♣ (7) from the discard pile!
    await action(p3, "win_discard", id);
    const finished = await state(p3, id);
    expect(finished.lobby.status).toBe("finished");
    expect(finished.winner_id).toBe(p3.id);
    expect(finished.top_discard).toBe(20);
  });

  it("accepts Q-K-A (Ace high) and A-2-3 (Ace low) sequences in Neon SQL, rejecting K-A-2", async () => {
    const [qka, a23, ka2] = await Promise.all([
      sql.query("SELECT public.valid_meld(ARRAY[11, 12, 0]) AS ok"),
      sql.query("SELECT public.valid_meld(ARRAY[0, 1, 2]) AS ok"),
      sql.query("SELECT public.valid_meld(ARRAY[12, 0, 1]) AS ok"),
    ]);
    expect((qka as Array<{ ok: boolean }>)[0]?.ok).toBe(true);
    expect((a23 as Array<{ ok: boolean }>)[0]?.ok).toBe(true);
    expect((ka2 as Array<{ ok: boolean }>)[0]?.ok).toBe(false);
  });

  it("decrements player_count when abandoning a playing match and purges inactive ghost rooms", async () => {
    const id = await fullRoom(3, 5, 1);
    const p1 = players[0];
    const p2 = players[1];
    if (!p1 || !p2) throw new Error("Missing players");

    // p1 abandons active 3-player game -> player_count drops from 3 to 2 immediately
    await action(p1, "leave", id);
    const mid = await state(p2, id);
    expect(mid.lobby.player_count).toBe(2);

    // Simulate remaining players closing their browsers for 16 minutes -> ghost room is purged
    await sql.query(
      "UPDATE public.game_states SET updated_at = now() - interval '16 minutes' WHERE lobby_id = $1::uuid",
      [id],
    );
    await sql.query(
      "UPDATE public.lobby_members SET last_seen_at = now() - interval '16 minutes' WHERE lobby_id = $1::uuid",
      [id],
    );
    await sql.query("SELECT public.pife_cleanup_empty_lobbies()");
    const rows = (await sql.query("SELECT id FROM public.lobbies WHERE id = $1::uuid", [
      id,
    ])) as Array<{ id: string }>;
    expect(rows).toHaveLength(0);
  });

  it("discards an unmatched card and draws from the deck automatically on timeout", async () => {
    const p1 = players[0]!;
    const p2 = players[1]!;
    const id = await fullRoom(2, 5, 1, 9);

    const before = await state(p1, id);
    const active = before.turn_id === p1.id ? p1 : p2;
    const other = before.turn_id === p1.id ? p2 : p1;

    // A-2-3♣ (0,1,2) + 5♦/5♥/5♠ (17,30,43) + J♦/Q♦ (23,24) + isolated 9♥ (34)
    const riggedHand = [0, 1, 2, 17, 30, 43, 23, 24, 34];
    const riggedDeck = [50, 51, 60, 61];
    await sql.query(
      "UPDATE public.lobby_members SET hand = $1::int[] WHERE lobby_id = $2::uuid AND user_id = $3::uuid",
      [riggedHand, id, active.id],
    );
    await sql.query(
      "UPDATE public.game_states SET phase = 'draw', deck = $1::int[], discard = ARRAY[10], updated_at = now() - interval '35 seconds' WHERE lobby_id = $2::uuid",
      [riggedDeck, id],
    );

    await action(other, "timeout", id);

    const after = await state(active, id);
    expect(after.turn_id).toBe(other.id);
    expect(after.phase).toBe("draw");
    expect(after.top_discard).toBe(34);
    expect(after.last_discard_by).toBe(active.id);
    expect(after.deck_count).toBe(riggedDeck.length - 1);

    const activeRow = after.players.find((pl) => pl.user_id === active.id);
    expect(activeRow?.hand).toHaveLength(9);
    expect(activeRow?.hand).not.toContain(34);
    expect(activeRow?.hand).toContain(50);
    for (const kept of [0, 1, 2, 17, 30, 43, 23, 24]) {
      expect(activeRow?.hand).toContain(kept);
    }
  });

  it("gives a mid-match leaver 10s to return, otherwise moves them to waiting_next_round, returns hand to bottom of deck, skips turn, and dissolves lobby when empty", async () => {
    const id = await fullRoom(3, 5, 1);
    const all = [players[0]!, players[1]!, players[2]!];
    const before = await state(all[0]!, id);
    const leaver = all.find((pl) => pl.id === before.turn_id)!;
    const remaining = all.filter((pl) => pl.id !== leaver.id);
    const viewer = remaining[0]!;
    const third = remaining[1]!;

    const leaverState = await state(leaver, id);
    const leaverHand = leaverState.players.find((pl) => pl.user_id === leaver.id)?.hand ?? [];
    expect(leaverHand).toHaveLength(9);

    const deckBeforeRows = (await sql.query(
      "SELECT deck FROM public.game_states WHERE lobby_id = $1::uuid",
      [id],
    )) as Array<{ deck: number[] }>;
    const deckBefore = deckBeforeRows[0]?.deck ?? [];
    expect(deckBefore.length).toBeGreaterThan(0);

    // 1. Leaver exits -> starts 10s grace window; returning immediately keeps their 9 cards!
    await action(leaver, "leave", id);
    const duringGrace = await state(viewer, id);
    const graceRow = duringGrace.players.find((pl) => pl.user_id === leaver.id);
    expect(graceRow?.left_at).toBeTruthy();
    expect(graceRow?.waiting_next_round).toBe(false);
    expect(duringGrace.lobby.player_count).toBe(2);

    // Returning within 10s restores full hand and clears left_at
    const returned = await state(leaver, id);
    const returnedRow = returned.players.find((pl) => pl.user_id === leaver.id);
    expect(returnedRow?.left_at).toBeNull();
    expect(returnedRow?.hand).toEqual(leaverHand);
    expect(returned.lobby.player_count).toBe(3);

    // 2. Leaver exits again and does NOT return within 10s
    await action(leaver, "leave", id);
    await sql.query(
      "UPDATE public.lobby_members SET left_at = now() - interval '12 seconds' WHERE lobby_id = $1::uuid AND user_id = $2::uuid",
      [id, leaver.id],
    );

    const after = await state(viewer, id);
    const leaverAfter = after.players.find((pl) => pl.user_id === leaver.id);
    expect(leaverAfter?.waiting_next_round).toBe(true);
    expect(leaverAfter?.card_count).toBe(0);
    // Turn skipped to one of the remaining active players in draw phase
    expect(after.turn_id).not.toBe(leaver.id);
    expect(remaining.map((pl) => pl.id)).toContain(after.turn_id);
    expect(after.phase).toBe("draw");

    // Cards returned strictly to the BOTTOM of the deck (prefix unchanged, tail = leaver's hand)
    const deckAfterRows = (await sql.query(
      "SELECT deck FROM public.game_states WHERE lobby_id = $1::uuid",
      [id],
    )) as Array<{ deck: number[] }>;
    const deckAfter = deckAfterRows[0]?.deck ?? [];
    expect(deckAfter).toHaveLength(deckBefore.length + leaverHand.length);
    expect(deckAfter.slice(0, deckBefore.length)).toEqual(deckBefore);
    expect([...deckAfter.slice(deckBefore.length)].sort((a, b) => a - b)).toEqual(
      [...leaverHand].sort((a, b) => a - b),
    );

    // 3. When remaining players also leave, nobody is left -> lobby dissolved immediately
    await action(viewer, "leave", id);
    await action(third, "leave", id);
    const lobbyRows = (await sql.query("SELECT id FROM public.lobbies WHERE id = $1::uuid", [
      id,
    ])) as Array<{ id: string }>;
    expect(lobbyRows).toHaveLength(0);
  });

  it("syncs anonymous opponent hand motions (reorder and drag to table) without leaking card values", async () => {
    const id = await fullRoom(2, 5, 1);
    const p1 = players[0]!;
    const p2 = players[1]!;

    await sql.query(
      "SELECT public.pife_hand_motion($1::uuid, $2::uuid, $3::uuid, 'reorder', 1, 6, 1001)",
      [id, p1.id, p1.secret],
    );

    const view1 = await state(p2, id);
    const p1FromP2 = view1.players.find((pl) => pl.user_id === p1.id);
    expect(p1FromP2?.hand).toEqual([]);
    expect(p1FromP2?.card_count).toBe(9);
    expect(p1FromP2?.hand_motion?.kind).toBe("reorder");
    expect(p1FromP2?.hand_motion?.from_idx).toBe(1);
    expect(p1FromP2?.hand_motion?.to_idx).toBe(6);

    await sql.query(
      "SELECT public.pife_hand_motion($1::uuid, $2::uuid, $3::uuid, 'drag_table', 4, 4, 1002)",
      [id, p1.id, p1.secret],
    );
    const view2 = await state(p2, id);
    const p1Drag = view2.players.find((pl) => pl.user_id === p1.id);
    expect(p1Drag?.hand_motion?.kind).toBe("drag_table");
    expect(p1Drag?.hand_motion?.from_idx).toBe(4);
    expect(p1Drag?.hand).toEqual([]);
  });

  it("auto-discards and passes turn automatically on server poll (pife_sync_room) when a player is AFK in discard phase", async () => {
    const p1 = players[0]!;
    const p2 = players[1]!;
    const id = await fullRoom(2, 5, 1, 9);

    const before = await state(p1, id);
    const active = before.turn_id === p1.id ? p1 : p2;
    const other = before.turn_id === p1.id ? p2 : p1;

    // 10-card hand in discard phase: 3 melds + isolated 9♥ (34)
    const riggedTen = [0, 1, 2, 17, 30, 43, 23, 24, 25, 34];
    await sql.query(
      "UPDATE public.lobby_members SET hand = $1::int[] WHERE lobby_id = $2::uuid AND user_id = $3::uuid",
      [riggedTen, id, active.id],
    );
    await sql.query(
      "UPDATE public.game_states SET phase = 'discard', discard = ARRAY[10], updated_at = now() - interval '35 seconds' WHERE lobby_id = $1::uuid",
      [id],
    );

    // Nobody clicks timeout — simply polling pife_sync_room / pife_room advances the AFK turn!
    await sql.query("SELECT public.pife_sync_room($1::uuid)", [id]);

    const after = await state(active, id);
    expect(after.turn_id).toBe(other.id);
    expect(after.phase).toBe("draw");
    expect(after.top_discard).toBe(34);
    expect(after.players.find((pl) => pl.user_id === active.id)?.hand).toHaveLength(9);
    expect(after.players.find((pl) => pl.user_id === active.id)?.hand).not.toContain(34);
  });

  it("awards victory to the sole remaining player right after the opponent's 10s return window expires", async () => {
    const p1 = players[0]!;
    const p2 = players[1]!;
    const id = await fullRoom(2, 5, 1, 9);

    // p2 leaves, leaving only p1 in the room; p2 has 10s to return
    await action(p2, "leave", id);

    // Still inside the 10s return window -> match stays playing (even if turn clock was already old)
    await sql.query(
      "UPDATE public.game_states SET updated_at = now() - interval '35 seconds' WHERE lobby_id = $1::uuid",
      [id],
    );
    const duringGrace = await state(p1, id);
    expect(duringGrace.lobby.status).toBe("playing");
    expect(duringGrace.winner_id).toBeNull();

    // Opponent's 10s return window expires -> sole remaining player p1 wins immediately!
    await sql.query(
      "UPDATE public.lobby_members SET left_at = now() - interval '11 seconds' WHERE lobby_id = $1::uuid AND user_id = $2::uuid",
      [id, p2.id],
    );
    const fin = await state(p1, id);
    expect(fin.lobby.status).toBe("finished");
    expect(fin.winner_id).toBe(p1.id);
    expect(fin.players.find((pl) => pl.user_id === p2.id)?.abandoned).toBe(true);
  });

  it("closes a lobby automatically after 30s when all players silently disconnect without clicking leave", async () => {
    const id = await fullRoom(2, 5, 1, 9);
    await sql.query(
      "UPDATE public.lobby_members SET last_seen_at = now() - interval '31 seconds' WHERE lobby_id = $1::uuid",
      [id],
    );
    await sql.query("SELECT public.pife_cleanup_empty_lobbies()");
    const rows = (await sql.query("SELECT id FROM public.lobbies WHERE id = $1::uuid", [
      id,
    ])) as Array<{ id: string }>;
    expect(rows).toHaveLength(0);
  });

  it("grants the first player a 2nd draw ONLY if they return the exact card they drew from the deck", async () => {
    const p1 = players[0]!;
    const p2 = players[1]!;

    // Scenario A: returns the exact same card drawn -> keeps turn in draw phase, cannot pick up own discard, draws 2nd card, then passes turn
    const idA = await fullRoom(2, 5, 1, 9);
    const startA = await state(p1, idA);
    const firstA = startA.turn_id === p1.id ? p1 : p2;
    const secondA = startA.turn_id === p1.id ? p2 : p1;
    expect(startA.top_discard).toBeNull();
    expect(startA.first_turn_extra_draw).toBe(true);

    await action(firstA, "draw", idA);
    const afterFirstDraw = await state(firstA, idA);
    const drawnCard1 = afterFirstDraw.last_drawn_card!;
    expect(drawnCard1).not.toBeNull();
    // Privacy: opponent cannot see last_drawn_card
    const oppView = await state(secondA, idA);
    expect(oppView.last_drawn_card).toBeNull();

    // Return the exact drawn card -> keeps turn in draw phase!
    await action(firstA, "discard", idA, { card: drawnCard1 });
    const afterReturn = await state(firstA, idA);
    expect(afterReturn.turn_id).toBe(firstA.id);
    expect(afterReturn.phase).toBe("draw");
    expect(afterReturn.top_discard).toBe(drawnCard1);
    expect(afterReturn.first_turn_extra_draw).toBe(false);

    // Cannot pick up the card they just returned -> must pull 2nd card from deck
    await expect(action(firstA, "pickup", idA)).rejects.toThrow("não pode pegar a carta");

    await action(firstA, "draw", idA);
    const afterSecondDraw = await state(firstA, idA);
    const hand2 = afterSecondDraw.players.find((pl) => pl.user_id === firstA.id)!.hand;
    expect(hand2).toHaveLength(10);
    // Discarding any card after 2nd draw passes turn to secondA
    await action(firstA, "discard", idA, { card: hand2[hand2.length - 1]! });
    const afterPassA = await state(firstA, idA);
    expect(afterPassA.turn_id).toBe(secondA.id);
    expect(afterPassA.phase).toBe("draw");

    // Scenario B: discards a DIFFERENT card from hand -> 2nd draw option is NOT valid, turn passes immediately
    const idB = await fullRoom(2, 5, 1, 9);
    const startB = await state(p1, idB);
    const firstB = startB.turn_id === p1.id ? p1 : p2;
    const secondB = startB.turn_id === p1.id ? p2 : p1;

    await action(firstB, "draw", idB);
    const afterDrawB = await state(firstB, idB);
    const drawnB = afterDrawB.last_drawn_card!;
    const otherCard = afterDrawB.players
      .find((pl) => pl.user_id === firstB.id)!
      .hand.find((c) => c !== drawnB)!;

    await action(firstB, "discard", idB, { card: otherCard });
    const afterDiscardB = await state(firstB, idB);
    expect(afterDiscardB.turn_id).toBe(secondB.id);
    expect(afterDiscardB.phase).toBe("draw");
    expect(afterDiscardB.first_turn_extra_draw).toBe(false);
  });

  it("disqualifies a player immediately upon reaching 0 tokens in a 3-player match while others keep playing", async () => {
    const p1 = players[0]!;
    const p2 = players[1]!;
    const p3 = players[2]!;
    const id = await fullRoom(3, 10, 5);

    // Put p3 at 5 tokens so losing 1 round drops p3 to 0 (disqualified), while p2 drops to 5 and stays alive
    await sql.query(
      "UPDATE public.lobby_members SET points = 5 WHERE lobby_id = $1::uuid AND user_id = $2::uuid",
      [id, p3.id],
    );
    await sql.query(
      "UPDATE public.game_states SET turn_id = $1::uuid, phase = 'discard' WHERE lobby_id = $2::uuid",
      [p1.id, id],
    );
    await sql.query(
      "UPDATE public.lobby_members SET hand = ARRAY[0,1,2,16,17,18,32,33,34,50] WHERE lobby_id = $1::uuid AND user_id = $2::uuid",
      [id, p1.id],
    );

    await action(p1, "win", id, { card: 50 });
    const afterWin = await state(p1, id);
    expect(afterWin.lobby.status).toBe("playing");
    expect(afterWin.phase).toBe("round_end");

    const p1Row = afterWin.players.find((pl) => pl.user_id === p1.id)!;
    const p2Row = afterWin.players.find((pl) => pl.user_id === p2.id)!;
    const p3Row = afterWin.players.find((pl) => pl.user_id === p3.id)!;
    expect(p1Row.points).toBe(20); // gained 5 from p2 + 5 from p3
    expect(p2Row.points).toBe(5);
    expect(p2Row.eliminated).toBe(false);
    expect(p3Row.points).toBe(0);
    expect(p3Row.eliminated).toBe(true);
    expect(p3Row.card_count).toBe(0);

    // Disqualified player p3 cannot start the next round
    await expect(action(p3, "next_round", id)).rejects.toThrow("desclassificados");

    // p1 starts round 2 -> p1 & p2 receive 9 cards, disqualified p3 gets 0 cards and cannot draw
    await action(p1, "next_round", id);
    const round2 = await state(p1, id);
    expect(round2.players.find((pl) => pl.user_id === p1.id)?.card_count).toBe(9);
    expect(round2.players.find((pl) => pl.user_id === p2.id)?.card_count).toBe(9);
    expect(round2.players.find((pl) => pl.user_id === p3.id)?.card_count).toBe(0);
    await expect(action(p3, "draw", id)).rejects.toThrow("desclassificado");

    // Disqualified player p3 can leave immediately without affecting the active match
    await action(p3, "leave", id);
    const afterLeave = await state(p1, id);
    expect(afterLeave.lobby.status).toBe("playing");
    expect(afterLeave.players.find((pl) => pl.user_id === p3.id)).toBeUndefined();
  });

  it("runs dynamic initial draw for 2 to 6 players with K > Q > ... > 2 > A (1), tie-breaks, duplicate prevention, full 104-card reshuffle, and single execution per lobby", async () => {
    // 1. Test Ace = 1 (lowest) loses to 2, and King = 13 (highest) beats everything, plus tie-break with 3 players!
    const p1 = players[0]!;
    const p2 = players[1]!;
    const p3 = players[2]!;
    const id3 = await makeRoom(6, 10, 5, 9);
    await action(p2, "join", id3, { player_name: p2.name });
    await action(p3, "join", id3, { player_name: p3.name });
    await action(p1, "start", id3);

    const drawStart = await state(p1, id3);
    expect(drawStart.phase).toBe("initial_draw");
    expect(drawStart.initial_draw_done).toBe(false);
    expect(drawStart.deck_count).toBe(104);
    expect(drawStart.initial_draw_participants).toEqual([p1.id, p2.id, p3.id]);

    // Rig top of deck for deterministic verification:
    // Round 1 picks: p1 gets K♣ (12), p2 gets K♠ (51) [TIE with K!], p3 gets A♥ (26) [value 1, loses!]
    // Round 2 tie-break picks: p1 gets A♣ (0) [value 1], p2 gets 2♦ (14) [value 2 > Ace 1 -> p2 WINS!]
    await sql.query(
      `UPDATE public.game_states
       SET deck = ARRAY[12, 51, 26, 0, 14] || deck[6:cardinality(deck)]
       WHERE lobby_id = $1::uuid`,
      [id3],
    );

    // p1 picks K♣ (12)
    await action(p1, "initial_draw_pick", id3);
    // Duplicate draw by p1 must be rejected!
    await expect(action(p1, "initial_draw_pick", id3)).rejects.toThrow("já retirou sua carta");

    // Public reveal: p3 sees p1's card immediately, deck_count dropped to 103
    const mid1 = await state(p3, id3);
    expect(mid1.initial_draw_picks?.[p1.id]).toBe(12);
    expect(mid1.deck_count).toBe(103);

    // p2 picks K♠ (51), p3 picks A♥ (26) -> TIE between p1 and p2 (suits never break ties!)
    await action(p2, "initial_draw_pick", id3);
    await action(p3, "initial_draw_pick", id3);

    const afterTie = await state(p1, id3);
    expect(afterTie.phase).toBe("initial_draw");
    expect(afterTie.initial_draw_round).toBe(2);
    expect(afterTie.initial_draw_resolved_at).toBeNull();
    expect(afterTie.initial_draw_participants).toEqual([p1.id, p2.id]);
    expect(afterTie.initial_draw_prev_picks?.[p1.id]).toBe(12);
    expect(afterTie.initial_draw_prev_picks?.[p2.id]).toBe(51);
    expect(afterTie.initial_draw_prev_picks?.[p3.id]).toBe(26);

    // Non-tied p3 cannot pick in tie-break round!
    await expect(action(p3, "initial_draw_pick", id3)).rejects.toThrow("não precisa retirar carta");

    // Tie-break: p1 gets A♣ (0 -> value 1), p2 gets 2♦ (14 -> value 2) -> 2 BEATS ACE -> p2 WINS!
    await action(p1, "initial_draw_pick", id3);
    await action(p2, "initial_draw_pick", id3);

    const resolved = await state(p1, id3);
    expect(resolved.phase).toBe("initial_draw");
    expect(resolved.initial_draw_done).toBe(true);
    expect(resolved.initial_starter_id).toBe(p2.id);
    expect(resolved.initial_draw_resolved_at).toBeTruthy();

    // Auto-start after 3.5s via pife_sync_room (all 104 cards returned & reshuffled; p2 starts!)
    await sql.query(
      "UPDATE public.game_states SET initial_draw_resolved_at = now() - interval '5 seconds' WHERE lobby_id = $1::uuid",
      [id3],
    );
    const playing = await state(p1, id3);
    expect(playing.phase).toBe("draw");
    expect(playing.turn_id).toBe(p2.id);
    expect(playing.top_discard).toBeNull();
    // 104 total cards: 3 players * 9 cards = 27 dealt + 77 in deck = 104 (zero cards lost!)
    expect(playing.deck_count).toBe(77);
    expect(playing.players.every((pl) => pl.card_count === 9)).toBe(true);

    // Next round in the same lobby must NOT repeat initial draw
    await sql.query(
      "UPDATE public.game_states SET turn_id = $1::uuid, phase = 'discard' WHERE lobby_id = $2::uuid",
      [p1.id, id3],
    );
    await sql.query(
      "UPDATE public.lobby_members SET hand = ARRAY[0,1,2,16,17,18,32,33,34,50] WHERE lobby_id = $1::uuid AND user_id = $2::uuid",
      [id3, p1.id],
    );
    await action(p1, "win", id3, { card: 50 });
    await action(p1, "next_round", id3);
    const round2 = await state(p1, id3);
    expect(round2.phase).toBe("draw");
    expect(round2.round_number).toBe(2);
    expect(round2.initial_draw_done).toBe(true);

    // 2. Test 6-player full lobby initial draw + AFK auto-pick safety (never stalls!)
    const id6 = await makeRoom(6, 10, 2, 9);
    for (let i = 1; i < 6; i++) {
      await action(players[i]!, "join", id6, { player_name: players[i]!.name });
    }
    await action(players[0]!, "start", id6);
    const draw6 = await state(players[0]!, id6);
    expect(draw6.phase).toBe("initial_draw");
    expect(draw6.initial_draw_participants).toHaveLength(6);

    // Simulate AFK (>20s) without anyone clicking -> pife_sync_room auto-picks so lobby never stalls
    await sql.query(
      "UPDATE public.game_states SET updated_at = now() - interval '25 seconds' WHERE lobby_id = $1::uuid",
      [id6],
    );
    await sql.query("SELECT public.pife_sync_room($1::uuid)", [id6]);
    const afterAfk6 = await state(players[0]!, id6);
    // Either already resolved to a winner or advanced cleanly to tie-break round 2
    expect(
      Boolean(afterAfk6.initial_draw_resolved_at) || (afterAfk6.initial_draw_round ?? 1) >= 2,
    ).toBe(true);
  });

  it("does not allow a queued player (waiting_next_round) to hold a lobby open when all active players leave", async () => {
    const p1 = players[0]!;
    const p2 = players[1]!;
    const queued = players[2]!;

    const id = await makeRoom(6, 10, 2, 9);
    await action(p2, "join", id, { player_name: p2.name });
    await action(p1, "start", id);
    await completeInitialDraw(id, [p1, p2]);

    // 3rd player joins mid-round -> enters waiting queue (waiting_next_round = true)
    await action(queued, "join", id, { player_name: queued.name });
    const queuedView = await state(queued, id);
    expect(queuedView.players.find((pl) => pl.user_id === queued.id)?.waiting_next_round).toBe(
      true,
    );

    // Both active players leave -> lobby must dissolve immediately even though queued player is still present!
    await action(p1, "leave", id);
    await action(p2, "leave", id);
    const remaining = (await sql.query("SELECT id FROM public.lobbies WHERE id = $1::uuid", [
      id,
    ])) as Array<{ id: string }>;
    expect(remaining).toHaveLength(0);
  });

  it("records server-validated action_log events (deck draw private, discard & pickup public) isolated per lobby", async () => {
    const p1 = players[0]!;
    const p2 = players[1]!;
    const p3 = players[2]!;
    const p4 = players[3]!;

    // Lobby A
    const roomA = await makeRoom(2, 10, 2, 9);
    await action(p2, "join", roomA, { player_name: p2.name });
    await action(p1, "start", roomA);
    await completeInitialDraw(roomA, [p1, p2]);

    // Lobby B (separate match — must never receive Lobby A events)
    const roomB = await action(p3, "create", undefined, {
      name: `Sala B ${Date.now()}`,
      capacity: 2,
      match_tokens: 10,
      loss_penalty: 2,
      win_cards: 9,
      private: false,
      player_name: p3.name,
    });
    rooms.push(roomB);
    await action(p4, "join", roomB, { player_name: p4.name });
    await action(p3, "start", roomB);
    await completeInitialDraw(roomB, [p3, p4]);

    const initialA = await state(p1, roomA);
    expect(initialA.action_log ?? []).toHaveLength(0);

    const starter = initialA.turn_id === p1.id ? p1 : p2;
    const other = starter.id === p1.id ? p2 : p1;

    // 1. Draw from closed deck -> card_drawn_from_deck MUST have card === null for both players!
    await action(starter, "draw", roomA);
    const afterDrawOther = await state(other, roomA);
    const afterDrawStarter = await state(starter, roomA);
    expect(afterDrawOther.action_log).toHaveLength(1);
    expect(afterDrawOther.action_log?.[0]).toMatchObject({
      type: "card_drawn_from_deck",
      player_id: starter.id,
      player_name: starter.name,
      card: null,
    });
    expect(afterDrawStarter.action_log?.[0]?.card).toBeNull();

    // 2. Discard a different card (not last_drawn_card) -> card_discarded with public card id
    const starterHand =
      afterDrawStarter.players.find((pl) => pl.user_id === starter.id)?.hand ?? [];
    const cardToDiscard =
      starterHand.find((c) => c !== afterDrawStarter.last_drawn_card) ?? starterHand[0]!;
    await action(starter, "discard", roomA, { card: cardToDiscard });

    const afterDiscard = await state(other, roomA);
    expect(afterDiscard.action_log).toHaveLength(2);
    expect(afterDiscard.action_log?.[1]).toMatchObject({
      type: "card_discarded",
      player_id: starter.id,
      player_name: starter.name,
      card: cardToDiscard,
    });
    expect((afterDiscard.action_log?.[1]?.id ?? 0) > (afterDiscard.action_log?.[0]?.id ?? 0)).toBe(
      true,
    );

    // 3. Opponent picks up top discard -> card_drawn_from_discard with exact public card id
    await action(other, "pickup", roomA);
    const afterPickup = await state(starter, roomA);
    expect(afterPickup.action_log).toHaveLength(3);
    expect(afterPickup.action_log?.[2]).toMatchObject({
      type: "card_drawn_from_discard",
      player_id: other.id,
      player_name: other.name,
      card: cardToDiscard,
    });

    // Unique monotonic event IDs (prevents duplicate notifications)
    const ids = (afterPickup.action_log ?? []).map((e) => e.id);
    expect(new Set(ids).size).toBe(3);

    // Lobby B must remain completely isolated with zero events from Lobby A
    const stateB = await state(p3, roomB);
    expect(stateB.action_log ?? []).toHaveLength(0);
  });

  it("starts the next round with the next active player in table seat order instead of the round winner", async () => {
    // 3 players seated at 0 (p1), 1 (p2), 2 (p3)
    const id = await fullRoom(3, 10, 2, 9);
    const p1 = players[0]!;
    const p2 = players[1]!;
    const p3 = players[2]!;

    // Round 1: p1 (seat 0) wins -> next round MUST start with p2 (seat 1), NOT p1!
    await sql.query(
      "UPDATE public.game_states SET turn_id = $1::uuid, phase = 'discard' WHERE lobby_id = $2::uuid",
      [p1.id, id],
    );
    await sql.query(
      "UPDATE public.lobby_members SET hand = ARRAY[0,1,2,16,17,18,32,33,34,50] WHERE lobby_id = $1::uuid AND user_id = $2::uuid",
      [id, p1.id],
    );
    await action(p1, "win", id, { card: 50 });
    await action(p1, "next_round", id);
    const round2 = await state(p1, id);
    expect(round2.round_number).toBe(2);
    expect(round2.turn_id).toBe(p2.id);

    // Round 2: p3 (seat 2) wins -> wraps around table order to p1 (seat 0), NOT p3!
    await sql.query(
      "UPDATE public.game_states SET turn_id = $1::uuid, phase = 'discard' WHERE lobby_id = $2::uuid",
      [p3.id, id],
    );
    await sql.query(
      "UPDATE public.lobby_members SET hand = ARRAY[0,1,2,16,17,18,32,33,34,50] WHERE lobby_id = $1::uuid AND user_id = $2::uuid",
      [id, p3.id],
    );
    await action(p3, "win", id, { card: 50 });
    await action(p3, "next_round", id);
    const round3 = await state(p1, id);
    expect(round3.round_number).toBe(3);
    expect(round3.turn_id).toBe(p1.id);
  });
});
