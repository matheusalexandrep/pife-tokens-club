import type { PokerHistoryEntry, PokerRoom, PokerStatsSummary } from "./types";

const STORAGE_KEY_PREFIX = "poker_club_local_history_v1:";
const MAX_LOCAL_HANDS = 40;

function storageKey(playerId: string): string {
  return `${STORAGE_KEY_PREFIX}${playerId}`;
}

function readEntries(playerId: string): PokerHistoryEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(storageKey(playerId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as PokerHistoryEntry[]) : [];
  } catch {
    return [];
  }
}

function writeEntries(playerId: string, entries: PokerHistoryEntry[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      storageKey(playerId),
      JSON.stringify(entries.slice(0, MAX_LOCAL_HANDS)),
    );
  } catch {
    // Ignore storage write errors in restricted browsing modes
  }
}

export function recordLocalPokerHand(playerId: string, room: PokerRoom): void {
  if (room.phase !== "showdown" || !room.showdown_result || room.hand_number <= 0) return;
  const own = room.players.find((p) => p.user_id === playerId);
  if (!own || own.spectating || own.waiting_next_hand) return;
  if (own.hand.length === 0 && own.hand_bet === 0) return;

  const entryId = `${room.lobby.id}:${room.hand_number}`;
  const current = readEntries(playerId);
  if (current.some((e) => e.id === entryId)) return;

  const myWins = room.showdown_result.winners.filter((w) => w.user_id === playerId);
  const amountWon = myWins.reduce((sum, w) => sum + w.amount, 0);
  const myShowdownHand = room.showdown_result.hands.find((h) => h.user_id === playerId);

  const entry: PokerHistoryEntry = {
    id: entryId,
    lobby_id: room.lobby.id,
    lobby_name: room.lobby.name,
    hand_number: room.hand_number,
    won: amountWon > 0,
    amount_won: amountWon,
    net_chips: amountWon - own.hand_bet,
    pot_total: room.pot,
    hand_category: myShowdownHand?.category ?? null,
    hand_name:
      myShowdownHand?.hand_name ??
      (room.showdown_result.reason === "fold" && amountWon > 0
        ? "Desistência dos oponentes"
        : "Fold"),
    hole_cards: own.hand,
    community_cards: room.community,
    created_at: room.hand_ended_at ?? new Date().toISOString(),
  };

  writeEntries(playerId, [entry, ...current]);
}

export function readLocalPokerStats(playerId: string): PokerStatsSummary {
  const entries = readEntries(playerId);
  let handsWon = 0;
  let handsLost = 0;
  let biggestPotWon = 0;
  let totalChipsAccumulated = 0;
  const comboCounts = new Map<string, number>();

  for (const e of entries) {
    if (e.won) {
      handsWon += 1;
      if (e.amount_won > biggestPotWon) biggestPotWon = e.amount_won;
      totalChipsAccumulated += e.amount_won;
      if (e.hand_name) {
        comboCounts.set(e.hand_name, (comboCounts.get(e.hand_name) ?? 0) + 1);
      }
    } else {
      handsLost += 1;
    }
  }

  const topCombinations = Array.from(comboCounts.entries())
    .map(([hand_name, wins]) => ({ hand_name, wins }))
    .sort((a, b) => b.wins - a.wins || a.hand_name.localeCompare(b.hand_name))
    .slice(0, 6);

  return {
    total_hands: entries.length,
    hands_won: handsWon,
    hands_lost: handsLost,
    biggest_pot_won: biggestPotWon,
    total_chips_accumulated: totalChipsAccumulated,
    top_combinations: topCombinations,
    recent_hands: entries.slice(0, 30),
  };
}

export function clearLocalPokerStats(playerId: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(storageKey(playerId));
  } catch {
    // Ignore storage removal errors
  }
}
