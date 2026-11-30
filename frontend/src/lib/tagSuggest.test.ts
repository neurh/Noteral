import { describe, expect, it } from "vitest";
import { rankTagSuggestions, tagPagesLabel, tagSuggestions } from "./tagSuggest";
import { canStartTag, isTagQuery, type TagEntry } from "./tags";

const page = (id: string) => ({ page: { id, title: id } as never, count: 1, snippets: [], property: false });
const entry = (name: string, pages: number): TagEntry => ({ name, pages: Array.from({ length: pages }, (_, i) => page(`${name}-${i}`)) });

const tags = tagSuggestions([entry("travel", 5), entry("project/lisbon", 2), entry("project/q4", 3), entry("reading", 1), entry("Travel", 2), entry("writing", 4)]);

describe("tag suggestions", () => {
  it("keeps one entry per tag regardless of case", () => {
    expect(tags.map((tag) => tag.name)).toEqual(["travel", "project/lisbon", "project/q4", "reading", "writing"]);
    expect(tags[0].pages).toBe(5);
  });

  it("lists the most used tags for an empty query", () => {
    expect(rankTagSuggestions(tags, "", 3).map((tag) => tag.name)).toEqual(["travel", "writing", "project/q4"]);
  });

  it("puts the exact tag first, then prefixes, then sub-tag parts, then substrings", () => {
    const all = tagSuggestions([entry("lisp", 1), entry("project/lisbon", 9), entry("lis", 1), entry("realism", 20)]);
    expect(rankTagSuggestions(all, "lis").map((tag) => tag.name)).toEqual(["lis", "lisp", "project/lisbon", "realism"]);
    expect(rankTagSuggestions(all, "LIS")[0].name).toBe("lis");
  });

  it("finds sub-tags by their full path and by their last part", () => {
    expect(rankTagSuggestions(tags, "project/").map((tag) => tag.name)).toEqual(["project/q4", "project/lisbon"]);
    expect(rankTagSuggestions(tags, "q").map((tag) => tag.name)).toEqual(["project/q4"]);
  });

  it("needs two letters before matching inside a word", () => {
    expect(rankTagSuggestions(tags, "r").map((tag) => tag.name)).toEqual(["reading"]);
    expect(rankTagSuggestions(tags, "ri").map((tag) => tag.name)).toEqual(["writing"]);
    expect(rankTagSuggestions(tags, "zzz")).toEqual([]);
  });

  it("labels the page count", () => {
    expect(tagPagesLabel(1)).toBe("1 page");
    expect(tagPagesLabel(4)).toBe("4 pages");
  });
});

describe("where a # starts a tag", () => {
  it("starts at the beginning, after spaces and punctuation", () => {
    expect(canStartTag("")).toBe(true);
    expect(canStartTag("see ")).toBe(true);
    expect(canStartTag("(")).toBe(true);
    expect(canStartTag("￼")).toBe(true);
  });

  it("does not start glued to a word, a URL or another #", () => {
    for (const before of ["C", "a/", "example.com", "&", "#", "x_", "é"]) expect(canStartTag(before)).toBe(false);
  });

  it("accepts only what can still become a tag", () => {
    expect(isTagQuery("")).toBe(true);
    expect(isTagQuery("project/")).toBe(true);
    expect(isTagQuery("2026-q4")).toBe(true);
    expect(isTagQuery("café")).toBe(true);
    expect(isTagQuery("two words")).toBe(false);
    expect(isTagQuery(" ")).toBe(false);
    expect(isTagQuery("-x")).toBe(false);
    expect(isTagQuery("a".repeat(65))).toBe(false);
  });
});
