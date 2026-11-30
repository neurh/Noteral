import { describe, expect, it } from "vitest";
import type { PageMeta } from "./api";
import { addDays, adjacentDailyNote, dailyNoteInsertBefore, dailyNoteTitle, findDailyNote, findJournalFolder, isDailyNote, parseDailyNoteTitle } from "./dailyNotes";

function page(id: string, title: string, extra: Partial<PageMeta> = {}): PageMeta {
  return { id, parentId: "", title, icon: "", cover: "", position: 0, updatedAt: "", createdAt: "2026-01-01T00:00:00Z", kind: "page", data: "", ...extra };
}

const journal = page("j", "Journal", { kind: "folder", position: 2 });
const pages: PageMeta[] = [
  journal,
  page("other", "Journal", { kind: "folder", parentId: "x" }),
  page("d1", "2026-11-28", { parentId: "j" }),
  page("d2", "2026-11-30", { parentId: "j" }),
  page("d3", "2026-12-02", { parentId: "j" }),
  page("note", "Meeting notes", { parentId: "j" }),
  page("loose", "2026-11-29"),
  page("gone", "2026-11-29", { parentId: "j", deletedAt: "2026-11-30T00:00:00Z" }),
];

describe("daily notes", () => {
  it("titles a local day as YYYY-MM-DD and parses it back", () => {
    expect(dailyNoteTitle(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
    expect(parseDailyNoteTitle(" 2026-01-05 ")?.getDate()).toBe(5);
    expect(parseDailyNoteTitle("2026-02-30")).toBeNull();
    expect(parseDailyNoteTitle("Jan 5")).toBeNull();
  });

  it("moves by calendar days across month and year ends", () => {
    expect(dailyNoteTitle(addDays(new Date(2026, 11, 31), 1))).toBe("2027-01-01");
    expect(dailyNoteTitle(addDays(new Date(2026, 2, 1), -1))).toBe("2026-02-28");
  });

  it("finds the top-level Journal folder only", () => {
    expect(findJournalFolder(pages)?.id).toBe("j");
    expect(findJournalFolder([page("f", "journal", { kind: "folder", position: 5 }), page("g", "JOURNAL ", { kind: "folder", position: 1 })])?.id).toBe("g");
    expect(findJournalFolder([page("p", "Journal")])).toBeUndefined();
    expect(findJournalFolder([page("t", "Journal", { kind: "folder", deletedAt: "x" })])).toBeUndefined();
  });

  it("finds an existing day inside the folder, oldest copy first", () => {
    expect(findDailyNote(pages, "j", "2026-11-30")?.id).toBe("d2");
    expect(findDailyNote(pages, "j", "2026-11-29")).toBeUndefined();
    const twice = [...pages, page("dup", "2026-11-30", { parentId: "j", createdAt: "2025-12-01T00:00:00Z" })];
    expect(findDailyNote(twice, "j", "2026-11-30")?.id).toBe("dup");
  });

  it("knows which pages are daily notes", () => {
    expect(isDailyNote(pages, pages.find((p) => p.id === "d1"))).toBe(true);
    expect(isDailyNote(pages, pages.find((p) => p.id === "loose"))).toBe(false);
    expect(isDailyNote(pages, pages.find((p) => p.id === "note"))).toBe(false);
    expect(isDailyNote(pages, undefined)).toBe(false);
  });

  it("steps to the nearest existing note, skipping empty days", () => {
    expect(adjacentDailyNote(pages, "j", "2026-11-30", -1)?.id).toBe("d1");
    expect(adjacentDailyNote(pages, "j", "2026-11-30", 1)?.id).toBe("d3");
    expect(adjacentDailyNote(pages, "j", "2026-11-28", -1)).toBeUndefined();
    expect(adjacentDailyNote(pages, "j", "2026-12-02", 1)).toBeUndefined();
  });

  it("keeps the Journal newest first when a day is added", () => {
    const sorted = [
      journal,
      page("pin", "Read me", { parentId: "j", position: 0 }),
      page("a", "2026-11-30", { parentId: "j", position: 1 }),
      page("b", "2026-11-28", { parentId: "j", position: 2 }),
    ];
    expect(dailyNoteInsertBefore(sorted, "j", "2026-12-01")).toBe("a");
    expect(dailyNoteInsertBefore(sorted, "j", "2026-11-29")).toBe("b");
    expect(dailyNoteInsertBefore(sorted, "j", "2026-11-01")).toBe("");
  });
});
