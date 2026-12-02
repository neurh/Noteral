import { describe, expect, it } from "vitest";
import { aliasMatch, mentionDates, rankMentionPages, titleScore, wikiLinkQuery } from "./mentionSearch";

const pages = [
  { id: "a", title: "Meeting notes", updatedAt: "2026-11-01" },
  { id: "b", title: "Roadmap", updatedAt: "2026-11-20" },
  { id: "c", title: "Notes on reading", updatedAt: "2026-10-01" },
  { id: "d", title: "Archive", kind: "folder" },
  { id: "e", title: "Row one", kind: "row" },
  { id: "self", title: "Notes here" },
];

describe("rankMentionPages", () => {
  it("shows recent pages first when nothing is typed, without folders, rows or the current page", () => {
    expect(rankMentionPages(pages, ["c"], "", "self").map((page) => page.id)).toEqual(["c", "b", "a"]);
  });

  it("ranks prefix matches above word and substring matches", () => {
    expect(rankMentionPages(pages, [], "notes", "self").map((page) => page.id)).toEqual(["c", "a"]);
    expect(rankMentionPages(pages, [], "row", "self").map((page) => page.id)).toEqual(["e"]);
  });

  it("scores in-order letters for short queries", () => {
    expect(titleScore("Meeting notes", "mn")).toBeGreaterThan(0);
    expect(titleScore("Roadmap", "zz")).toBe(0);
  });
});

describe("mentionDates", () => {
  const now = new Date(2026, 10, 29, 14, 5); // Sunday
  it("offers today and tomorrow by default", () => {
    expect(mentionDates("", now).map((item) => item.label)).toEqual(["Today", "Tomorrow"]);
  });
  it("understands weekdays, offsets and ISO dates", () => {
    const friday = mentionDates("fri", now).find((item) => item.label === "Friday");
    expect(friday?.date.getDate()).toBe(4);
    expect(mentionDates("in 3 days", now)[0].date.getDate()).toBe(2);
    expect(mentionDates("2026-12-25", now)[0].date.getMonth()).toBe(11);
    expect(mentionDates("2026-02-31", now)).toEqual([]);
  });
});

describe("wikiLinkQuery", () => {
  it("strips the closing brackets, an alias and a heading ref", () => {
    expect(wikiLinkQuery("Foo]]")).toBe("Foo");
    expect(wikiLinkQuery("Foo|alias]]")).toBe("Foo");
    expect(wikiLinkQuery("Foo#Heading")).toBe("Foo");
    expect(wikiLinkQuery("Road map#Q3|plan]]")).toBe("Road map");
    expect(wikiLinkQuery("  ]]")).toBe("");
    expect(wikiLinkQuery("")).toBe("");
    expect(wikiLinkQuery(" Meeting notes ")).toBe("Meeting notes");
  });
});

describe("aliases", () => {
  const aliased = (names: string[]) =>
    JSON.stringify({
      properties: [{ id: "a", name: "aliases", type: "multiSelect", options: names.map((name, i) => ({ id: `o${i}`, name, color: "gray" })) }],
      values: { a: names.map((_, i) => `o${i}`) },
    });
  const list = [
    { id: "js", title: "JavaScript", data: aliased(["JS", "ECMAScript"]) },
    { id: "ecma", title: "ECMAScript" },
    { id: "py", title: "Python" },
    { id: "folder", title: "JS folder", kind: "folder", data: aliased(["JS"]) },
  ];

  it("finds a page by an alias", () => {
    expect(rankMentionPages(list, [], "ecma", "")[0].id).toBe("ecma");
    expect(rankMentionPages(list, [], "js", "").map((page) => page.id)).toEqual(["js"]);
    expect(aliasMatch(list[0].data, "js")).toEqual({ alias: "JS", score: 99 });
    expect(aliasMatch(list[0].data, "")).toBeNull();
    expect(aliasMatch(undefined, "js")).toBeNull();
  });

  it("ranks an exact title above the same alias", () => {
    const ranked = rankMentionPages(list, [], "ECMAScript", "");
    expect(ranked.map((page) => page.id)).toEqual(["ecma", "js"]);
  });

  it("keeps the current page and folders out", () => {
    expect(rankMentionPages(list, [], "js", "js").map((page) => page.id)).toEqual([]);
  });
});
