import { describe, expect, it } from "vitest";
import {
  calculateSidePots,
  computeAvailablePokerActions,
  evaluateBestPokerHand,
  evaluateFiveCardHand,
  resolvePotWinner,
} from "@/lib/poker/engine";
import {
  buildOrderedPokerSeats,
  getPokerSeatPositions,
  POKER_CAPACITIES,
  POKER_MAX_CAPACITY,
  pokerDealerDrawRank,
  validatePokerLobbyConfig,
  type PokerPlayer,
} from "@/lib/poker/types";

// Helper to create card id 0..51: suit 0=♣, 1=♦, 2=♥, 3=♠; rank 1=A, 2..10, 11=J, 12=Q, 13=K
const card = (suit: 0 | 1 | 2 | 3, value: number) => suit * 13 + (value - 1);

describe("Poker hand evaluator (10 rankings & kickers)", () => {
  it("identifies all 10 official Poker hand categories in strict strength order", () => {
    const royalFlush = evaluateFiveCardHand([
      card(3, 1),
      card(3, 13),
      card(3, 12),
      card(3, 11),
      card(3, 10),
    ]);
    const straightFlush = evaluateFiveCardHand([
      card(2, 9),
      card(2, 8),
      card(2, 7),
      card(2, 6),
      card(2, 5),
    ]);
    const fourOfAKind = evaluateFiveCardHand([
      card(0, 13),
      card(1, 13),
      card(2, 13),
      card(3, 13),
      card(0, 2),
    ]);
    const fullHouse = evaluateFiveCardHand([
      card(0, 12),
      card(1, 12),
      card(2, 12),
      card(0, 4),
      card(3, 4),
    ]);
    const flush = evaluateFiveCardHand([
      card(1, 1),
      card(1, 11),
      card(1, 8),
      card(1, 5),
      card(1, 2),
    ]);
    const straight = evaluateFiveCardHand([
      card(0, 10),
      card(1, 9),
      card(2, 8),
      card(3, 7),
      card(0, 6),
    ]);
    const wheelStraight = evaluateFiveCardHand([
      card(0, 1),
      card(1, 2),
      card(2, 3),
      card(3, 4),
      card(0, 5),
    ]);
    const threeOfAKind = evaluateFiveCardHand([
      card(0, 8),
      card(1, 8),
      card(2, 8),
      card(3, 13),
      card(0, 3),
    ]);
    const twoPair = evaluateFiveCardHand([
      card(0, 11),
      card(1, 11),
      card(2, 6),
      card(3, 6),
      card(0, 1),
    ]);
    const onePair = evaluateFiveCardHand([
      card(0, 9),
      card(1, 9),
      card(2, 1),
      card(3, 7),
      card(0, 4),
    ]);
    const highCard = evaluateFiveCardHand([
      card(0, 1),
      card(1, 12),
      card(2, 9),
      card(3, 6),
      card(0, 2),
    ]);

    expect(royalFlush.name).toBe("Royal Flush");
    expect(straightFlush.name).toBe("Straight Flush");
    expect(fourOfAKind.name).toBe("Quadra");
    expect(fullHouse.name).toBe("Full House");
    expect(flush.name).toBe("Flush");
    expect(straight.name).toBe("Sequência");
    expect(wheelStraight.name).toBe("Sequência");
    expect(threeOfAKind.name).toBe("Trinca");
    expect(twoPair.name).toBe("Dois Pares");
    expect(onePair.name).toBe("Um Par");
    expect(highCard.name).toBe("Carta Alta");

    const ordered = [
      royalFlush,
      straightFlush,
      fourOfAKind,
      fullHouse,
      flush,
      straight,
      wheelStraight,
      threeOfAKind,
      twoPair,
      onePair,
      highCard,
    ];
    for (let i = 0; i < ordered.length - 1; i++) {
      expect(ordered[i]!.score).toBeGreaterThan(ordered[i + 1]!.score);
    }
  });

  it("compares same-category hands and all kickers (Pairs, Two Pair, Trips, Straights, Flushes, Full House)", () => {
    // 1. One Pair kickers: Pair of Kings -> 1st kicker A > Q, then 3rd kicker 7 > 6
    const pairK_AKicker = evaluateBestPokerHand([
      card(0, 13),
      card(1, 1),
      card(2, 13),
      card(3, 9),
      card(0, 7),
      card(1, 4),
      card(2, 2),
    ])!;
    const pairK_QKicker = evaluateBestPokerHand([
      card(3, 13),
      card(0, 12),
      card(2, 13),
      card(3, 9),
      card(0, 7),
      card(1, 4),
      card(2, 2),
    ])!;
    expect(pairK_AKicker.name).toBe("Um Par");
    expect(pairK_AKicker.score).toBeGreaterThan(pairK_QKicker.score);

    const pairK_3rdKicker7 = evaluateFiveCardHand([
      card(0, 13),
      card(1, 13),
      card(2, 1),
      card(3, 10),
      card(0, 7),
    ]);
    const pairK_3rdKicker6 = evaluateFiveCardHand([
      card(0, 13),
      card(1, 13),
      card(2, 1),
      card(3, 10),
      card(1, 6),
    ]);
    expect(pairK_3rdKicker7.score).toBeGreaterThan(pairK_3rdKicker6.score);

    // 2. Two Pair: higher pair > lower pair > kicker
    const twoPair_AA_KK_Q = evaluateFiveCardHand([
      card(0, 1),
      card(1, 1),
      card(2, 13),
      card(3, 13),
      card(0, 12),
    ]);
    const twoPair_AA_KK_J = evaluateFiveCardHand([
      card(0, 1),
      card(1, 1),
      card(2, 13),
      card(3, 13),
      card(1, 11),
    ]);
    const twoPair_AA_QQ_A = evaluateFiveCardHand([
      card(0, 1),
      card(1, 1),
      card(2, 12),
      card(3, 12),
      card(0, 13),
    ]);
    expect(twoPair_AA_KK_Q.score).toBeGreaterThan(twoPair_AA_KK_J.score);
    expect(twoPair_AA_KK_J.score).toBeGreaterThan(twoPair_AA_QQ_A.score);

    // 3. Three of a Kind: trips rank then kickers
    const trips8_A_K = evaluateFiveCardHand([
      card(0, 8),
      card(1, 8),
      card(2, 8),
      card(3, 1),
      card(0, 13),
    ]);
    const trips8_A_Q = evaluateFiveCardHand([
      card(0, 8),
      card(1, 8),
      card(2, 8),
      card(3, 1),
      card(1, 12),
    ]);
    expect(trips8_A_K.score).toBeGreaterThan(trips8_A_Q.score);

    // 4. Straights: higher top card wins
    const straight10High = evaluateFiveCardHand([
      card(0, 10),
      card(1, 9),
      card(2, 8),
      card(3, 7),
      card(0, 6),
    ]);
    const straight9High = evaluateFiveCardHand([
      card(0, 9),
      card(1, 8),
      card(2, 7),
      card(3, 6),
      card(1, 5),
    ]);
    expect(straight10High.score).toBeGreaterThan(straight9High.score);

    // 5. Flushes: descending card comparison
    const flushAKJ92 = evaluateFiveCardHand([
      card(2, 1),
      card(2, 13),
      card(2, 11),
      card(2, 9),
      card(2, 2),
    ]);
    const flushAKJ82 = evaluateFiveCardHand([
      card(3, 1),
      card(3, 13),
      card(3, 11),
      card(3, 8),
      card(3, 2),
    ]);
    expect(flushAKJ92.score).toBeGreaterThan(flushAKJ82.score);

    // 6. Full House: trips first, then pair
    const fh_KKK_22 = evaluateFiveCardHand([
      card(0, 13),
      card(1, 13),
      card(2, 13),
      card(0, 2),
      card(1, 2),
    ]);
    const fh_QQQ_AA = evaluateFiveCardHand([
      card(0, 12),
      card(1, 12),
      card(2, 12),
      card(0, 1),
      card(1, 1),
    ]);
    expect(fh_KKK_22.score).toBeGreaterThan(fh_QQQ_AA.score);

    // 7. Exact tie (board plays all 5 cards)
    const board = [card(0, 10), card(1, 11), card(2, 12), card(3, 13), card(0, 1)];
    const p1 = evaluateBestPokerHand([card(0, 2), card(1, 3), ...board])!;
    const p2 = evaluateBestPokerHand([card(2, 4), card(3, 5), ...board])!;
    expect(p1.name).toBe("Sequência");
    expect(p1.score).toBe(p2.score);
  });
});

describe("Poker side pots, single-winner tiebreaker, and betting controls", () => {
  it("builds main pot + side pots and refunds strictly uncalled excess bets", () => {
    // Player A all-in 100, Player B all-in 300, Player C bets 500 (200 uncalled)
    const { pots, refunds } = calculateSidePots([
      { user_id: "A", hand_bet: 100, folded: false, seat: 0 },
      { user_id: "B", hand_bet: 300, folded: false, seat: 1 },
      { user_id: "C", hand_bet: 500, folded: false, seat: 2 },
    ]);

    expect(refunds).toEqual({ C: 200 });
    expect(pots).toEqual([
      { amount: 300, eligible: ["A", "B", "C"] },
      { amount: 400, eligible: ["B", "C"] },
    ]);
  });

  it("awards 100% of pot to strictly ONE winner (breaks exact ties clockwise from Dealer, never splits)", () => {
    const board = [card(0, 10), card(1, 11), card(2, 12), card(3, 13), card(0, 1)];
    // Exact tie on board Straight -> Dealer at seat 0 -> seat 1 (B) is closest clockwise from Dealer and takes 100% of 201!
    const res = resolvePotWinner(
      201,
      [
        { user_id: "A", seat: 0, hand: [card(0, 2), card(1, 3)] },
        { user_id: "B", seat: 1, hand: [card(2, 4), card(3, 5)] },
        { user_id: "C", seat: 2, hand: [card(1, 4), card(0, 5)] },
      ],
      board,
      0,
      6,
    );
    expect(res).not.toBeNull();
    expect(res?.winnerId).toBe("B");
    expect(res?.amount).toBe(201);
  });

  it("validates poker lobby config and available turn actions", () => {
    expect(validatePokerLobbyConfig(1000, 10, 20)).toBeNull();
    expect(validatePokerLobbyConfig(1000, 10, 15)).not.toBeNull();
    expect(validatePokerLobbyConfig(50, 10, 20)).not.toBeNull();

    const checkTurn = computeAvailablePokerActions({
      isMyTurn: true,
      chips: 500,
      roundBet: 20,
      currentBet: 20,
      minRaise: 20,
      bigBlind: 20,
    });
    expect(checkTurn.canCheck).toBe(true);
    expect(checkTurn.canCall).toBe(false);
    expect(checkTurn.canBetOrRaise).toBe(true);
    expect(checkTurn.minTargetBet).toBe(40);

    const callTurn = computeAvailablePokerActions({
      isMyTurn: true,
      chips: 500,
      roundBet: 10,
      currentBet: 40,
      minRaise: 20,
      bigBlind: 20,
    });
    expect(callTurn.canCheck).toBe(false);
    expect(callTurn.canCall).toBe(true);
    expect(callTurn.callAmount).toBe(30);
    expect(callTurn.minTargetBet).toBe(60);
  });

  it("ranks Poker Dealer Draw cards strictly A (14) > K (13) > ... > 2 ignoring suits", () => {
    expect(pokerDealerDrawRank(card(0, 1))).toBe(14); // A♣
    expect(pokerDealerDrawRank(card(2, 1))).toBe(14); // A♥
    expect(pokerDealerDrawRank(card(3, 13))).toBe(13); // K♠
    expect(pokerDealerDrawRank(card(1, 12))).toBe(12); // Q♦
    expect(pokerDealerDrawRank(card(0, 11))).toBe(11); // J♣
    expect(pokerDealerDrawRank(card(3, 10))).toBe(10); // 10♠
    expect(pokerDealerDrawRank(card(1, 2))).toBe(2); // 2♦
    // Ace beats King, King beats Queen, 3 beats 2, suits produce equal ranks
    expect(pokerDealerDrawRank(card(0, 1))).toBeGreaterThan(pokerDealerDrawRank(card(3, 13)));
    expect(pokerDealerDrawRank(card(2, 13))).toBe(pokerDealerDrawRank(card(3, 13)));
  });

  it("supports 2 to 9 players around the perimeter with main player at bottom and center reserved", () => {
    expect(POKER_MAX_CAPACITY).toBe(9);
    expect([...POKER_CAPACITIES]).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);

    for (let count = 2; count <= 9; count++) {
      const players: PokerPlayer[] = Array.from({ length: count }, (_, seat) => ({
        user_id: `u-${seat}`,
        player_name: `Jog ${seat + 1}`,
        seat,
        chips: 1000,
        hand: [],
        card_count: 2,
        round_bet: 0,
        hand_bet: 0,
        folded: false,
        all_in: false,
        acted: false,
        spectating: false,
        waiting_next_hand: false,
        last_action: null,
        last_action_amount: null,
        left_at: null,
        abandoned: false,
      }));

      // Place caller at middle seat to verify clockwise rotation keeps caller at bottom center
      const ownSeat = Math.floor(count / 2);
      const ordered = buildOrderedPokerSeats(players, count, `u-${ownSeat}`, "playing");
      expect(ordered).toHaveLength(count);
      expect(ordered[0]?.player?.user_id).toBe(`u-${ownSeat}`);
      expect(ordered[0]?.position).toMatchObject({ left: 50, top: 91, zone: "bottom" });

      // Verify clockwise seat order preserved
      for (let i = 0; i < count; i++) {
        expect(ordered[i]?.seat).toBe((ownSeat + i) % count);
      }

      // Verify NO seat enters the reserved center board/pot region and NO two seats collide
      const positions = getPokerSeatPositions(count);
      for (let i = 0; i < positions.length; i++) {
        const a = positions[i]!;
        const inCenter = a.left > 22 && a.left < 78 && a.top > 25 && a.top < 75;
        expect(inCenter).toBe(false);
        for (let j = i + 1; j < positions.length; j++) {
          const b = positions[j]!;
          const dist = Math.hypot(a.left - b.left, a.top - b.top);
          expect(dist).toBeGreaterThanOrEqual(20);
        }
      }
    }
  });
});
