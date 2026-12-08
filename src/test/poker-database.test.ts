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

describe.skipIf(!hasDb)("Poker PostgreSQL backend (Neon)", () => {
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

  async function completeDealerDraw(
    roomId: string,
    host: TestPlayer,
    rigWinner?: { winner: TestPlayer; others: TestPlayer[] },
  ): Promise<PokerRoom> {
    if (rigWinner) {
      // Give winner A♠ (39) and everyone else distinct 2s/3s (1, 14, 27, 40, 2)
      const rigged: Record<string, number> = { [rigWinner.winner.id]: 39 };
      const lowCards = [1, 14, 27, 40, 2];
      rigWinner.others.forEach((op, idx) => {
        rigged[op.id] = lowCards[idx] ?? 3 + idx;
      });
      await sql.query(
        "UPDATE public.poker_states SET dealer_draw_cards = $1::jsonb WHERE lobby_id = $2::uuid",
        [JSON.stringify(rigged), roomId],
      );
    }

    for (let guard = 0; guard < 10; guard++) {
      const curr = await roomState(host, roomId);
      if (curr.phase !== "dealer_draw") return curr;
      if (!curr.dealer_draw_revealed) {
        await act(host, "dealer_draw_reveal", roomId);
      } else if (curr.dealer_draw_winner_id) {
        await act(host, "begin_after_dealer_draw", roomId);
        return await roomState(host, roomId);
      } else {
        await act(host, "dealer_draw_tiebreak", roomId);
      }
    }
    throw new Error("Dealer draw did not resolve within expected rounds");
  }

  async function createStartedTable(
    players: TestPlayer[],
    opts: {
      starting_chips?: number;
      small_blind?: number;
      big_blind?: number;
      private?: boolean;
      skipCompleteDraw?: boolean;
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
    if (!opts.skipCompleteDraw) {
      await completeDealerDraw(id!, players[0]!, {
        winner: players[0]!,
        others: players.slice(1),
      });
    }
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

  it("awards 100% of pot to strictly ONE winner on exact tie (clockwise from Dealer, no split, no duplicate payout) and runs alongside Pife simultaneously", async () => {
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

    // Rig exact tie on the board (A-K-Q-J-10 rainbow straight on board) with pot = 201 chips
    await sql.query(
      "UPDATE public.poker_members SET chips = 900, round_bet = 100, hand_bet = 100, acted = true, hand = ARRAY[1, 15] WHERE lobby_id = $1::uuid AND user_id = $2::uuid",
      [pokerId, p1.id],
    );
    await sql.query(
      `INSERT INTO public.poker_members(lobby_id, user_id, player_name, player_secret, seat, chips, hand_bet, folded, acted)
       VALUES ($1::uuid, $2::uuid, 'Dead', $3::uuid, 2, 999, 1, true, true)`,
      [pokerId, randomUUID(), randomUUID()],
    );
    await sql.query(
      "UPDATE public.poker_members SET chips = 900, round_bet = 100, hand_bet = 100, acted = true, hand = ARRAY[2, 16] WHERE lobby_id = $1::uuid AND user_id = $2::uuid",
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

    // p1 checks river -> Exact tie on 201 pot! Dealer is seat 0 (p1), so seat 1 (p2) is closest clockwise from Dealer and wins 100% (201 chips, NO split!)
    await act(p1, "check", pokerId);
    const fin = await roomState(p1, pokerId);
    expect(fin.phase).toBe("showdown");
    expect(fin.showdown_result?.winners).toHaveLength(1);
    expect(fin.showdown_result?.primary_winner?.user_id).toBe(p2.id);
    expect(fin.showdown_result?.primary_winner?.amount).toBe(201);
    expect(fin.players.find((pl) => pl.user_id === p2.id)?.chips).toBe(1101);
    expect(fin.players.find((pl) => pl.user_id === p1.id)?.chips).toBe(900);

    // Idempotency guard: invoking poker_settle_showdown again must NEVER duplicate payout!
    await sql.query("SELECT public.poker_settle_showdown($1::uuid, 'showdown')", [pokerId]);
    const afterDupCall = await roomState(p1, pokerId);
    expect(afterDupCall.players.find((pl) => pl.user_id === p2.id)?.chips).toBe(1101);
    expect(afterDupCall.players.find((pl) => pl.user_id === p1.id)?.chips).toBe(900);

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

  it("runs initial Dealer Draw (A > K > ... > 2, suits ignored, tie-break only for tied, reshuffle 52 cards, proper blinds, no repeat, isolated lobbies)", async () => {
    // 1. 4-player lobby with forced tie, then Ace wins tie-break!
    const p1 = makePlayer("Matheus");
    const p2 = makePlayer("João");
    const p3 = makePlayer("Pedro");
    const p4 = makePlayer("Lucas");
    const room4 = await createStartedTable([p1, p2, p3, p4], { skipCompleteDraw: true });

    // Before reveal: cards are strictly hidden from all clients (closed cards)
    const closedView = await roomState(p1, room4);
    expect(closedView.phase).toBe("dealer_draw");
    expect(closedView.dealer_draw_revealed).toBe(false);
    expect(closedView.dealer_draw_participants).toHaveLength(4);
    expect(Object.keys(closedView.dealer_draw_cards ?? {})).toHaveLength(0);

    // Verify server dealt 4 distinct cards from 52-card deck (48 left in deck)
    const rawState = (await sql.query(
      "SELECT deck, dealer_draw_cards FROM public.poker_states WHERE lobby_id = $1::uuid",
      [room4],
    )) as Array<{ deck: number[]; dealer_draw_cards: Record<string, number> }>;
    expect(rawState[0]!.deck).toHaveLength(48);
    expect(Object.keys(rawState[0]!.dealer_draw_cards)).toHaveLength(4);
    expect(
      new Set([...rawState[0]!.deck, ...Object.values(rawState[0]!.dealer_draw_cards)]).size,
    ).toBe(52);

    // Force a tie on King between p2 (K♥ = 38) and p3 (K♠ = 51); p1 has Q♦ (24), p4 has 10♣ (9)
    await sql.query(
      "UPDATE public.poker_states SET dealer_draw_cards = $1::jsonb WHERE lobby_id = $2::uuid",
      [
        JSON.stringify({
          [p1.id]: 24,
          [p2.id]: 38,
          [p3.id]: 51,
          [p4.id]: 9,
        }),
        room4,
      ],
    );

    // Simultaneous reveal -> tie detected ONLY between p2 & p3 (suits do NOT break tie!)
    await act(p1, "dealer_draw_reveal", room4);
    const revealedTie = await roomState(p2, room4);
    expect(revealedTie.dealer_draw_revealed).toBe(true);
    expect(revealedTie.dealer_draw_winner_id).toBeNull();
    expect(revealedTie.dealer_draw_tied_ids).toEqual([p2.id, p3.id]);
    expect(revealedTie.dealer_draw_cards?.[p2.id]).toBe(38);
    expect(revealedTie.dealer_draw_cards?.[p3.id]).toBe(51);

    // Tie-break deals new closed cards EXCLUSIVELY to p2 & p3 (round 2)
    await act(p1, "dealer_draw_tiebreak", room4);
    const tieDealt = await roomState(p1, room4);
    expect(tieDealt.dealer_draw_round).toBe(2);
    expect(tieDealt.dealer_draw_revealed).toBe(false);
    expect(tieDealt.dealer_draw_participants).toEqual([p2.id, p3.id]);
    expect(Object.keys(tieDealt.dealer_draw_cards ?? {})).toHaveLength(0);

    // Rig tie-break: p3 gets Ace of Clubs (0 -> rank 14), p2 gets King of Diamonds (25 -> rank 13) -> Ace beats King!
    await sql.query(
      "UPDATE public.poker_states SET dealer_draw_cards = $1::jsonb WHERE lobby_id = $2::uuid",
      [JSON.stringify({ [p2.id]: 25, [p3.id]: 0 }), room4],
    );
    await act(p1, "dealer_draw_reveal", room4);
    const resolved = await roomState(p4, room4);
    expect(resolved.dealer_draw_revealed).toBe(true);
    expect(resolved.dealer_draw_winner_id).toBe(p3.id);
    expect(resolved.dealer_seat).toBe(2); // p3 is seat 2
    expect(resolved.dealer_draw_done).toBe(true);
    expect(resolved.last_event).toContain(`${p3.name} venceu o sorteio`);

    // Begin Hand #1 -> full 52-card reshuffle, Dealer = p3 (seat 2), SB = p4 (seat 3), BB = p1 (seat 0), first to act = p2 (seat 1)!
    await act(p1, "begin_after_dealer_draw", room4);
    const hand1 = await roomState(p1, room4);
    expect(hand1.phase).toBe("preflop");
    expect(hand1.hand_number).toBe(1);
    expect(hand1.dealer_seat).toBe(2); // p3
    expect(hand1.sb_user_id).toBe(p4.id); // seat 3
    expect(hand1.bb_user_id).toBe(p1.id); // seat 0
    expect(hand1.turn_id).toBe(p2.id); // seat 1 (UTG clockwise after BB — NOT necessarily Dealer!)

    // Verify full 52-card integrity after reshuffle (8 dealt hole cards + 44 in deck = 52 unique)
    const hand1Db = (await sql.query(
      "SELECT deck FROM public.poker_states WHERE lobby_id = $1::uuid",
      [room4],
    )) as Array<{ deck: number[] }>;
    const dealtHands = (await sql.query(
      "SELECT hand FROM public.poker_members WHERE lobby_id = $1::uuid",
      [room4],
    )) as Array<{ hand: number[] }>;
    const all52 = [...hand1Db[0]!.deck, ...dealtHands.flatMap((r) => r.hand)];
    expect(all52).toHaveLength(52);
    expect(new Set(all52).size).toBe(52);

    // Finish Hand #1 via folds -> Hand #2 rotates Dealer clockwise (seat 2 -> seat 3) WITHOUT repeating Dealer Draw!
    await act(p2, "fold", room4);
    await act(p3, "fold", room4);
    await act(p4, "fold", room4);
    await act(p1, "next_hand", room4);
    const hand2 = await roomState(p1, room4);
    expect(hand2.phase).toBe("preflop");
    expect(hand2.hand_number).toBe(2);
    expect(hand2.dealer_seat).toBe(3); // clockwise from 2 -> 3
    expect(hand2.dealer_draw_done).toBe(true);

    // 2. Simultaneous independent 6-player lobby runs its own Dealer Draw cleanly
    const sixPlayers = Array.from({ length: 6 }, (_, i) => makePlayer(`Jog${i + 1}`));
    const room6 = await createStartedTable(sixPlayers, { skipCompleteDraw: true });
    const draw6 = await roomState(sixPlayers[0]!, room6);
    expect(draw6.phase).toBe("dealer_draw");
    expect(draw6.dealer_draw_participants).toHaveLength(6);
    const started6 = await completeDealerDraw(room6, sixPlayers[0]!);
    expect(started6.phase).toBe("preflop");
    expect(started6.hand_number).toBe(1);
    expect(started6.dealer_draw_done).toBe(true);
    // Room 4 remained completely unaffected
    const checkRoom4 = await roomState(p1, room4);
    expect(checkRoom4.hand_number).toBe(2);
  });

  it("supports full 9-player Poker tables, rejects a 10th player, and applies Dealer/Blinds/rotation across seats 0..8", async () => {
    const ninePlayers = Array.from({ length: 9 }, (_, i) => makePlayer(`P${i + 1}`));
    const tenthPlayer = makePlayer("Extra10");

    // Creating a lobby with capacity > 9 must be rejected
    await expect(
      act(ninePlayers[0]!, "create", null, {
        name: "Sala Inválida 10",
        capacity: 10,
        starting_chips: 1000,
        small_blind: 10,
        big_blind: 20,
        private: false,
        player_name: ninePlayers[0]!.name,
      }),
    ).rejects.toThrow("2 e 9 jogadores");

    // Create 9-player lobby and seat all 9 players
    const room9 = await createStartedTable(ninePlayers, { skipCompleteDraw: true });

    // Attempting to join as a 10th player must be rejected
    await expect(
      act(tenthPlayer, "join", room9, { player_name: tenthPlayer.name }),
    ).rejects.toThrow("cheia");

    // Initial Dealer Draw includes all 9 confirmed players
    const draw9 = await roomState(ninePlayers[0]!, room9);
    expect(draw9.phase).toBe("dealer_draw");
    expect(draw9.dealer_draw_participants).toHaveLength(9);

    // Complete Dealer Draw with seat 7 (ninePlayers[7]) winning -> Dealer = seat 7, SB = seat 8, BB = seat 0, UTG = seat 1!
    const hand1 = await completeDealerDraw(room9, ninePlayers[0]!, {
      winner: ninePlayers[7]!,
      others: ninePlayers.filter((_, i) => i !== 7),
    });
    expect(hand1.phase).toBe("preflop");
    expect(hand1.hand_number).toBe(1);
    expect(hand1.players).toHaveLength(9);
    expect(hand1.dealer_seat).toBe(7);
    expect(hand1.sb_user_id).toBe(ninePlayers[8]!.id);
    expect(hand1.bb_user_id).toBe(ninePlayers[0]!.id);
    expect(hand1.turn_id).toBe(ninePlayers[1]!.id);

    // Verify 52-card integrity across all 9 players (18 dealt + 34 remaining = 52 unique)
    const deckRow = (await sql.query(
      "SELECT deck FROM public.poker_states WHERE lobby_id = $1::uuid",
      [room9],
    )) as Array<{ deck: number[] }>;
    const handsRows = (await sql.query(
      "SELECT hand FROM public.poker_members WHERE lobby_id = $1::uuid",
      [room9],
    )) as Array<{ hand: number[] }>;
    const all52 = [...deckRow[0]!.deck, ...handsRows.flatMap((r) => r.hand)];
    expect(all52).toHaveLength(52);
    expect(new Set(all52).size).toBe(52);
  });

  it("compares kickers accurately in PostgreSQL Showdown and pays 100% of pot to the sole winner", async () => {
    const p1 = makePlayer("Matheus");
    const p2 = makePlayer("João");
    const roomId = await createStartedTable([p1, p2], {
      starting_chips: 1000,
      small_blind: 10,
      big_blind: 20,
    });

    // Both hold Pair of Kings:
    // Board: K♥ (38), 9♠ (47), 6♣ (5), 4♦ (16), 2♥ (27)
    // p1 holds K♣ (12) + A♦ (13) -> Pair of Kings, Ace kicker
    // p2 holds K♠ (51) + Q♣ (11) -> Pair of Kings, Queen kicker
    await sql.query(
      "UPDATE public.poker_members SET chips = 900, round_bet = 100, hand_bet = 100, acted = false, hand = ARRAY[12, 13] WHERE lobby_id = $1::uuid AND user_id = $2::uuid",
      [roomId, p1.id],
    );
    await sql.query(
      "UPDATE public.poker_members SET chips = 900, round_bet = 100, hand_bet = 100, acted = true, hand = ARRAY[51, 11] WHERE lobby_id = $1::uuid AND user_id = $2::uuid",
      [roomId, p2.id],
    );
    await sql.query(
      `UPDATE public.poker_states
       SET phase = 'river', community = ARRAY[38, 47, 5, 16, 27], pot = 200, current_bet = 100, dealer_seat = 0, turn_id = $2::uuid
       WHERE lobby_id = $1::uuid`,
      [roomId, p1.id],
    );

    await act(p1, "check", roomId);
    const fin = await roomState(p1, roomId);
    expect(fin.phase).toBe("showdown");
    expect(fin.showdown_result?.winners).toHaveLength(1);
    expect(fin.showdown_result?.primary_winner?.user_id).toBe(p1.id);
    expect(fin.showdown_result?.primary_winner?.hand_name).toBe("Um Par");
    expect(fin.showdown_result?.primary_winner?.amount).toBe(200);
    expect(fin.showdown_result?.primary_winner?.best_cards).toHaveLength(5);
    expect(fin.players.find((pl) => pl.user_id === p1.id)?.chips).toBe(1100);
    expect(fin.players.find((pl) => pl.user_id === p2.id)?.chips).toBe(900);
  });

  it("promotes mid-hand joiners into the next Poker hand and lets abandoned seats be reused cleanly", async () => {
    const [p1, p2, p3] = [makePlayer("PK1"), makePlayer("PK2"), makePlayer("PK3")];
    const id = await act(p1, "create", null, {
      name: "Mesa Fila Poker",
      capacity: 4,
      starting_chips: 1000,
      small_blind: 10,
      big_blind: 20,
      private: false,
      player_name: p1.name,
    });
    expect(id).toBeTruthy();
    createdPokerLobbies.push(id!);

    await act(p2, "join", id!, { player_name: p2.name });
    await act(p1, "start", id!);
    const hand1 = await completeDealerDraw(id!, p1);
    expect(hand1.hand_number).toBe(1);

    // 3rd player joins mid-hand -> waits for next hand
    await act(p3, "join", id!, { player_name: p3.name });
    const mid = await roomState(p3, id!);
    const p3Mid = mid.players.find((p) => p.user_id === p3.id);
    expect(p3Mid?.waiting_next_hand).toBe(true);
    expect(p3Mid?.card_count).toBe(0);

    // End Hand 1 via fold and start Hand 2 -> p3 automatically enters Hand 2 with 2 cards
    const actor = hand1.turn_id === p1.id ? p1 : p2;
    await act(actor, "fold", id!);
    await act(p1, "next_hand", id!);

    const hand2 = await roomState(p3, id!);
    expect(hand2.hand_number).toBe(2);
    expect(hand2.players).toHaveLength(3);
    const p3Hand2 = hand2.players.find((p) => p.user_id === p3.id);
    expect(p3Hand2?.waiting_next_hand).toBe(false);
    expect(p3Hand2?.hand).toHaveLength(2);

    // If p3 leaves mid-hand (abandoned) and rejoins while Hand 2 is still running, they rejoin cleanly without PK error
    await act(p3, "leave", id!);
    await act(p3, "join", id!, { player_name: p3.name });
    const rejoined = await roomState(p3, id!);
    const p3Rejoined = rejoined.players.find((p) => p.user_id === p3.id);
    expect(p3Rejoined?.abandoned).toBe(false);
    expect(p3Rejoined?.waiting_next_hand).toBe(true);
  });
});
