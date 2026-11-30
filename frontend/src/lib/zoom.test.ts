import { describe, expect, it } from "vitest";
import { clampZoom, stepZoom, zoomKey } from "./zoom";

const key = (key: string, extra: Partial<KeyboardEvent> = {}) => ({ key, code: "", ctrlKey: true, metaKey: false, altKey: false, ...extra });

describe("zoom", () => {
  it("steps through the levels and stops at the ends", () => {
    expect(stepZoom(1, 1)).toBe(1.1);
    expect(stepZoom(1, -1)).toBe(0.9);
    expect(stepZoom(1.17, 1)).toBe(1.25);
    expect(stepZoom(1.17, -1)).toBe(1.1);
    expect(stepZoom(2, 1)).toBe(2);
    expect(stepZoom(0.5, -1)).toBe(0.5);
  });

  it("keeps values in range", () => {
    expect(clampZoom(9)).toBe(2);
    expect(clampZoom(0.1)).toBe(0.5);
    expect(clampZoom(Number.NaN)).toBe(1);
  });

  it("reads Ctrl/⌘ with plus, minus and 0, including the keypad", () => {
    expect(zoomKey(key("="))).toBe("in");
    expect(zoomKey(key("+"))).toBe("in");
    expect(zoomKey(key("-"))).toBe("out");
    expect(zoomKey(key("0"))).toBe("reset");
    expect(zoomKey(key("", { code: "NumpadAdd" }))).toBe("in");
    expect(zoomKey(key("=", { ctrlKey: false, metaKey: true }))).toBe("in");
    expect(zoomKey(key("=", { ctrlKey: false }))).toBeNull();
    // Ctrl+Alt+0 is "paragraph" in the editor.
    expect(zoomKey(key("0", { altKey: true }))).toBeNull();
    expect(zoomKey(key("k"))).toBeNull();
  });
});
