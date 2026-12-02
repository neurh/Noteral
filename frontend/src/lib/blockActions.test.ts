import { describe, expect, it } from "vitest";
import { appendBlocksToDoc, containsBlockType, outermostBlocks, titleFromBlocks } from "./blockActions";

const text = (value: string) => ({ type: "text", text: value, styles: {} });

describe("titleFromBlocks", () => {
  it("takes a leading heading as the title and drops it from the body", () => {
    expect(titleFromBlocks([{ type: "heading", content: [text("Trip plan")] }, { type: "paragraph", content: [text("Day one")] }])).toEqual({
      title: "Trip plan",
      usesFirstBlock: true,
    });
  });

  it("borrows a paragraph's text but keeps the paragraph", () => {
    expect(titleFromBlocks([{ type: "paragraph", content: [text("Call the "), { type: "link", href: "https://x.y", content: [text("hotel")] }, text("  today")] }])).toEqual({
      title: "Call the hotel today",
      usesFirstBlock: false,
    });
  });

  it("falls back to Untitled for empty or text-less first blocks", () => {
    expect(titleFromBlocks([])).toEqual({ title: "Untitled", usesFirstBlock: false });
    expect(titleFromBlocks([{ type: "paragraph", content: [] }])).toEqual({ title: "Untitled", usesFirstBlock: false });
    expect(titleFromBlocks([{ type: "image" }, { type: "paragraph", content: [text("caption")] }])).toEqual({ title: "Untitled", usesFirstBlock: false });
  });

  it("clips very long text at a word break and keeps a long heading in the body", () => {
    const long = "word ".repeat(40).trim();
    const result = titleFromBlocks([{ type: "heading", content: [text(long)] }]);
    expect(result.usesFirstBlock).toBe(false);
    expect(result.title.length).toBeLessThanOrEqual(80);
    expect(result.title.endsWith("word…")).toBe(true);
  });
});

describe("containsBlockType", () => {
  it("looks into children", () => {
    const blocks = [{ type: "paragraph", content: [], children: [{ type: "database", children: [] }] }];
    expect(containsBlockType(blocks, ["database"])).toBe(true);
    expect(containsBlockType(blocks, ["image"])).toBe(false);
  });
});

describe("appendBlocksToDoc", () => {
  const para = (id: string, value: string, children: unknown[] = []) => ({ id, type: "paragraph", props: {}, content: [text(value)], children });

  it("replaces a page that is only its empty starting line", () => {
    const empty = JSON.stringify([{ id: "e", type: "paragraph", props: {}, content: [], children: [] }]);
    expect(JSON.parse(appendBlocksToDoc(empty, JSON.stringify([para("a", "Moved")])))).toEqual([para("a", "Moved")]);
    expect(JSON.parse(appendBlocksToDoc("[]", JSON.stringify([para("a", "Moved")])))).toEqual([para("a", "Moved")]);
    const blankText = JSON.stringify([{ type: "paragraph", content: [text("")] }]);
    expect(JSON.parse(appendBlocksToDoc(blankText, JSON.stringify([para("a", "Moved")])))).toHaveLength(1);
  });

  it("appends after existing content, including an empty line that has children", () => {
    const doc = JSON.stringify([para("x", "Already here")]);
    expect(JSON.parse(appendBlocksToDoc(doc, JSON.stringify([para("a", "Moved")]))).map((block: { id: string }) => block.id)).toEqual(["x", "a"]);
    const parent = JSON.stringify([{ id: "p", type: "paragraph", content: [], children: [para("c", "child")] }]);
    expect(JSON.parse(appendBlocksToDoc(parent, JSON.stringify([para("a", "Moved")])))).toHaveLength(2);
  });

  it("keeps nested children of the moved blocks", () => {
    const moved = [para("a", "Parent", [para("b", "Child", [para("c", "Grandchild")])])];
    const result = JSON.parse(appendBlocksToDoc(JSON.stringify([para("x", "Top")]), JSON.stringify(moved)));
    expect(result[1].children[0].children[0].content[0].text).toBe("Grandchild");
  });

  it("throws on JSON that is not a list of blocks", () => {
    expect(() => appendBlocksToDoc("{not json", "[]")).toThrow();
    expect(() => appendBlocksToDoc("[]", "{\"type\":\"paragraph\"}")).toThrow();
  });
});

describe("outermostBlocks", () => {
  it("drops selected blocks that sit inside another selected block, and repeats", () => {
    const child = { id: "c", children: [] };
    const parent = { id: "p", children: [child] };
    const other = { id: "o", children: [] };
    expect(outermostBlocks([parent, child, other, other]).map((block) => block.id)).toEqual(["p", "o"]);
  });
});
