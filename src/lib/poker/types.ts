export type PokerLobby = {
  id: string;
  name: string;
  host_id: string | null;
  capacity: number;
  starting_chips: number;
  small_blind: number;
  big_blind: number;
  private: boolean;
  status: "waiting" | "playing" | "finished";
  player_count: number;
  revision: number;
  empty_since?: string | null;
  created_at: string;
};

export type PokerPhase =
  "waiting" | "dealer_draw" | "preflop" | "flop" | "turn" | "river" | "showdown";

export type PokerActionKind = "sb" | "bb" | "check" | "call" | "bet" | "raise" | "all_in" | "fold";

export type PokerPlayer = {
  user_id: string;
  player_name: string;
  seat: number;
  chips: number;
  hand: number[];
  card_count: number;
  round_bet: number;
  hand_bet: number;
  folded: boolean;
  all_in: boolean;
  acted: boolean;
  spectating: boolean;
  waiting_next_hand: boolean;
  last_action: PokerActionKind | null;
  last_action_amount: number | null;
  left_at: string | null;
  abandoned: boolean;
};

export type PokerSidePot = {
  amount: number;
  eligible: string[];
};

export type PokerShowdownWinner = {
  user_id: string;
  player_name: string;
  amount: number;
  hand_name: string;
  best_cards: number[];
  pot_index: number;
};

export type PokerShowdownHand = {
  user_id: string;
  player_name: string;
  cards: number[];
  hand_name: string;
  category: number;
  score: number;
  best_cards: number[];
};

export type PokerShowdownResult = {
  reason: "showdown" | "fold";
  winners: PokerShowdownWinner[];
  hands: PokerShowdownHand[];
  pots: PokerSidePot[];
};

export type PokerEventEntry = {
  text: string;
  at: string;
};

export type PokerRoom = {
  lobby: PokerLobby;
  invite: string | null;
  hand_number: number;
  phase: PokerPhase;
  community: number[];
  pot: number;
  side_pots: PokerSidePot[];
  current_bet: number;
  min_raise: number;
  dealer_seat: number | null;
  sb_user_id: string | null;
  bb_user_id: string | null;
  turn_id: string | null;
  dealer_draw_done?: boolean;
  dealer_draw_round?: number;
  dealer_draw_participants?: string[];
  dealer_draw_cards?: Record<string, number>;
  dealer_draw_prev_cards?: Record<string, number>;
  dealer_draw_revealed?: boolean;
  dealer_draw_tied_ids?: string[];
  dealer_draw_winner_id?: string | null;
  dealer_draw_stage_at?: string | null;
  last_event: string | null;
  event_log: PokerEventEntry[];
  showdown_result: PokerShowdownResult | null;
  hand_ended_at: string | null;
  updated_at: string;
  server_now: string;
  players: PokerPlayer[];
};

export const POKER_MIN_CAPACITY = 2;
export const POKER_MAX_CAPACITY = 6;
export const POKER_CAPACITIES = [2, 3, 4, 5, 6] as const;
export const POKER_TURN_TIMEOUT_SECONDS = 20;
export const POKER_NEXT_HAND_DELAY_SECONDS = 7;

export const POKER_HAND_NAMES: Record<number, string> = {
  9: "Royal Flush",
  8: "Straight Flush",
  7: "Quadra",
  6: "Full House",
  5: "Flush",
  4: "Sequência",
  3: "Trinca",
  2: "Dois Pares",
  1: "Um Par",
  0: "Carta Alta",
};

export const POKER_PHASE_LABELS: Record<PokerPhase, string> = {
  waiting: "Aguardando",
  dealer_draw: "Sorteio do Dealer",
  preflop: "Pré-flop",
  flop: "Flop",
  turn: "Turn",
  river: "River",
  showdown: "Showdown",
};

/** Poker high-card rank for Dealer Draw: Ace (14) > K (13) > ... > 2 (suits ignored). */
export function pokerDealerDrawRank(cardId: number): number {
  const mod = ((cardId % 13) + 13) % 13;
  return mod === 0 ? 14 : mod + 1;
}

export function validatePokerLobbyConfig(
  startingChips: number,
  smallBlind: number,
  bigBlind: number,
): string | null {
  if (!Number.isInteger(startingChips) || startingChips < 100 || startingChips > 1_000_000) {
    return "As fichas iniciais devem ser um número inteiro entre 100 e 1.000.000.";
  }
  if (!Number.isInteger(smallBlind) || smallBlind < 1 || smallBlind > 100_000) {
    return "O Small Blind deve ser um número inteiro maior ou igual a 1.";
  }
  if (!Number.isInteger(bigBlind) || bigBlind < 2 || bigBlind > 200_000) {
    return "O Big Blind deve ser um número inteiro maior ou igual a 2.";
  }
  if (bigBlind < smallBlind * 2) {
    return "O Big Blind deve ser pelo menos o dobro do Small Blind.";
  }
  if (bigBlind > Math.floor(startingChips / 2)) {
    return "O Big Blind não pode ultrapassar metade das fichas iniciais.";
  }
  return null;
}

export function isPokerLobbyVisible(lobby: Pick<PokerLobby, "status" | "player_count">): boolean {
  if (lobby.status === "finished") return false;
  return lobby.player_count > 0;
}

export function formatPokerActionLabel(
  action: PokerActionKind | null | undefined,
  amount?: number | null,
): string {
  switch (action) {
    case "sb":
      return amount ? `SB ${amount}` : "Small Blind";
    case "bb":
      return amount ? `BB ${amount}` : "Big Blind";
    case "check":
      return "Passou";
    case "call":
      return amount ? `Pagou ${amount}` : "Pagou";
    case "bet":
      return amount ? `Apostou ${amount}` : "Apostou";
    case "raise":
      return amount ? `Aumentou p/ ${amount}` : "Aumentou";
    case "all_in":
      return "All-in!";
    case "fold":
      return "Desistiu";
    default:
      return "";
  }
}

export type OrderedPokerSeat = {
  seat: number;
  player: PokerPlayer | null;
  position: { left: number; top: number };
};

const POKER_SEAT_LAYOUTS: Record<number, Array<{ left: number; top: number }>> = {
  1: [{ left: 50, top: 97 }],
  2: [
    { left: 50, top: 97 },
    { left: 50, top: 3 },
  ],
  3: [
    { left: 50, top: 97 },
    { left: 14, top: 14 },
    { left: 86, top: 14 },
  ],
  4: [
    { left: 50, top: 97 },
    { left: 2, top: 50 },
    { left: 50, top: 3 },
    { left: 98, top: 50 },
  ],
  5: [
    { left: 50, top: 97 },
    { left: 3, top: 62 },
    { left: 18, top: 6 },
    { left: 82, top: 6 },
    { left: 97, top: 62 },
  ],
  6: [
    { left: 50, top: 97 },
    { left: 3, top: 66 },
    { left: 14, top: 10 },
    { left: 50, top: 2 },
    { left: 86, top: 10 },
    { left: 97, top: 66 },
  ],
};

export function buildOrderedPokerSeats(
  players: PokerPlayer[],
  capacity: number,
  ownUserId?: string | null,
): OrderedPokerSeat[] {
  const active = players.filter((p) => !p.abandoned);
  const bySeat = new Map(active.map((p) => [p.seat, p]));
  const own = active.find((p) => p.user_id === ownUserId);

  const count = Math.max(2, Math.min(6, capacity));
  const rawSeats = Array.from({ length: count }, (_, seat) => ({
    seat,
    player: bySeat.get(seat) ?? null,
  }));

  const ownIdx = own ? rawSeats.findIndex((s) => s.seat === own.seat) : -1;
  const rotated = ownIdx > 0 ? [...rawSeats.slice(ownIdx), ...rawSeats.slice(0, ownIdx)] : rawSeats;

  const positions = POKER_SEAT_LAYOUTS[rotated.length] ?? POKER_SEAT_LAYOUTS[2]!;
  return rotated.map((entry, idx) => ({
    seat: entry.seat,
    player: entry.player,
    position: positions[idx] ?? { left: 50, top: 50 },
  }));
}
