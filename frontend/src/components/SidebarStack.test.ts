import { describe, expect, it } from "vitest";
import { dropZoneAt } from "./SidebarStack";

describe("dropZoneAt", () => {
  it("splits on the top and bottom thirds and moves in the middle", () => {
    expect(dropZoneAt(110, 100, 300)).toBe("above");
    expect(dropZoneAt(250, 100, 300)).toBe("into");
    expect(dropZoneAt(390, 100, 300)).toBe("below");
  });

  it("copes with a zero-height panel", () => {
    expect(dropZoneAt(100, 100, 0)).toBe("above");
  });
});
