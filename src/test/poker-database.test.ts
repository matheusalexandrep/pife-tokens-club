import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { getNeonSql } from "@/lib/db/neon.server";
import type { PokerRoom } from "@/lib/poker/types";

const hasDb = Boolean(process.env["DATABASE_URL"] || process.env["NEON_DATABASE_URL"]);

type TestPlayer = { id: string; secret: string; name: string };

const makePlayer = (name: string): TestPlayer => ({
  id: randomUUID(),
  secret: randomUUID(),
  name,
});

describe.skipIf(!hasDb)("Poker Texas Hold'em PostgreSQL backend (Neon)", () => {
  const sql = hasDb ? getNeonSql() : (null as never);
  const createdPokerLobbies: string[] = [];
  const createdPifeLobbies: string[] = [];

  async function act(
    p: TestPlayer,
    action: string,
    room: string | null,
    payload: Record<string, unknown> = {},
  ): Promise<string | null> {
    const rows = (await sql.query(
      "SELECT public.poker_action($1, $2::uuid, $3::uuid, $4::uuid, $5::jsonb) AS id",
      [action, p.id, p.secret, room, JSON.stringify(payload)],
    )) as Array<{ id: string | null }>;
    return rows[0]?.id ?? null;
  }

  async function roomState(p: TestPlayer, roomId: string): Promise<PokerRoom> {
    const rows = (await sql.query(
      "SELECT public.poker_room($1::uuid, $2::uuid, $3::uuid) AS room",
      [roomId, p.id, p.secret],
    )) as Array<{ room: PokerRoom }>;
    return rows[0]!.room;
  }

  async function createStartedTable(
    players: TestPlayer[],
    opts: {
      starting_chips?: number;
      small_blind?: number;
      big_blind?: number;
      private?: boolean;
    } = {},
  ): Promise<string> {
    const id = await act(players[0]!, "create", null, {
      name: `Poker Test ${Date.now().toString().slice(-5)}`,
      capacity: Math.max(2, players.length),
      starting_chips: opts.starting_chips ?? 1000,
      small_blind: opts.small_blind ?? 10,
      big_blind: opts.big_blind ?? 20,
      private: opts.private ?? false,
      player_name: players[0]!.name,
    });
    expect(id).toBeTruthy();
    createdPokerLobbies.push(id!);

    let inviteCode: string | null = null;
    if (opts.private) {
      const hostView = await roomState(players[0]!, id!);
      inviteCode = hostView.invite;
      expect(inviteCode).toBeTruthy();
    }

    for (let i = 1; i < players.length; i++) {
      if (opts.private && inviteCode) {
        await act(players[i]!, "invite", null, {
          code: inviteCode,
          player_name: players[i]!.name,
        });
      } else {
        await act(players[i]!, "join", id!, { player_name: players[i]!.name });
      }
    }

    await act(players[0]!, "start", id!);
    return id!;
  }

  afterEach(async () => {
    for (const id of createdPokerLobbies.splice(0)) {
      await sql.query("DELETE FROM public.poker_lobbies WHERE id = $1::uuid", [id]);
    }
    for (const id of createdPifeLobbies.splice(0)) {
      await sql.query("DELETE FROM public.lobbies WHERE id = $1::uuid", [id]);
    }
  });

  it("deals 2 unique cards per player from 52 cards, enforces secrecy, applies heads-up blinds, and rotates dealer", async () => {
    const p1 = makePlayer("Ana");
    const p2 = makePlayer("Bruno");
    const id = await createStartedTable([p1, p2], {
      starting_chips: 1000,
      small_blind: 10,
      big_blind: 20,
      private: true,
    });

    const v1 = await roomState(p1, id);
    const v2 = await roomState(p2, id);

    // Privacy check: each sees own 2 cards, opponent's hand is strictly hidden before Showdown
    const p1InV1 = v1.players.find((pl) => pl.user_id === p1.id)!;
    const p2InV1 = v1.players.find((pl) => pl.user_id === p2.id)!;
    const p2InV2 = v2.players.find((pl) => pl.user_id === p2.id)!;
    expect(p1InV1.hand).toHaveLength(2);
    expect(p2InV1.hand).toHaveLength(0);
    expect(p2InV1.card_count).toBe(2);
    expect(p2InV2.hand).toHaveLength(2);

    // Zero duplicate cards across players and within 0..51
    const allHole = [...p1InV1.hand, ...p2InV2.hand];
    expect(new Set(allHole).size).toBe(4);
    for (const c of allHole) {
      expect(c).toBeGreaterThanOrEqual(0);
      expect(c).toBeLessThan(52);
    }

    // Heads-up rule: Dealer posts Small Blind (10), non-dealer posts Big Blind (20), Dealer acts first pre-flop
    expect(v1.dealer_seat).toBe(0);
    expect(v1.sb_user_id).toBe(p1.id);
    expect(v1.bb_user_id).toBe(p2.id);
    expect(v1.pot).toBe(30);
    expect(v1.turn_id).toBe(p1.id);
    expect(p1InV1.chips).toBe(990);
    expect(p2InV1.chips).toBe(980);

    // Fold -> p2 wins pot without revealing hole cards!
    await act(p1, "fold", id);
    const afterFold = await roomState(p1, id);
    expect(afterFold.phase).toBe("showdown");
    expect(afterFold.showdown_result?.reason).toBe("fold");
    expect(afterFold.players.find((pl) => pl.user_id === p2.id)?.hand).toEqual([]);
    expect(afterFold.players.find((pl) => pl.user_id === p2.id)?.chips).toBe(1010);

    // Next hand rotates Dealer clockwise from seat 0 -> seat 1 (p2 becomes Dealer/SB, p1 becomes BB)
    await act(p1, "next_hand", id);
    const hand2 = await roomState(p1, id);
    expect(hand2.hand_number).toBe(2);
    expect(hand2.dealer_seat).toBe(1);
    expect(hand2.sb_user_id).toBe(p2.id);
    expect(hand2.bb_user_id).toBe(p1.id);
  });

  it("plays full Pre-flop -> Flop -> Turn -> River -> Showdown with Raise, Call, Check and purges empty lobbies like Pife", async () => {
    const p1 = makePlayer("Carla");
    const p2 = makePlayer("Diego");
    const id = await createStartedTable([p1, p2], {
      starting_chips: 1000,
      small_blind: 10,
      big_blind: 20,
    });

    // Pre-flop: p1 (SB/Dealer) raises to 60, p2 (BB) calls
    await act(p1, "raise", id, { amount: 60 });
    await act(p2, "call", id);

    // Flop revealed (3 community cards), BB (p2) acts first post-flop
    const flop = await roomState(p1, id);
    expect(flop.phase).toBe("flop");
    expect(flop.community).toHaveLength(3);
    expect(flop.pot).toBe(120);
    expect(flop.turn_id).toBe(p2.id);

    // Flop check-check -> Turn (4 community cards)
    await act(p2, "check", id);
    await act(p1, "check", id);
    const turn = await roomState(p1, id);
    expect(turn.phase).toBe("turn");
    expect(turn.community).toHaveLength(4);

    // Turn bet 40, call 40 -> River (5 community cards)
    await act(p2, "bet", id, { amount: 40 });
    await act(p1, "call", id);
    const river = await roomState(p1, id);
    expect(river.phase).toBe("river");
    expect(river.community).toHaveLength(5);
    expect(river.pot).toBe(200);

    // River check-check -> Showdown (cards revealed + chips conserved = 2000!)
    await act(p2, "check", id);
    await act(p1, "check", id);
    const showdown = await roomState(p1, id);
    expect(showdown.phase).toBe("showdown");
    expect(showdown.showdown_result?.reason).toBe("showdown");
    expect(showdown.players.find((pl) => pl.user_id === p2.id)?.hand).toHaveLength(2);
    const totalChips = showdown.players.reduce((acc, pl) => acc + pl.chips, 0);
    expect(totalChips).toBe(2000);

    // When both players leave, lobby is purged cleanly (zero history persisted in DB, just like Pife)
    await act(p1, "leave", id);
    await act(p2, "leave", id);
    const remaining = (await sql.query("SELECT id FROM public.poker_lobbies WHERE id = $1::uuid", [
      id,
    ])) as Array<{ id: string }>;
    expect(remaining).toHaveLength(0);
  });

  it("handles 3-way All-in with Side Pots, auto-runout, and exact pot eligibility", async () => {
    const pA = makePlayer("Alice");
    const pB = makePlayer("Beto");
    const pC = makePlayer("Cris");
    const id = await createStartedTable([pA, pB, pC], {
      starting_chips: 500,
      small_blind: 10,
      big_blind: 20,
    });

    // Rig unequal stacks & deterministic hands right after deal:
    // pA (seat 0, Dealer) = 100 chips total, holds Royal Flush in Spades (A♠ K♠)
    // pB (seat 1, SB)     = 300 chips total (290 + 10 SB), holds Straight (9♣ 8♦)
    // pC (seat 2, BB)     = 500 chips total (480 + 20 BB), holds Pair of 2s (2♣ 2♦)
    // Board: Q♠ J♠ 10♠ 7♥ 3♣ -> pA wins Main Pot (300) with Royal Flush; pB wins Side Pot (400) with Straight; pC refunded 200 uncalled!
    await sql.query(
      "UPDATE public.poker_members SET chips = 100, hand = ARRAY[39, 51] WHERE lobby_id = $1::uuid AND user_id = $2::uuid",
      [id, pA.id],
    );
    await sql.query(
      "UPDATE public.poker_members SET chips = 290, hand = ARRAY[8, 20] WHERE lobby_id = $1::uuid AND user_id = $2::uuid",
      [id, pB.id],
    );
    await sql.query(
      "UPDATE public.poker_members SET chips = 480, hand = ARRAY[1, 14] WHERE lobby_id = $1::uuid AND user_id = $2::uuid",
      [id, pC.id],
    );
    await sql.query(
      "UPDATE public.poker_states SET deck = ARRAY[50, 49, 48, 32, 2, 3, 4, 5] WHERE lobby_id = $1::uuid",
      [id],
    );

    // Pre-flop 3-handed: Dealer (pA) acts first -> All-in 100
    await act(pA, "all_in", id);
    // SB (pB) goes All-in 300 total
    await act(pB, "all_in", id);
    // BB (pC) goes All-in 500 total -> triggers automatic 5-card runout & Showdown!
    await act(pC, "all_in", id);

    const res = await roomState(pA, id);
    expect(res.phase).toBe("showdown");
    expect(res.community).toHaveLength(5);

    const chipsA = res.players.find((pl) => pl.user_id === pA.id)!.chips;
    const chipsB = res.players.find((pl) => pl.user_id === pB.id)!.chips;
    const chipsC = res.players.find((pl) => pl.user_id === pC.id)!.chips;

    // Main pot = 300 -> Alice; Side pot = 400 -> Beto; Uncalled excess = 200 -> refunded to Cris
    expect(chipsA).toBe(300);
    expect(chipsB).toBe(400);
    expect(chipsC).toBe(200);
    expect(chipsA + chipsB + chipsC).toBe(900);
  });

  it("splits tied pot evenly with deterministic odd-chip award left of dealer, and runs alongside Pife simultaneously", async () => {
    const p1 = makePlayer("Eva");
    const p2 = makePlayer("Fabio");
    const pokerId = await createStartedTable([p1, p2], {
      starting_chips: 1000,
      small_blind: 10,
      big_blind: 20,
    });

    // Simultaneously create a Pife lobby with the SAME player account!
    const pifeRows = (await sql.query(
      "SELECT public.pife_action('create', $1::uuid, $2::uuid, NULL, $3::jsonb) AS id",
      [
        p1.id,
        p1.secret,
        JSON.stringify({
          name: "Pife Paralelo",
          capacity: 2,
          match_tokens: 10,
          loss_penalty: 1,
          win_cards: 9,
          private: false,
          player_name: p1.name,
        }),
      ],
    )) as Array<{ id: string }>;
    const pifeId = pifeRows[0]!.id;
    createdPifeLobbies.push(pifeId);

    // Rig exact tie on the board (A-K-Q-J-10 rainbow straight on board) with an ODD pot (201 chips)
    await sql.query(
      "UPDATE public.poker_members SET chips = 900, round_bet = 100, hand_bet = 100, acted = true, hand = ARRAY[1, 15] WHERE lobby_id = $1::uuid AND user_id = $2::uuid",
      [pokerId, p1.id],
    );
    await sql.query(
      "UPDATE public.poker_members SET chips = 899, round_bet = 101, hand_bet = 101, acted = true, hand = ARRAY[2, 16] WHERE lobby_id = $1::uuid AND user_id = $2::uuid",
      [pokerId, p2.id],
    );
    // Make both contribute 100.5? Wait: use a 3rd folded dead chip (1 chip) so both put 100 into a 201 pot!
    await sql.query(
      `INSERT INTO public.poker_members(lobby_id, user_id, player_name, player_secret, seat, chips, hand_bet, folded, acted)
       VALUES ($1::uuid, $2::uuid, 'Dead', $3::uuid, 2, 999, 1, true, true)`,
      [pokerId, randomUUID(), randomUUID()],
    );
    await sql.query(
      "UPDATE public.poker_members SET chips = 900, round_bet = 100, hand_bet = 100 WHERE lobby_id = $1::uuid AND user_id = $2::uuid",
      [pokerId, p2.id],
    );
    await sql.query(
      `UPDATE public.poker_states
       SET phase = 'river', community = ARRAY[0, 12, 24, 36, 9], pot = 201, current_bet = 100, dealer_seat = 0, turn_id = $2::uuid
       WHERE lobby_id = $1::uuid`,
      [pokerId, p1.id],
    );
    await sql.query(
      "UPDATE public.poker_members SET acted = false WHERE lobby_id = $1::uuid AND user_id = $2::uuid",
      [pokerId, p1.id],
    );

    // p1 checks river -> Showdown tie on 201 pot! Dealer is seat 0 (p1), so seat 1 (p2) gets odd chip (101 vs 100)!
    await act(p1, "check", pokerId);
    const fin = await roomState(p1, pokerId);
    expect(fin.phase).toBe("showdown");
    expect(fin.players.find((pl) => pl.user_id === p2.id)?.chips).toBe(1001);
    expect(fin.players.find((pl) => pl.user_id === p1.id)?.chips).toBe(1000);

    // Verify simultaneous Pife lobby was completely unaffected
    const pifeCheck = (await sql.query("SELECT id, name FROM public.lobbies WHERE id = $1::uuid", [
      pifeId,
    ])) as Array<{ id: string; name: string }>;
    expect(pifeCheck).toHaveLength(1);
    expect(pifeCheck[0]?.name).toBe("Pife Paralelo");

    // Reconnection test: simulate p2 disconnecting (left_at set) and returning cleanly
    await sql.query(
      "UPDATE public.poker_members SET left_at = now() WHERE lobby_id = $1::uuid AND user_id = $2::uuid",
      [pokerId, p2.id],
    );
    const reconnected = await roomState(p2, pokerId);
    expect(reconnected.players.find((pl) => pl.user_id === p2.id)?.left_at).toBeNull();
  });
});
