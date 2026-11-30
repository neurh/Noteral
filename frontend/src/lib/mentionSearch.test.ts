import { describe, expect, it } from "vitest";
import { mentionDates, rankMentionPages, titleScore } from "./mentionSearch";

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
