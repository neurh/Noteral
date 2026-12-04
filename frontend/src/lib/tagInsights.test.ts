import { describe, expect, it } from "vitest";
import { relatedTags, sortTagPages, sortTagRows, tagAncestors, tagStats, tagTone, TAG_TONES } from "./tagInsights";
import type { TagEntry, TagPageEntry, TagRow } from "./tags";

const page = (id: string, updatedAt: string, count = 1, title = id): TagPageEntry =>
  ({ page: { id, title, updatedAt }, count, property: false, snippets: [] }) as unknown as TagPageEntry;

const tags: TagEntry[] = [
  { name: "project", pages: [page("a", "2026-01-03")] },
  { name: "project/alpha", pages: [page("a", "2026-01-03"), page("b", "2026-01-02")] },
  { name: "reading", pages: [page("a", "2026-01-03"), page("c", "2026-01-01")] },
  { name: "idea", pages: [page("b", "2026-01-02"), page("a", "2026-01-03")] },
  { name: "lonely", pages: [page("z", "2025-01-01")] },
];

describe("tagInsights", () => {
  it("gives a family one stable tone", () => {
    expect(TAG_TONES).toContain(tagTone("project"));
    expect(tagTone("project/alpha")).toBe(tagTone("project"));
    expect(tagTone("Project")).toBe(tagTone("project"));
  });

  it("sums pages, mentions and the last edit", () => {
    expect(tagStats([page("a", "2026-01-01", 3), page("b", "2026-02-01", 0)])).toEqual({ pages: 2, mentions: 4, lastUsed: "2026-02-01" });
    expect(tagStats([])).toEqual({ pages: 0, mentions: 0, lastUsed: "" });
  });

  it("finds tags written on the same pages, leaving out the family", () => {
    expect(relatedTags(tags, "project")).toEqual([
      { name: "idea", shared: 2 },
      { name: "reading", shared: 1 },
    ]);
    expect(relatedTags(tags, "project/alpha").map((tag) => tag.name)).not.toContain("project");
    expect(relatedTags(tags, "lonely")).toEqual([]);
  });

  it("sorts rows by name or by last use", () => {
    const rows = ["b", "a", "c"].map((name) => ({ name, label: name, depth: 0, pageCount: 1, implied: false }) as TagRow);
    expect(sortTagRows(rows, "used", () => "").map((row) => row.name)).toEqual(["b", "a", "c"]);
    expect(sortTagRows(rows, "name", () => "").map((row) => row.name)).toEqual(["a", "b", "c"]);
    const used: Record<string, string> = { a: "1", b: "3", c: "2" };
    expect(sortTagRows(rows, "recent", (name) => used[name]).map((row) => row.name)).toEqual(["b", "c", "a"]);
  });

  it("sorts pages by edit, mentions or title", () => {
    const pages = [page("x", "2026-01-01", 1, "beta"), page("y", "2026-03-01", 5, "Alpha"), page("z", "2026-02-01", 2, "")];
    expect(sortTagPages(pages, "recent").map((entry) => entry.page.id)).toEqual(["y", "z", "x"]);
    expect(sortTagPages(pages, "mentions").map((entry) => entry.page.id)).toEqual(["y", "z", "x"]);
    expect(sortTagPages(pages, "title").map((entry) => entry.page.id)).toEqual(["y", "x", "z"]);
  });

  it("lists a nested tag's ancestors", () => {
    expect(tagAncestors("a/b/c")).toEqual(["a", "a/b"]);
    expect(tagAncestors("a")).toEqual([]);
  });
});
