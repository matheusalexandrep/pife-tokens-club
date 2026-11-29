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

export const EMPTY_LOBBY_TTL_SECONDS = 60;
export const MIN_LOBBY_CAPACITY = 2;
export const MAX_LOBBY_CAPACITY = 6;
export const LOBBY_CAPACITIES = [2, 3, 4, 5, 6] as const;

export function lobbyEmptyRemainingSeconds(
  lobby: Pick<Lobby, "player_count" | "host_id" | "created_at" | "empty_since">,
  nowMs = Date.now(),
): number | null {
  if (lobby.player_count > 0) return null;
  const rawTimestamp = lobby.empty_since ?? (lobby.host_id ? lobby.created_at : null);
  if (!rawTimestamp) return 0;
  const emptyAt = Date.parse(rawTimestamp);
  if (Number.isNaN(emptyAt)) return 0;
  const elapsedSeconds = Math.floor((nowMs - emptyAt) / 1000);
  return Math.max(0, EMPTY_LOBBY_TTL_SECONDS - Math.max(0, elapsedSeconds));
}

export function isLobbyVisible(
  lobby: Pick<Lobby, "status" | "player_count" | "host_id" | "created_at" | "empty_since">,
  nowMs = Date.now(),
): boolean {
  if (lobby.status === "finished") return false;
  if (lobby.player_count > 0) return true;
  const remaining = lobbyEmptyRemainingSeconds(lobby, nowMs);
  return remaining !== null && remaining > 0;
}

export type Player = {
  user_id: string;
  player_name?: string;
  seat: number;
  hand: number[];
  points: number;
  eliminated?: boolean;
  waiting_next_match?: boolean;
  abandoned: boolean;
  card_count: number;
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
  winner_id: string | null;
  revealed: number[][];
  updated_at: string;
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
