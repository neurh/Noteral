import { describe, expect, it } from "vitest";
import { formatShortcut, matchesShortcut, parseShortcut, shortcutFromEvent, shortcutId, shortcutProblem, shortcutText } from "./shortcuts";

const key = (init: Partial<KeyboardEvent>) =>
  ({ key: "", code: "", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...init }) as KeyboardEvent;

describe("shortcuts", () => {
  it("parses modifiers in any spelling and order", () => {
    expect(shortcutId(parseShortcut("Mod+Shift+K")!)).toBe("mod+shift+k");
    expect(shortcutId(parseShortcut("shift + cmd + k")!)).toBe("mod+shift+k");
    expect(shortcutId(parseShortcut("Ctrl+Option+Up")!)).toBe("mod+alt+arrowup");
    expect(shortcutId(parseShortcut("F5")!)).toBe("f5");
    expect(parseShortcut("Mod+Hyper+K")).toBeNull();
    expect(parseShortcut("Mod+")).toBeNull();
  });

  it("refuses shortcuts that would clash with typing or the app", () => {
    expect(shortcutProblem("Mod+Shift+K")).toBe("");
    expect(shortcutProblem("Mod+Alt+J")).toBe("");
    expect(shortcutProblem("K")).toMatch(/needs Mod or Alt/);
    expect(shortcutProblem("Shift+K")).toMatch(/needs Mod or Alt/);
    expect(shortcutProblem("Alt+K")).toMatch(/types a character/);
    expect(shortcutProblem("Mod+K")).toMatch(/used by Noteral/);
    expect(shortcutProblem("Ctrl+Z")).toMatch(/used by Noteral/);
    expect(shortcutProblem("Mod+Alt+1")).toMatch(/used by Noteral/);
    expect(shortcutProblem("nonsense+")).toMatch(/not a shortcut/);
  });

  it("matches key presses by physical key, Ctrl or ⌘", () => {
    const shortcut = parseShortcut("Mod+Shift+K")!;
    expect(matchesShortcut(shortcut, key({ key: "K", code: "KeyK", ctrlKey: true, shiftKey: true }))).toBe(true);
    expect(matchesShortcut(shortcut, key({ key: "K", code: "KeyK", metaKey: true, shiftKey: true }))).toBe(true);
    expect(matchesShortcut(shortcut, key({ key: "k", code: "KeyK", ctrlKey: true }))).toBe(false);
    expect(matchesShortcut(shortcut, key({ key: "K", code: "KeyK", ctrlKey: true, shiftKey: true, altKey: true }))).toBe(false);
    const slash = parseShortcut("Mod+Shift+/")!;
    expect(matchesShortcut(slash, key({ key: "?", code: "Slash", ctrlKey: true, shiftKey: true }))).toBe(true);
  });

  it("formats in the app's style", () => {
    expect(formatShortcut(parseShortcut("Mod+Shift+K")!)).toBe("Ctrl/⌘ ⇧ K");
    expect(formatShortcut(parseShortcut("Mod+Alt+Down")!)).toBe("Ctrl/⌘ Alt ↓");
  });

  describe("shortcutFromEvent", () => {
    const event = (key: string, code: string, mods: Partial<KeyboardEvent> = {}) =>
      ({ key, code, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods }) as KeyboardEvent;

    it("ignores presses of only modifiers", () => {
      expect(shortcutFromEvent(event("Control", "ControlLeft", { ctrlKey: true }))).toBeNull();
      expect(shortcutFromEvent(event("Shift", "ShiftLeft", { shiftKey: true }))).toBeNull();
      expect(shortcutFromEvent(event("Meta", "MetaLeft", { metaKey: true }))).toBeNull();
      expect(shortcutFromEvent(event("Dead", "Quote", { altKey: true }))).toBeNull();
    });

    it("reads Shift+digit from the physical key", () => {
      const got = shortcutFromEvent(event("!", "Digit1", { ctrlKey: true, shiftKey: true }));
      expect(got).toEqual({ mod: true, alt: false, shift: true, key: "1" });
      expect(shortcutText(got!)).toBe("Mod+Shift+1");
      expect(shortcutId(parseShortcut(shortcutText(got!))!)).toBe("mod+shift+1");
    });

    it("reads arrows, letters and F keys", () => {
      const arrow = shortcutFromEvent(event("ArrowUp", "ArrowUp", { altKey: true }))!;
      expect(arrow).toEqual({ mod: false, alt: true, shift: false, key: "arrowup" });
      expect(shortcutText(arrow)).toBe("Alt+ArrowUp");
      expect(parseShortcut(shortcutText(arrow))).toEqual(arrow);
      const letter = shortcutFromEvent(event("π", "KeyP", { metaKey: true, altKey: true }))!;
      expect(shortcutText(letter)).toBe("Mod+Alt+P");
      expect(shortcutText(shortcutFromEvent(event("F5", "F5"))!)).toBe("F5");
      expect(shortcutText(shortcutFromEvent(event(" ", "Space", { ctrlKey: true, altKey: true }))!)).toBe("Mod+Alt+Space");
      expect(parseShortcut("Mod+Alt+Space")?.key).toBe(" ");
    });
  });
});
