import { describe, expect, it } from "vitest";
import { currentHeading, readingHeading } from "./outline";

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

describe("readingHeading", () => {
  const tops = [0, 400, 800];

  it("needs a heading to pass the line by the slack before moving to it", () => {
    // Heading 1 is at the line (scrollTop + 96 = 400) and a little past it.
    expect(readingHeading(tops, 304, 0, 96, 24)).toBe(0);
    expect(readingHeading(tops, 327, 0, 96, 24)).toBe(0);
    expect(readingHeading(tops, 328, 0, 96, 24)).toBe(1);
  });

  it("needs it to fall back past the line by the slack before leaving it", () => {
    expect(readingHeading(tops, 303, 1, 96, 24)).toBe(1);
    expect(readingHeading(tops, 281, 1, 96, 24)).toBe(1);
    expect(readingHeading(tops, 279, 1, 96, 24)).toBe(0);
  });

  it("jumps straight to a heading far from the previous one", () => {
    expect(readingHeading(tops, 900, 0, 96, 24)).toBe(2);
    expect(readingHeading(tops, 0, 2, 96, 24)).toBe(0);
  });

  it("is currentHeading without a previous heading", () => {
    expect(readingHeading(tops, 304, -1, 96, 24)).toBe(1);
    expect(readingHeading([], 0, 0)).toBe(-1);
  });
});
