import { describe, it, expect } from "vitest";
import {
  cardInfo,
  lobbyLossPenalty,
  lobbyMatchTokens,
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
