import { describe, expect, it } from "vitest";
import { detectPlatform, terminalKeyAction, type KeyLike } from "./keys";

const key = (k: string, mods: Partial<KeyLike> = {}): KeyLike => ({ key: k, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...mods });

describe("terminalKeyAction on Linux/Windows", () => {
  it("gives the shell its control keys", () => {
    for (const k of ["c", "d", "r", "w", "l", "z", "k", "p", "o", "b"]) {
      expect(terminalKeyAction(key(k, { ctrlKey: true }), "linux", false)).toBe("shell");
    }
    expect(terminalKeyAction(key("a"), "linux", false)).toBe("shell");
    expect(terminalKeyAction(key("Enter"), "linux", false)).toBe("shell");
    expect(terminalKeyAction(key("b", { altKey: true }), "linux", false)).toBe("shell");
  });

  it("copies with Ctrl+C only while text is selected", () => {
    expect(terminalKeyAction(key("c", { ctrlKey: true }), "linux", true)).toBe("copy");
    expect(terminalKeyAction(key("c", { ctrlKey: true }), "linux", false)).toBe("shell");
  });

  it("handles its own Ctrl+Shift keys and leaves the rest to the app", () => {
    expect(terminalKeyAction(key("C", { ctrlKey: true, shiftKey: true }), "linux", false)).toBe("copy");
    expect(terminalKeyAction(key("V", { ctrlKey: true, shiftKey: true }), "linux", false)).toBe("paste");
    expect(terminalKeyAction(key("F", { ctrlKey: true, shiftKey: true }), "linux", false)).toBe("find");
    expect(terminalKeyAction(key("P", { ctrlKey: true, shiftKey: true }), "linux", false)).toBe("app");
    expect(terminalKeyAction(key("O", { ctrlKey: true, shiftKey: true }), "linux", false)).toBe("app");
    expect(terminalKeyAction(key("Insert", { shiftKey: true }), "linux", false)).toBe("paste");
  });

  it("leaves tab switching, the terminal toggle, settings and zoom to the app", () => {
    expect(terminalKeyAction(key("`", { ctrlKey: true, code: "Backquote" }), "linux", false)).toBe("app");
    expect(terminalKeyAction(key("Tab", { ctrlKey: true }), "linux", false)).toBe("app");
    expect(terminalKeyAction(key("PageDown", { ctrlKey: true }), "linux", false)).toBe("app");
    expect(terminalKeyAction(key(",", { ctrlKey: true }), "linux", false)).toBe("app");
    expect(terminalKeyAction(key("=", { ctrlKey: true }), "linux", false)).toBe("app");
    expect(terminalKeyAction(key("0", { ctrlKey: true }), "linux", false)).toBe("app");
  });

  it("pastes with Ctrl+V on Windows only", () => {
    expect(terminalKeyAction(key("v", { ctrlKey: true }), "windows", false)).toBe("paste");
    expect(terminalKeyAction(key("v", { ctrlKey: true }), "linux", false)).toBe("shell");
  });
});

describe("terminalKeyAction on macOS", () => {
  it("gives the shell every Ctrl key and the app every other ⌘ key", () => {
    expect(terminalKeyAction(key("c", { ctrlKey: true }), "mac", false)).toBe("shell");
    expect(terminalKeyAction(key("c", { metaKey: true }), "mac", true)).toBe("copy");
    expect(terminalKeyAction(key("c", { metaKey: true }), "mac", false)).toBe("app");
    expect(terminalKeyAction(key("v", { metaKey: true }), "mac", false)).toBe("paste");
    expect(terminalKeyAction(key("k", { metaKey: true }), "mac", false)).toBe("clear");
    expect(terminalKeyAction(key("p", { metaKey: true }), "mac", false)).toBe("app");
  });
});

describe("detectPlatform", () => {
  it("reads the user agent", () => {
    expect(detectPlatform("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)")).toBe("mac");
    expect(detectPlatform("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("windows");
    expect(detectPlatform("Mozilla/5.0 (X11; Linux x86_64)")).toBe("linux");
  });
});
