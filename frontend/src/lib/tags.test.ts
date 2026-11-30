import { describe, expect, it } from "vitest";
import { BlockNoteEditor } from "@blocknote/core";
import { tagRanges } from "./tagDecorations";
import { childTags, filterTagRows, tagTree, findTags, normalizeTags, pagesUnderTag, tagsSummary, type TagEntry, type TagPageEntry } from "./tags";

const names = (text: string) => findTags(text).map((match) => match.name);

describe("findTags", () => {
  it("follows the same rules as the store", () => {
    expect(names("#idea at the start")).toEqual(["idea"]);
    expect(names("plans for #travel/lisbon, and #Work.")).toEqual(["travel/lisbon", "Work"]);
    expect(names("(#reading) #2024 #v2 #_draft")).toEqual(["reading", "v2", "_draft"]);
    expect(names("C# and a/#b and &#39; and x#y")).toEqual([]);
    expect(names("trailing #todo- and #area/ end")).toEqual(["todo", "area"]);
    expect(names("unicode #café #日本 #مرحبا")).toEqual(["café", "日本", "مرحبا"]);
    expect(names("# heading-like and #  spaced")).toEqual([]);
    expect(names("see https://example.com/#section here")).toEqual([]);
    expect(names("one-#two")).toEqual(["two"]);
    expect(names(`#${"a".repeat(65)}`)).toEqual([]);
  });

  it("reports UTF-16 offsets, even after astral characters", () => {
    const text = "😀 #tag";
    const [match] = findTags(text);
    expect(text.slice(match.from, match.to)).toBe("#tag");
  });

  it("skips offsets that are not taggable", () => {
    const text = "#code and #plain";
    expect(findTags(text, (index) => index >= 5).map((match) => match.name)).toEqual(["plain"]);
    // A tag stops where untaggable text starts.
    expect(findTags("#abcdef", (index) => index < 4).map((match) => match.name)).toEqual(["abc"]);
  });
});

describe("tagRanges", () => {
  it("finds tags in an editor document, skipping code and links", () => {
    const editor = BlockNoteEditor.create({
      initialContent: [
        { id: "a", type: "paragraph", content: [{ type: "text", text: "Read #books and ", styles: {} }, { type: "text", text: "#notatag", styles: { code: true } }] },
        { id: "b", type: "codeBlock", content: "#include <stdio.h>" },
        { id: "c", type: "paragraph", content: [{ type: "link", href: "https://x.test", content: "#linked" }, { type: "text", text: " then #after", styles: {} }] },
      ],
    });
    const doc = editor.prosemirrorState.doc;
    const ranges = tagRanges(doc);
    expect(ranges.map((range) => range.name)).toEqual(["books", "after"]);
    for (const range of ranges) expect(doc.textBetween(range.from, range.to)).toBe(`#${range.name}`);
  });
});

const page = (id: string, updatedAt: string, count = 1): TagPageEntry =>
  ({ page: { id, title: id, updatedAt } as TagPageEntry["page"], count, snippets: [], property: false }) as TagPageEntry;

const tags: TagEntry[] = [
  { name: "project", pages: [page("p1", "2026-11-02")] },
  { name: "project/alpha", pages: [page("p2", "2026-11-03"), page("p1", "2026-11-02", 2)] },
  { name: "Reading", pages: [page("p3", "2026-11-01")] },
];

describe("tag lists", () => {
  it("filters rows by name, ignoring case and a leading #", () => {
    const rows = tagTree(tags);
    expect(filterTagRows(rows, "#ALPHA").map((row) => row.name)).toEqual(["project", "project/alpha"]);
    expect(filterTagRows(rows, "reading").map((row) => row.name)).toEqual(["Reading"]);
  });

  it("a tag covers its sub-tags", () => {
    const pages = pagesUnderTag(tags, "project");
    expect(pages.map((entry) => entry.page.id)).toEqual(["p2", "p1"]);
    expect(pages[1].count).toBe(3);
    expect(childTags(tags, "project").map((tag) => tag.name)).toEqual(["project/alpha"]);
    expect(pagesUnderTag(tags, "project/alpha").length).toBe(2);
  });

  it("summarises", () => {
    expect(tagsSummary(tags)).toBe("3 tags on 3 pages");
    expect(normalizeTags(null)).toEqual([]);
    expect(normalizeTags([{ name: "a", pages: [{ page: tags[0].pages[0].page, count: 1, snippets: null, property: true }] }] as never)[0].pages[0].snippets).toEqual([]);
    expect(tagsSummary([])).toBe("No tags yet");
  });

  it("builds a tree with implied parents, ordered by pages covered", () => {
    const tree = normalizeTags([
      { name: "work", pages: [page("p4", "2026-11-04")] },
      { name: "area/home", pages: [page("p1", "2026-11-02")] },
      { name: "area/garden", pages: [page("p2", "2026-11-03"), page("p3", "2026-11-01")] },
    ] as never);
    const rows = tagTree(tree);
    expect(rows.map((row) => `${row.depth}:${row.label}:${row.pageCount}${row.implied ? "*" : ""}`)).toEqual(["0:area:3*", "1:garden:2", "1:home:1", "0:work:1"]);
    expect(filterTagRows(rows, "#gard").map((row) => row.name)).toEqual(["area", "area/garden"]);
    expect(filterTagRows(rows, "").length).toBe(4);
    expect(pagesUnderTag(tree, "area").length).toBe(3);
  });
});
