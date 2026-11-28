import { describe, it, expect } from "vitest";
import { cardInfo, orderCards } from "@/lib/pife/types";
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
