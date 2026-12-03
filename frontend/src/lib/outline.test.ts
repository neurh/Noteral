import { describe, expect, it } from "vitest";
import { currentHeading } from "./outline";

describe("currentHeading", () => {
  const tops = [0, 400, 900, 1500];

  it("is -1 without headings", () => {
    expect(currentHeading([], 300)).toBe(-1);
  });

  it("is the first heading before any is reached", () => {
    expect(currentHeading([200, 600], 0, 96)).toBe(0);
  });

  it("is the last heading at or above the reading line", () => {
    expect(currentHeading(tops, 0)).toBe(0);
    expect(currentHeading(tops, 303)).toBe(0);
    expect(currentHeading(tops, 304)).toBe(1);
    expect(currentHeading(tops, 850)).toBe(2);
    expect(currentHeading(tops, 5000)).toBe(3);
  });

  it("takes the later of two headings at the same offset", () => {
    expect(currentHeading([0, 300, 300, 800], 250)).toBe(2);
  });
});
