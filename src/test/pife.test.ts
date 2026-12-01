import { describe, it, expect } from "vitest";
import {
  buildOrderedTableSeats,
  canWinHand,
  canWinWithDiscard,
  cardFullName,
  cardInfo,
  EMPTY_LOBBY_TTL_SECONDS,
  formatGameActionMessage,
  getTableSeatPositions,
  isLobbyVisible,
  isValidMeld,
  LOBBY_CAPACITIES,
  lobbyEmptyRemainingSeconds,
  lobbyLossPenalty,
  lobbyMatchTokens,
  MAX_LOBBY_CAPACITY,
  MIN_LOBBY_CAPACITY,
  orderCards,
  playerDisplayName,
  playerInitials,
  validateMatchTokenConfig,
} from "@/lib/pife/types";

describe("Two decks without jokers", () => {
  it("has 104 distinct physical cards with 52 faces repeated twice", () => {
    const ids = Array.from({ length: 104 }, (_, i) => i);
    expect(new Set(ids).size).toBe(104);
    expect(new Set(ids.map((id) => `${cardInfo(id).value}/${cardInfo(id).suit}`)).size).toBe(52);
  });
  it("uses ranks 1 through 13 and four suits, with no jokers", () => {
    for (let id = 0; id < 104; id++) {
      expect(cardInfo(id).value).toBeGreaterThanOrEqual(1);
      expect(cardInfo(id).value).toBeLessThanOrEqual(13);
      expect(cardInfo(id).suit).toBeGreaterThanOrEqual(0);
      expect(cardInfo(id).suit).toBeLessThanOrEqual(3);
    }
  });
  it("keeps physical cards distinct when arranging duplicates", () => {
    expect(orderCards([52, 2, 0, 1])).toEqual([0, 52, 1, 2]);
  });
});

describe("Per-match tokens configuration", () => {
  it("accepts valid match tokens and loss penalty", () => {
    expect(validateMatchTokenConfig(10, 1)).toBeNull();
    expect(validateMatchTokenConfig(20, 5)).toBeNull();
    expect(validateMatchTokenConfig(10, 10)).toBeNull();
  });

  it("rejects penalty greater than match tokens or non-positive values", () => {
    expect(validateMatchTokenConfig(5, 6)).toMatch(/não pode ser maior/);
    expect(validateMatchTokenConfig(0, 1)).toMatch(/tokens da partida/);
    expect(validateMatchTokenConfig(10, 0)).toMatch(/desconto por vitória/);
  });

  it("reads match_tokens and loss_penalty with fallback to legacy columns", () => {
    expect(lobbyMatchTokens({ match_tokens: 15, initial_points: 100 })).toBe(15);
    expect(lobbyMatchTokens({ initial_points: 20 })).toBe(20);
    expect(lobbyLossPenalty({ loss_penalty: 3, entry: 50 })).toBe(3);
    expect(lobbyLossPenalty({ entry: 0 })).toBe(1);
  });
});

describe("Player display name and initials", () => {
  it("uses provided player name and computes initials", () => {
    expect(playerDisplayName({ user_id: "12345678", player_name: "Matheus" })).toBe("Matheus");
    expect(playerInitials("Matheus")).toBe("MA");
    expect(playerInitials("Matheus Silva")).toBe("MS");
  });

  it("falls back to short ID when player name is missing", () => {
    expect(playerDisplayName({ user_id: "abcd1234" })).toBe("Jogador ABCD");
  });
});

describe("Empty lobby 1-minute countdown and visibility", () => {
  const baseNow = Date.parse("2026-11-28T12:00:00.000Z");

  it("hides pre-seeded empty lobbies without a host on the home screen", () => {
    const seeded = {
      status: "waiting",
      player_count: 0,
      host_id: null,
      created_at: "2026-11-28T11:59:50.000Z",
    };
    expect(lobbyEmptyRemainingSeconds(seeded, baseNow)).toBe(0);
    expect(isLobbyVisible(seeded, baseNow)).toBe(false);
  });

  it("dissolves/hides any empty lobby immediately", () => {
    const emptied = {
      status: "waiting",
      player_count: 0,
      host_id: null,
      created_at: "2026-11-28T11:50:00.000Z",
      empty_since: "2026-11-28T11:59:55.000Z",
    };
    expect(EMPTY_LOBBY_TTL_SECONDS).toBe(0);
    expect(lobbyEmptyRemainingSeconds(emptied, baseNow)).toBe(0);
    expect(isLobbyVisible(emptied, baseNow)).toBe(false);
  });

  it("hides an empty lobby once 60 seconds have passed", () => {
    const expired = {
      status: "waiting",
      player_count: 0,
      host_id: null,
      created_at: "2026-11-28T11:50:00.000Z",
      empty_since: "2026-11-28T11:59:00.000Z",
    };
    expect(lobbyEmptyRemainingSeconds(expired, baseNow)).toBe(0);
    expect(isLobbyVisible(expired, baseNow)).toBe(false);
  });

  it("always keeps active non-empty lobbies visible with no countdown", () => {
    const active = {
      status: "waiting",
      player_count: 2,
      host_id: "00000000-0000-0000-0000-000000000001",
      created_at: "2026-11-28T10:00:00.000Z",
    };
    expect(lobbyEmptyRemainingSeconds(active, baseNow)).toBeNull();
    expect(isLobbyVisible(active, baseNow)).toBe(true);
  });
});

describe("Lobby capacity limits", () => {
  it("supports from 2 up to 6 players with 2 decks", () => {
    expect(MIN_LOBBY_CAPACITY).toBe(2);
    expect(MAX_LOBBY_CAPACITY).toBe(6);
    expect(LOBBY_CAPACITIES).toEqual([2, 3, 4, 5, 6]);
    expect(104 - MAX_LOBBY_CAPACITY * 9 - 1).toBe(49);
  });
});

describe("Winning hand detection", () => {
  it("recognizes A-2-3♣, J-Q-K♥, 8-9-10♣ with 9 cards or with an extra 10th card", () => {
    const nineCards = [0, 1, 2, 36, 37, 38, 7, 8, 9];
    expect(canWinHand(nineCards, 9)).toBe(true);
    expect(canWinHand([...nineCards, 20], 9)).toBe(true);
  });

  it("recognizes a 4+5 meld partition for 9-card wins", () => {
    // A-2-3-4♣ (0,1,2,3) + 5-6-7-8-9♥ (30,31,32,33,34)
    expect(canWinHand([0, 1, 2, 3, 30, 31, 32, 33, 34], 9)).toBe(true);
  });

  it("allows stealing the top discard only when it completes the winning melds", () => {
    // Missing 8♣ (7) to complete 8-9-10♣; holds junk card 20
    const handMissing8 = [0, 1, 2, 36, 37, 38, 8, 9, 20];
    expect(canWinWithDiscard(handMissing8, 7, 9)).toBe(true);
    // Irrelevant discard card (21) does NOT complete the hand
    expect(canWinWithDiscard(handMissing8, 21, 9)).toBe(false);
    // Already-winning 9 cards cannot steal an irrelevant discard (topDiscard must be used!)
    const alreadyWinning = [0, 1, 2, 36, 37, 38, 7, 8, 9];
    expect(canWinWithDiscard(alreadyWinning, 21, 9)).toBe(false);
  });

  it("allows Ace both low (A-2-3) and high (Q-K-A), while rejecting wrap-around K-A-2", () => {
    expect(isValidMeld([0, 1, 2])).toBe(true); // A-2-3♣
    expect(isValidMeld([11, 12, 0])).toBe(true); // Q-K-A♣
    expect(isValidMeld([10, 11, 12, 0])).toBe(true); // J-Q-K-A♣
    expect(isValidMeld([12, 0, 1])).toBe(false); // K-A-2♣
    // Full 9-card hand using Q-K-A♥ (37,38,26) + A-2-3♣ (0,1,2) + 8-9-10♣ (7,8,9)
    expect(canWinHand([37, 38, 26, 0, 1, 2, 7, 8, 9], 9)).toBe(true);
  });
});

describe("Adaptive oval table seat layout", () => {
  it("provides distinct perimeter positions for 2 to 6 players with viewer at bottom center", () => {
    for (const count of [2, 3, 4, 5, 6]) {
      const positions = getTableSeatPositions(count);
      expect(positions).toHaveLength(count);
      expect(positions[0]).toEqual({ left: 50, top: 98 });
    }
  });

  it("rotates seats clockwise so the current player is always at bottom center and adapts to active players", () => {
    const players = [
      {
        user_id: "u0",
        player_name: "Ana",
        seat: 0,
        hand: [],
        points: 10,
        abandoned: false,
        card_count: 9,
      },
      {
        user_id: "u1",
        player_name: "Bia",
        seat: 1,
        hand: [],
        points: 10,
        abandoned: false,
        card_count: 9,
      },
      {
        user_id: "u2",
        player_name: "Caio",
        seat: 2,
        hand: [],
        points: 10,
        abandoned: false,
        card_count: 9,
      },
    ];
    // 6-capacity room playing with 3 active players adapts to 3-seat triangle with u1 at bottom center
    const ordered = buildOrderedTableSeats(players, 6, "playing", "u1");
    expect(ordered).toHaveLength(3);
    expect(ordered.map((s) => s.player?.user_id)).toEqual(["u1", "u2", "u0"]);
    expect(ordered[0]?.position).toEqual({ left: 50, top: 98 });
  });
});

describe("Real-time action notification formatting & privacy", () => {
  it("formats Portuguese card names and gender articles accurately across both decks", () => {
    // Suit 0=Paus, 1=Ouros, 2=Copas, 3=Espadas; value 1..13 -> id = suit * 13 + (value - 1)
    expect(cardFullName(2 * 13 + 6).withArticle).toBe("o 7 de Copas");
    expect(cardFullName(3 * 13 + 12).withArticle).toBe("o Rei de Espadas");
    expect(cardFullName(1 * 13 + 0).withArticle).toBe("o Ás de Ouros");
    expect(cardFullName(0 * 13 + 4).withArticle).toBe("o 5 de Paus");
    expect(cardFullName(2 * 13 + 11).withArticle).toBe("a Dama de Copas");
    expect(cardFullName(1 * 13 + 10).withArticle).toBe("o Valete de Ouros");
    // Second deck copy (offset +52) formats identically
    expect(cardFullName(52 + 2 * 13 + 11).withArticle).toBe("a Dama de Copas");
  });

  it("formats action messages and never leaks card identity for closed deck draws", () => {
    expect(
      formatGameActionMessage({
        id: 1,
        type: "card_drawn_from_deck",
        player_id: "u1",
        player_name: "Matheus",
        // Even if a card id were accidentally supplied, deck draw must never reveal it
        card: 2 * 13 + 6,
        created_at: new Date().toISOString(),
      }),
    ).toBe("Matheus comprou uma carta do monte.");

    expect(
      formatGameActionMessage({
        id: 2,
        type: "card_drawn_from_discard",
        player_id: "u2",
        player_name: "João",
        card: 3 * 13 + 12,
        created_at: new Date().toISOString(),
      }),
    ).toBe("João pegou o Rei de Espadas da lixeira.");

    expect(
      formatGameActionMessage({
        id: 3,
        type: "card_discarded",
        player_id: "u3",
        player_name: "Pedro",
        card: 2 * 13 + 11,
        created_at: new Date().toISOString(),
      }),
    ).toBe("Pedro descartou a Dama de Copas.");
  });
});
