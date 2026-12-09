import { describe, expect, it } from "vitest";
import { DEFAULT_PREFS, folderLabel, parseOsc7, readPrefs, terminalTabTitle } from "./state";

describe("terminal prefs", () => {
  it("falls back to defaults and clamps", () => {
    expect(readPrefs(undefined)).toEqual(DEFAULT_PREFS);
    expect(readPrefs({ fontSize: 400, scrollback: 5, cursorStyle: "beam" })).toMatchObject({ fontSize: 28, scrollback: 1000, cursorStyle: DEFAULT_PREFS.cursorStyle });
    expect(readPrefs({ fontSize: 15, cursorStyle: "block", cursorBlink: false })).toMatchObject({ fontSize: 15, cursorStyle: "block", cursorBlink: false });
  });
});

describe("terminal labels", () => {
  it("shortens the home folder to ~", () => {
    expect(folderLabel("/home/ada", "/home/ada")).toBe("~");
    expect(folderLabel("/home/ada/code/app", "/home/ada")).toBe("~/code/app");
    expect(folderLabel("/home/adam", "/home/ada")).toBe("/home/adam");
    expect(folderLabel("C:\\Users\\ada\\src", "C:\\Users\\ada")).toBe("~\\src");
  });

  it("prefers the shell's own title", () => {
    expect(terminalTabTitle({ title: "vim notes.md", shell: "zsh", cwd: "/home/ada" }, "/home/ada")).toBe("vim notes.md");
    expect(terminalTabTitle({ shell: "zsh", cwd: "/home/ada/src" }, "/home/ada")).toBe("zsh: ~/src");
    expect(terminalTabTitle(undefined, "/home/ada")).toBe("Terminal");
  });

  it("reads OSC 7 folders", () => {
    expect(parseOsc7("file://box/home/ada/My%20Notes")).toBe("/home/ada/My Notes");
    expect(parseOsc7("file:///C:/Users/ada")).toBe("C:\\Users\\ada");
    expect(parseOsc7("nonsense")).toBeNull();
  });
});
