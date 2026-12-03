import { describe, expect, it } from "vitest";
import { trashRemovalHint } from "./trashRetention";

const now = Date.parse("2026-12-02T12:00:00Z");
const daysAgo = (n: number) => new Date(now - n * 24 * 60 * 60 * 1000).toISOString();

describe("trashRemovalHint", () => {
  it("says nothing when the trash is never emptied automatically", () => {
    expect(trashRemovalHint(daysAgo(3), 0, now)).toBe("");
  });

  it("counts the days left", () => {
    expect(trashRemovalHint(daysAgo(3), 30, now)).toBe("removed in 27 days");
    expect(trashRemovalHint(daysAgo(0), 90, now)).toBe("removed in 90 days");
  });

  it("rounds a part day up", () => {
    expect(trashRemovalHint(daysAgo(2.5), 30, now)).toBe("removed in 28 days");
  });

  it("handles the last day and overdue pages", () => {
    expect(trashRemovalHint(daysAgo(29.5), 30, now)).toBe("removed within a day");
    expect(trashRemovalHint(daysAgo(31), 30, now)).toBe("removed soon");
  });

  it("ignores a missing or unreadable deletion time", () => {
    expect(trashRemovalHint(undefined, 30, now)).toBe("");
    expect(trashRemovalHint("not a date", 30, now)).toBe("");
  });
});
