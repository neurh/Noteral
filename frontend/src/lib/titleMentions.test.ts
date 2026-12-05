import { describe, expect, it } from "vitest";
import { joinTitleParts, keepTitleMentions, retitleMentions, titleMentionsOf, titleParts, withTitleMentions } from "./titleMentions";

const data = (mentions: unknown, extra: Record<string, unknown> = {}) => JSON.stringify({ ...extra, titleMentions: mentions });

describe("titleMentionsOf", () => {
  it("reads mentions that still stand in the title", () => {
    const raw = data([{ pageId: "p2", start: 9, text: "Project X" }]);
    expect(titleMentionsOf("Notes on Project X", raw)).toEqual([{ pageId: "p2", start: 9, text: "Project X" }]);
  });

  it("finds a mention again after the text before it changed, and drops one whose text is gone", () => {
    const raw = data([
      { pageId: "a", start: 0, text: "Alpha" },
      { pageId: "b", start: 10, text: "Beta" },
    ]);
    expect(titleMentionsOf("Hello Alpha and Beta", raw)).toEqual([
      { pageId: "a", start: 6, text: "Alpha" },
      { pageId: "b", start: 16, text: "Beta" },
    ]);
    expect(titleMentionsOf("Alpha only", raw)).toEqual([{ pageId: "a", start: 0, text: "Alpha" }]);
  });

  it("ignores data without mentions or that is not JSON", () => {
    expect(titleMentionsOf("Title", "")).toEqual([]);
    expect(titleMentionsOf("Title", '{"values":{}}')).toEqual([]);
    expect(titleMentionsOf("Title", "titleMentions, not json")).toEqual([]);
  });
});

describe("titleParts / joinTitleParts", () => {
  it("splits a title around its chips and joins it back", () => {
    const mentions = [{ pageId: "p2", start: 9, text: "Project X" }];
    const parts = titleParts("Notes on Project X today", mentions);
    expect(parts).toEqual([{ text: "Notes on " }, { pageId: "p2", text: "Project X" }, { text: " today" }]);
    expect(joinTitleParts(parts)).toEqual({ text: "Notes on Project X today", mentions });
  });

  it("cleans the title like the title field does and moves the chips to match", () => {
    expect(joinTitleParts([{ text: "  Notes   on " }, { pageId: "p2", text: "Project X" }, { text: "   " }])).toEqual({
      text: "Notes on Project X",
      mentions: [{ pageId: "p2", start: 9, text: "Project X" }],
    });
    expect(joinTitleParts([{ text: "   " }])).toEqual({ text: "Untitled", mentions: [] });
  });

  it("turns a chip cut by the length limit into plain text", () => {
    const out = joinTitleParts([{ text: "abc " }, { pageId: "p", text: "Long name" }], 8);
    expect(out).toEqual({ text: "abc Long", mentions: [] });
  });
});

describe("page data", () => {
  it("writes mentions next to the other keys and removes them again", () => {
    const raw = JSON.stringify({ values: { a: 1 } });
    const withOne = withTitleMentions(raw, [{ pageId: "p", start: 0, text: "P" }]);
    expect(JSON.parse(withOne)).toEqual({ values: { a: 1 }, titleMentions: [{ pageId: "p", start: 0, text: "P" }] });
    // Cleared mentions stay cleared when another writer leaves the key out.
    const cleared = withTitleMentions(withOne, []);
    expect(JSON.parse(cleared)).toEqual({ values: { a: 1 }, titleMentions: [] });
    expect(keepTitleMentions(cleared, JSON.stringify({ values: {} }))).toBe(JSON.stringify({ values: {} }));
    expect(withTitleMentions("", [])).toBe("");
  });

  it("keeps the mentions when a writer rebuilds the data from its own part", () => {
    const previous = data([{ pageId: "p", start: 0, text: "P" }], { values: { a: 1 } });
    const next = JSON.stringify({ values: { a: 2 } });
    expect(JSON.parse(keepTitleMentions(previous, next))).toEqual({ values: { a: 2 }, titleMentions: [{ pageId: "p", start: 0, text: "P" }] });
    expect(keepTitleMentions('{"values":{}}', next)).toBe(next);
  });
});

describe("retitleMentions", () => {
  it("writes the renamed page's new title into the titles that mention it", () => {
    const raw = data([{ pageId: "p2", start: 9, text: "Project X" }]);
    expect(retitleMentions("Notes on Project X today", raw, "p2", "Project Y2")).toEqual({
      text: "Notes on Project Y2 today",
      mentions: [{ pageId: "p2", start: 9, text: "Project Y2" }],
    });
    expect(retitleMentions("Notes on Project X today", raw, "other", "Z")).toBeNull();
    expect(retitleMentions("Notes on Project X today", raw, "p2", "Project X")).toBeNull();
  });
});
