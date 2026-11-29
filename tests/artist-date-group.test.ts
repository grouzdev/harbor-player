import { describe, expect, it } from "vitest";
import {
  artistDateGroup,
  localCalendarDay,
} from "../src/client/artist-date-group";

describe("artist date headers", () => {
  const today = localCalendarDay(new Date(2026, 10, 20, 0, 1));

  it.each([
    [0, "Сегодня"],
    [1, "Вчера"],
    [2, "2 дня назад"],
    [5, "5 дней назад"],
    [21, "21 день назад"],
    [22, "22 дня назад"],
    [30, "30 дней назад"],
    [31, "Ранее"],
  ])("groups by local calendar days: %i days ago", (age, label) => {
    const indexedAt = new Date(2026, 10, 20 - age, 23, 59).toISOString();
    expect(artistDateGroup(indexedAt, today)).toBe(label);
  });

  it("includes undated albums in the final group", () => {
    expect(artistDateGroup(null, today)).toBe("Ранее");
  });
});
