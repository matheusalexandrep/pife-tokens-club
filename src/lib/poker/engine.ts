import { POKER_HAND_NAMES, type PokerSidePot } from "./types";

export type EvaluatedPokerHand = {
  score: number;
  category: number;
  name: string;
  bestCards: number[];
};

export function pokerCardRank(cardId: number): number {
  const mod = ((cardId % 52) + 52) % 52;
  const raw = (mod % 13) + 1;
  return raw === 1 ? 14 : raw;
}

export function pokerCardSuit(cardId: number): number {
  const mod = ((cardId % 52) + 52) % 52;
  return Math.floor(mod / 13);
}

function encodeScore(cat: number, t1: number, t2 = 0, t3 = 0, t4 = 0, t5 = 0): number {
  return cat * 1048576 + t1 * 65536 + t2 * 4096 + t3 * 256 + t4 * 16 + t5;
}

export function evaluateFiveCardHand(cards: readonly number[]): EvaluatedPokerHand {
  if (cards.length !== 5) {
    throw new Error("Avaliação de mão exige exatamente 5 cartas.");
  }

  const mapped = cards.map((id) => ({
    id,
    rank: pokerCardRank(id),
    suit: pokerCardSuit(id),
  }));

  mapped.sort((a, b) => b.rank - a.rank || a.id - b.id);
  const ranks = mapped.map((c) => c.rank);
  const isFlush = mapped.every((c) => c.suit === mapped[0]!.suit);

  const uniqueRanksDesc = Array.from(new Set(ranks));
  let straightHigh = 0;
  if (uniqueRanksDesc.length === 5) {
    if (uniqueRanksDesc[0]! - uniqueRanksDesc[4]! === 4) {
      straightHigh = uniqueRanksDesc[0]!;
    } else if (
      uniqueRanksDesc[0] === 14 &&
      uniqueRanksDesc[1] === 5 &&
      uniqueRanksDesc[2] === 4 &&
      uniqueRanksDesc[3] === 3 &&
      uniqueRanksDesc[4] === 2
    ) {
      straightHigh = 5;
    }
  }

  const freq = new Map<number, number>();
  for (const r of ranks) {
    freq.set(r, (freq.get(r) ?? 0) + 1);
  }
  const groups = Array.from(freq.entries()).sort((a, b) => b[1] - a[1] || b[0] - a[0]);

  let category = 0;
  let score = 0;

  if (isFlush && straightHigh === 14) {
    category = 9;
    score = encodeScore(9, 14, 13, 12, 11, 10);
  } else if (isFlush && straightHigh > 0) {
    category = 8;
    score = encodeScore(8, straightHigh);
  } else if (groups[0]?.[1] === 4) {
    category = 7;
    score = encodeScore(7, groups[0][0], groups[1]?.[0] ?? 0);
  } else if (groups[0]?.[1] === 3 && groups[1]?.[1] === 2) {
    category = 6;
    score = encodeScore(6, groups[0][0], groups[1][0]);
  } else if (isFlush) {
    category = 5;
    score = encodeScore(5, ranks[0]!, ranks[1]!, ranks[2]!, ranks[3]!, ranks[4]!);
  } else if (straightHigh > 0) {
    category = 4;
    score = encodeScore(4, straightHigh);
  } else if (groups[0]?.[1] === 3) {
    category = 3;
    score = encodeScore(3, groups[0][0], groups[1]?.[0] ?? 0, groups[2]?.[0] ?? 0);
  } else if (groups[0]?.[1] === 2 && groups[1]?.[1] === 2) {
    category = 2;
    score = encodeScore(2, groups[0][0], groups[1][0], groups[2]?.[0] ?? 0);
  } else if (groups[0]?.[1] === 2) {
    category = 1;
    score = encodeScore(
      1,
      groups[0][0],
      groups[1]?.[0] ?? 0,
      groups[2]?.[0] ?? 0,
      groups[3]?.[0] ?? 0,
    );
  } else {
    category = 0;
    score = encodeScore(0, ranks[0]!, ranks[1]!, ranks[2]!, ranks[3]!, ranks[4]!);
  }

  return {
    score,
    category,
    name: POKER_HAND_NAMES[category] ?? "Carta Alta",
    bestCards: mapped.map((c) => c.id),
  };
}

export function evaluateBestPokerHand(cards: readonly number[]): EvaluatedPokerHand | null {
  const n = cards.length;
  if (n < 5) return null;
  if (n === 5) return evaluateFiveCardHand(cards);

  let best: EvaluatedPokerHand | null = null;
  for (let a = 0; a < n - 4; a++) {
    for (let b = a + 1; b < n - 3; b++) {
      for (let c = b + 1; c < n - 2; c++) {
        for (let d = c + 1; d < n - 1; d++) {
          for (let e = d + 1; e < n; e++) {
            const evaluated = evaluateFiveCardHand([
              cards[a]!,
              cards[b]!,
              cards[c]!,
              cards[d]!,
              cards[e]!,
            ]);
            if (!best || evaluated.score > best.score) {
              best = evaluated;
            }
          }
        }
      }
    }
  }
  return best;
}

export type SidePotContributor = {
  user_id: string;
  hand_bet: number;
  folded: boolean;
  seat: number;
};

export function calculateSidePots(contributors: readonly SidePotContributor[]): {
  pots: PokerSidePot[];
  refunds: Record<string, number>;
} {
  const activeBets = contributors.filter((c) => c.hand_bet > 0);
  const levels = Array.from(new Set(activeBets.map((c) => c.hand_bet))).sort((a, b) => a - b);

  const pots: PokerSidePot[] = [];
  const refunds: Record<string, number> = {};
  let prev = 0;

  for (const level of levels) {
    const slice = level - prev;
    prev = level;
    if (slice <= 0) continue;

    const sliceContributors = activeBets.filter((c) => c.hand_bet >= level);
    const eligible = sliceContributors
      .filter((c) => !c.folded)
      .map((c) => c.user_id)
      .sort();

    if (sliceContributors.length === 1 && eligible.length === 1) {
      const uid = eligible[0]!;
      refunds[uid] = (refunds[uid] ?? 0) + slice;
      continue;
    }

    const amount = slice * sliceContributors.length;
    if (amount <= 0) continue;

    const lastPot = pots[pots.length - 1];
    if (
      lastPot &&
      lastPot.eligible.length === eligible.length &&
      lastPot.eligible.every((id, idx) => id === eligible[idx])
    ) {
      lastPot.amount += amount;
    } else {
      pots.push({ amount, eligible });
    }
  }

  return { pots, refunds };
}

export type ShowdownContender = {
  user_id: string;
  seat: number;
  hand: readonly number[];
};

/**
 * Centralized single-winner Showdown evaluator for a pot:
 * 1) Evaluates all 7 cards (2 hole + 5 community) for each eligible contender.
 * 2) Selects strictly ONE winner with highest full hand+kicker score.
 * 3) On an exact 5-card + kickers tie only, awards 100% of the pot to the contender
 *    closest clockwise from the Dealer button (never splits the pot, never uses suits).
 */
export function resolvePotWinner(
  potAmount: number,
  contenders: readonly ShowdownContender[],
  community: readonly number[],
  dealerSeat: number,
  capacity: number,
): { winnerId: string; amount: number; evaluated: EvaluatedPokerHand } | null {
  if (contenders.length === 0 || potAmount <= 0 || community.length < 5) return null;

  const scored = contenders
    .map((c) => {
      const evaluated = evaluateBestPokerHand([...c.hand, ...community]);
      return evaluated ? { ...c, evaluated } : null;
    })
    .filter((x): x is ShowdownContender & { evaluated: EvaluatedPokerHand } => x !== null);

  if (scored.length === 0) return null;

  scored.sort((a, b) => {
    if (b.evaluated.score !== a.evaluated.score) {
      return b.evaluated.score - a.evaluated.score;
    }
    const distA = (a.seat - dealerSeat - 1 + capacity * 2) % capacity;
    const distB = (b.seat - dealerSeat - 1 + capacity * 2) % capacity;
    return distA - distB;
  });

  const best = scored[0]!;
  return {
    winnerId: best.user_id,
    amount: potAmount,
    evaluated: best.evaluated,
  };
}

export function computeAvailablePokerActions(params: {
  isMyTurn: boolean;
  chips: number;
  roundBet: number;
  currentBet: number;
  minRaise: number;
  bigBlind: number;
}): {
  canFold: boolean;
  canCheck: boolean;
  canCall: boolean;
  callAmount: number;
  canBetOrRaise: boolean;
  isRaise: boolean;
  minTargetBet: number;
  maxTargetBet: number;
  canAllIn: boolean;
} {
  const { isMyTurn, chips, roundBet, currentBet, minRaise, bigBlind } = params;
  if (!isMyTurn || chips <= 0) {
    return {
      canFold: false,
      canCheck: false,
      canCall: false,
      callAmount: 0,
      canBetOrRaise: false,
      isRaise: false,
      minTargetBet: 0,
      maxTargetBet: 0,
      canAllIn: false,
    };
  }

  const toCall = Math.max(0, currentBet - roundBet);
  const maxTargetBet = roundBet + chips;
  const isRaise = currentBet > 0;
  const rawMinTarget = isRaise ? currentBet + Math.max(minRaise, bigBlind) : bigBlind;
  const minTargetBet = Math.min(rawMinTarget, maxTargetBet);
  const canBetOrRaise = maxTargetBet > currentBet && chips > toCall;

  return {
    canFold: true,
    canCheck: toCall === 0,
    canCall: toCall > 0,
    callAmount: Math.min(toCall, chips),
    canBetOrRaise,
    isRaise,
    minTargetBet,
    maxTargetBet,
    canAllIn: chips > 0,
  };
}
