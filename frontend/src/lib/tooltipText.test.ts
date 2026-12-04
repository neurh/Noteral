import { describe, expect, it } from "vitest";
import { parseTooltip } from "./tooltipText";

describe("parseTooltip", () => {
  it("splits a trailing shortcut into key caps", () => {
    expect(parseTooltip("Close tab (Ctrl+W)")).toEqual({ label: "Close tab", details: [], keys: [["Ctrl", "W"]] });
    expect(parseTooltip("Redo (Ctrl+Shift+Z)").keys).toEqual([["Ctrl", "Shift", "Z"]]);
    expect(parseTooltip("Inspector (I)").keys).toEqual([["I"]]);
    expect(parseTooltip("Next month (Page Down)").keys).toEqual([["Page Down"]]);
    expect(parseTooltip("Zoom in (+)").keys).toEqual([["+"]]);
    expect(parseTooltip("Split right (Ctrl+\\)").keys).toEqual([["Ctrl", "\\"]]);
  });

  it("reads alternatives and Mac glyphs", () => {
    expect(parseTooltip("Go back (Alt+← or ⌘[)").keys).toEqual([["Alt", "←"], ["⌘", "["]]);
    expect(parseTooltip("Search notes and commands (Ctrl/⌘ K)")).toMatchObject({ label: "Search notes and commands", keys: [["Ctrl/⌘", "K"]] });
  });

  it("leaves ordinary brackets in the text", () => {
    expect(parseTooltip("Hide filter bar (filters still apply)")).toEqual({ label: "Hide filter bar (filters still apply)", details: [], keys: [] });
    expect(parseTooltip("Comments (3)").label).toBe("Comments (3)");
    expect(parseTooltip("Zoom in (Ctrl+scroll)").keys).toEqual([]);
  });

  it("moves explanations to quieter lines", () => {
    expect(parseTooltip("Make Noteral yours — everything is saved on this device.")).toEqual({
      label: "Make Noteral yours",
      details: ["everything is saved on this device."],
      keys: [],
    });
    expect(parseTooltip("Drag to resize · double-click to reset").details).toEqual(["double-click to reset"]);
    expect(parseTooltip("Status — Done").label).toBe("Status — Done");
    expect(parseTooltip("First line\nSecond line").details).toEqual(["Second line"]);
  });
});
