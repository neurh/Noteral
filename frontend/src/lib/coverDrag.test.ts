import { describe, expect, it } from "vitest";
import { dragCoverPosition } from "./covers";

describe("dragCoverPosition", () => {
  const box = { width: 800, height: 200 };
  it("moves only the axis that overflows, 1:1 with the pointer", () => {
    // 1600×800 image covers an 800×200 box at scale 0.5 → 800×400, so only y overflows by 200px.
    const image = { width: 1600, height: 800 };
    expect(dragCoverPosition({ x: 50, y: 50 }, 120, 0, box, image)).toEqual({ x: 50, y: 50 });
    // Dragging down 50px shows more of the top: position falls by 50/200 = 25%.
    expect(dragCoverPosition({ x: 50, y: 50 }, 0, 50, box, image)).toEqual({ x: 50, y: 25 });
  });
  it("clamps to the image edges", () => {
    expect(dragCoverPosition({ x: 50, y: 50 }, 0, -900, box, { width: 1600, height: 800 }).y).toBe(100);
    expect(dragCoverPosition({ x: 50, y: 50 }, 0, 900, box, { width: 1600, height: 800 }).y).toBe(0);
  });
  it("falls back to the box size without the image size", () => {
    expect(dragCoverPosition({ x: 50, y: 50 }, 0, 20, box)).toEqual({ x: 50, y: 40 });
  });
});
