import type { Tables } from "@/integrations/supabase/types";
export type Lobby = Tables<"lobbies">;
export type Player = {
  user_id: string;
  seat: number;
  hand: number[];
  points: number;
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
  pot: number;
  winner_id: string | null;
  revealed: number[][];
  updated_at: string;
  players: Player[];
};
export type Ranking = { name: string; wins: number; games: number };
export const playerName = (id: string) => `Jogador ${id.slice(0, 4).toUpperCase()}`;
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
