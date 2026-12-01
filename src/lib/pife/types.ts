export type Lobby = {
  id: string;
  name: string;
  host_id: string | null;
  capacity: number;
  match_tokens?: number;
  loss_penalty?: number;
  entry?: number;
  initial_points?: number;
  win_cards: number;
  private: boolean;
  status: string;
  player_count: number;
  revision: number;
  created_at: string;
  empty_since?: string | null;
};

export const EMPTY_LOBBY_TTL_SECONDS = 0;
export const LEAVE_RETURN_GRACE_SECONDS = 10;
export const TURN_TIMEOUT_SECONDS = 20;
export const TURN_WARNING_SECONDS = 12;
export const TURN_CRITICAL_SECONDS = 10;
export const MIN_LOBBY_CAPACITY = 2;
export const MAX_LOBBY_CAPACITY = 6;
export const LOBBY_CAPACITIES = [2, 3, 4, 5, 6] as const;

export function leaveReturnRemainingSeconds(
  leftAt: string | null | undefined,
  nowMs = Date.now(),
): number | null {
  if (!leftAt) return null;
  const ts = Date.parse(leftAt);
  if (Number.isNaN(ts)) return 0;
  const elapsed = Math.floor((nowMs - ts) / 1000);
  return Math.max(0, LEAVE_RETURN_GRACE_SECONDS - Math.max(0, elapsed));
}

export function lobbyEmptyRemainingSeconds(
  lobby: Pick<Lobby, "player_count" | "host_id" | "created_at" | "empty_since">,
  _nowMs = Date.now(),
): number | null {
  if (lobby.player_count > 0) return null;
  return 0;
}

export function isLobbyVisible(
  lobby: Pick<Lobby, "status" | "player_count" | "host_id" | "created_at" | "empty_since">,
  _nowMs = Date.now(),
): boolean {
  if (lobby.status === "finished") return false;
  return lobby.player_count > 0;
}

export type HandMotionKind = "idle" | "drag_hand" | "drag_table" | "reorder" | "sort";

export type HandMotion = {
  kind: Exclude<HandMotionKind, "idle">;
  from_idx: number;
  to_idx: number;
  seq: number;
  updated_at: string;
};

export type Player = {
  user_id: string;
  player_name?: string;
  seat: number;
  hand: number[];
  points: number;
  eliminated?: boolean;
  waiting_next_match?: boolean;
  waiting_next_round?: boolean;
  left_at?: string | null;
  hand_motion?: HandMotion | null;
  abandoned: boolean;
  card_count: number;
};

export type GameActionEventType =
  "card_drawn_from_deck" | "card_drawn_from_discard" | "card_discarded";

export type GameActionEvent = {
  id: number;
  type: GameActionEventType;
  player_id: string;
  player_name: string;
  card: number | null;
  created_at: string;
};

export type Room = {
  lobby: Lobby;
  invite: string | null;
  deck_count: number;
  top_discard: number | null;
  turn_id: string | null;
  phase: string;
  round_number?: number;
  round_winner_id?: string | null;
  last_discard_by?: string | null;
  first_turn_extra_draw?: boolean;
  last_drawn_card?: number | null;
  initial_draw_done?: boolean;
  initial_starter_id?: string | null;
  initial_draw_round?: number;
  initial_draw_participants?: string[];
  initial_draw_picks?: Record<string, number>;
  initial_draw_prev_picks?: Record<string, number>;
  initial_draw_resolved_at?: string | null;
  winner_id: string | null;
  revealed: number[][];
  action_log?: GameActionEvent[];
  updated_at: string;
  server_now?: string;
  players: Player[];
};

export function lobbyMatchTokens(lobby: Pick<Lobby, "match_tokens" | "initial_points">): number {
  if (typeof lobby.match_tokens === "number" && lobby.match_tokens > 0) return lobby.match_tokens;
  if (typeof lobby.initial_points === "number" && lobby.initial_points > 0)
    return lobby.initial_points;
  return 10;
}

export function lobbyLossPenalty(lobby: Pick<Lobby, "loss_penalty" | "entry">): number {
  if (typeof lobby.loss_penalty === "number" && lobby.loss_penalty > 0) return lobby.loss_penalty;
  if (typeof lobby.entry === "number" && lobby.entry > 0) return lobby.entry;
  return 1;
}

export function validateMatchTokenConfig(matchTokens: number, lossPenalty: number): string | null {
  if (!Number.isInteger(matchTokens) || matchTokens < 1 || matchTokens > 100000) {
    return "Os tokens da partida devem ser um número inteiro entre 1 e 100.000.";
  }
  if (!Number.isInteger(lossPenalty) || lossPenalty < 1 || lossPenalty > 100000) {
    return "O desconto por vitória deve ser um número inteiro entre 1 e 100.000.";
  }
  if (lossPenalty > matchTokens) {
    return "O desconto por vitória não pode ser maior que os tokens da partida.";
  }
  return null;
}

export function playerDisplayName(
  player?: Pick<Player, "user_id" | "player_name"> | null,
  fallbackId?: string | null,
): string {
  const custom = player?.player_name?.trim();
  if (custom) return custom;
  const id = player?.user_id ?? fallbackId ?? "";
  return id ? `Jogador ${id.slice(0, 4).toUpperCase()}` : "Jogador";
}

export function playerInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0];
  if (!first) return "JG";
  const last = parts[parts.length - 1];
  if (parts.length === 1 || !last) return first.slice(0, 2).toUpperCase();
  return `${first[0] ?? ""}${last[0] ?? ""}`.toUpperCase();
}

export const tokenFormat = (n: number) => new Intl.NumberFormat("pt-BR").format(n);

export function cardInfo(id: number) {
  const value = ((id % 52) % 13) + 1;
  const suit = Math.floor((id % 52) / 13);
  return {
    value,
    suit,
    label:
      ({ 1: "A", 11: "J", 12: "Q", 13: "K" } as Record<number, string>)[value] ?? String(value),
    symbol: ["♣", "♦", "♥", "♠"][suit] ?? "♣",
    red: suit === 1 || suit === 2,
  };
}

const RANK_FULL_NAMES: Record<number, string> = {
  1: "Ás",
  11: "Valete",
  12: "Dama",
  13: "Rei",
};

const SUIT_FULL_NAMES = ["Paus", "Ouros", "Copas", "Espadas"] as const;

export function cardFullName(id: number) {
  const info = cardInfo(id);
  const rankName = RANK_FULL_NAMES[info.value] ?? String(info.value);
  const suitName = SUIT_FULL_NAMES[info.suit] ?? "Paus";
  const article: "o" | "a" = info.value === 12 ? "a" : "o";
  const name = `${rankName} de ${suitName}`;
  return {
    ...info,
    rankName,
    suitName,
    article,
    name,
    withArticle: `${article} ${name}`,
  };
}

export function formatGameActionMessage(event: GameActionEvent): string {
  const name = event.player_name?.trim() || "Jogador";
  if (event.type === "card_drawn_from_deck") {
    return `${name} comprou uma carta do monte.`;
  }
  if (event.type === "card_drawn_from_discard") {
    if (typeof event.card === "number" && Number.isFinite(event.card)) {
      return `${name} pegou ${cardFullName(event.card).withArticle} da lixeira.`;
    }
    return `${name} pegou uma carta da lixeira.`;
  }
  if (typeof event.card === "number" && Number.isFinite(event.card)) {
    return `${name} descartou ${cardFullName(event.card).withArticle}.`;
  }
  return `${name} descartou uma carta.`;
}

export function orderCards(cards: number[]) {
  return [...cards].sort((a, b) => {
    const x = cardInfo(a),
      y = cardInfo(b);
    return x.suit - y.suit || x.value - y.value || a - b;
  });
}

export function isValidMeld(cards: number[]): boolean {
  if (cards.length < 3) return false;
  const info = cards.map(cardInfo);
  const ranks = new Set(info.map((c) => c.value));
  const suits = new Set(info.map((c) => c.suit));
  if (ranks.size === 1 && suits.size === cards.length) return true;
  if (suits.size === 1 && ranks.size === cards.length) {
    const low = [...ranks].sort((a, b) => a - b);
    const lowMin = low[0];
    const lowMax = low[low.length - 1];
    if (lowMin !== undefined && lowMax !== undefined && lowMax - lowMin + 1 === cards.length) {
      return true;
    }
    const high = [...ranks].map((r) => (r === 1 ? 14 : r)).sort((a, b) => a - b);
    const highMin = high[0];
    const highMax = high[high.length - 1];
    if (highMin !== undefined && highMax !== undefined && highMax - highMin + 1 === cards.length) {
      return true;
    }
  }
  return false;
}

export function findWinningGroups(cards: number[]): number[][] | null {
  const n = cards.length;
  if (n === 0) return [];
  if (n < 3 || n > 10) return null;
  const limit = 1 << n;
  for (let mask = 1; mask < limit; mask++) {
    if ((mask & 1) === 0) continue;
    const chosen: number[] = [];
    const remaining: number[] = [];
    for (let i = 0; i < n; i++) {
      const card = cards[i];
      if (card === undefined) continue;
      if ((mask & (1 << i)) !== 0) chosen.push(card);
      else remaining.push(card);
    }
    if (isValidMeld(chosen)) {
      const rest = findWinningGroups(remaining);
      if (rest !== null) return [chosen, ...rest];
    }
  }
  return null;
}

export function canWinHand(cards: number[], winCards: number): boolean {
  if (winCards === 9) {
    if (cards.length === 9) return findWinningGroups(cards) !== null;
    if (cards.length === 10) {
      return cards.some((_, i) => findWinningGroups(cards.filter((__, j) => j !== i)) !== null);
    }
    return false;
  }
  if (winCards === 10 && cards.length === 10) {
    return findWinningGroups(cards) !== null;
  }
  return false;
}

export function canWinWithDiscard(
  hand: number[],
  topDiscard: number | null,
  winCards: number,
): boolean {
  if (topDiscard === null || hand.length !== 9) return false;
  if (winCards === 10) {
    return findWinningGroups([...hand, topDiscard]) !== null;
  }
  if (winCards === 9) {
    return hand.some(
      (_, i) => findWinningGroups([...hand.filter((__, j) => j !== i), topDiscard]) !== null,
    );
  }
  return false;
}

export type TableSeatPosition = { left: number; top: number };

const SEAT_LAYOUTS: Record<number, TableSeatPosition[]> = {
  1: [{ left: 50, top: 98 }],
  2: [
    { left: 50, top: 98 },
    { left: 50, top: 2 },
  ],
  3: [
    { left: 50, top: 98 },
    { left: 18, top: 12 },
    { left: 82, top: 12 },
  ],
  4: [
    { left: 50, top: 98 },
    { left: 2, top: 50 },
    { left: 50, top: 2 },
    { left: 98, top: 50 },
  ],
  5: [
    { left: 50, top: 98 },
    { left: 4, top: 64 },
    { left: 20, top: 8 },
    { left: 80, top: 8 },
    { left: 96, top: 64 },
  ],
  6: [
    { left: 50, top: 98 },
    { left: 6, top: 74 },
    { left: 14, top: 14 },
    { left: 50, top: 2 },
    { left: 86, top: 14 },
    { left: 94, top: 74 },
  ],
};

export function getTableSeatPositions(count: number): TableSeatPosition[] {
  const clamped = Math.max(1, Math.min(6, count));
  return SEAT_LAYOUTS[clamped] ?? SEAT_LAYOUTS[2] ?? [{ left: 50, top: 98 }];
}

export type OrderedTableSeat = {
  seat: number;
  player: Player | null;
  position: TableSeatPosition;
};

export function buildOrderedTableSeats(
  players: Player[],
  capacity: number,
  status: string,
  ownUserId?: string | null,
): OrderedTableSeat[] {
  const bySeat = new Map(players.map((p) => [p.seat, p]));
  const own = players.find((p) => p.user_id === ownUserId);

  let rawSeats: Array<{ seat: number; player: Player | null }>;
  if (status === "playing") {
    const seated = players.filter((p) => !p.abandoned).sort((a, b) => a.seat - b.seat);
    const list = seated.length >= 2 ? seated : [...players].sort((a, b) => a.seat - b.seat);
    rawSeats = list.map((p) => ({ seat: p.seat, player: p }));
  } else {
    rawSeats = Array.from({ length: capacity }, (_, seat) => ({
      seat,
      player: bySeat.get(seat) ?? null,
    }));
  }

  if (own) {
    const ownIdx = rawSeats.findIndex((s) => s.player?.user_id === own.user_id);
    if (ownIdx > 0) {
      rawSeats = [...rawSeats.slice(ownIdx), ...rawSeats.slice(0, ownIdx)];
    }
  }

  const positions = getTableSeatPositions(rawSeats.length);
  return rawSeats.map((entry, idx) => ({
    ...entry,
    position: positions[idx] ?? { left: 50, top: 50 },
  }));
}
