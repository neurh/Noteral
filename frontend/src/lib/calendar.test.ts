import { describe, expect, it } from "vitest";
import type { PageMeta, PageTasks } from "./api";
import { addMonths, dailyNotesByDay, dayLabel, dayTitle, firstDayOfWeek, monthGrid, moveSelection, pagesCreatedOn, tasksByDay, weekdayNames } from "./calendar";
import { dailyNoteTitle } from "./dailyNotes";

const key = (date: Date) => dailyNoteTitle(date);

describe("monthGrid", () => {
  it("covers whole weeks from the week of the 1st to the week of the last day", () => {
    const weeks = monthGrid(new Date(2026, 11, 15), 1); // December 2026, Monday first
    expect(weeks.length).toBe(5);
    expect(key(weeks[0][0])).toBe("2026-11-30");
    expect(key(weeks[4][6])).toBe("2027-01-03");
    const sunday = monthGrid(new Date(2026, 11, 15), 0);
    expect(key(sunday[0][0])).toBe("2026-11-29");
    expect(sunday.every((week) => week.length === 7)).toBe(true);
  });

  it("handles a month that starts on the first weekday (Feb 2026 starts on Sunday)", () => {
    const weeks = monthGrid(new Date(2026, 1, 1), 0);
    expect(key(weeks[0][0])).toBe("2026-02-01");
    expect(weeks.length).toBe(4);
  });
});

describe("dates", () => {
  it("clamps month steps to the month's last day", () => {
    expect(key(addMonths(new Date(2026, 0, 31), 1))).toBe("2026-02-28");
    expect(key(addMonths(new Date(2026, 0, 15), -1))).toBe("2025-12-15");
  });

  it("moves the selection with arrow, Home/End and page keys", () => {
    const tue = new Date(2026, 11, 1);
    expect(key(moveSelection(tue, "ArrowLeft")!)).toBe("2026-11-30");
    expect(key(moveSelection(tue, "ArrowDown")!)).toBe("2026-12-08");
    expect(key(moveSelection(tue, "Home", 1)!)).toBe("2026-11-30");
    expect(key(moveSelection(tue, "End", 1)!)).toBe("2026-12-06");
    expect(key(moveSelection(tue, "Home", 0)!)).toBe("2026-11-29");
    expect(key(moveSelection(tue, "PageDown")!)).toBe("2027-01-01");
    expect(moveSelection(tue, "a")).toBeNull();
  });

  it("knows where weeks start and names the days", () => {
    expect(firstDayOfWeek("en-US")).toBe(0);
    expect(firstDayOfWeek("de-DE")).toBe(1);
    expect(firstDayOfWeek("en-GB")).toBe(1);
    expect(weekdayNames(1, "en-US")).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
    expect(weekdayNames(0, "en-US")[0]).toBe("Sun");
  });

  it("words days", () => {
    const today = new Date(2026, 10, 30);
    expect(dayTitle(new Date(2026, 11, 1), today, "en-US")).toBe("Tuesday, December 1");
    expect(dayTitle(new Date(2027, 0, 4), today, "en-US")).toBe("Monday, January 4, 2027");
    expect(dayLabel(today, today, true, 2, "en-US")).toBe("Monday, November 30, 2026, today, daily note, 2 tasks due");
    expect(dayLabel(new Date(2026, 11, 1), today, false, 1, "en-US")).toBe("Tuesday, December 1, 2026, 1 task due");
  });
});

const meta = (id: string, title: string, parentId = "", kind = "page", createdAt = "2026-11-01T00:00:00Z"): PageMeta =>
  ({ id, title, parentId, kind, position: 0, createdAt, updatedAt: createdAt }) as PageMeta;

describe("dailyNotesByDay", () => {
  it("maps dated pages inside the Journal folder, oldest duplicate first", () => {
    const pages = [
      meta("j", "Journal", "", "folder"),
      meta("a", "2026-11-30", "j", "page", "2026-11-30T09:00:00Z"),
      meta("b", "2026-11-30", "j", "page", "2026-11-29T09:00:00Z"),
      meta("c", "2026-12-01", "j"),
      meta("d", "Ideas", "j"),
      meta("e", "2026-12-02", ""),
    ];
    const notes = dailyNotesByDay(pages);
    expect([...notes.keys()].sort()).toEqual(["2026-11-30", "2026-12-01"]);
    expect(notes.get("2026-11-30")?.id).toBe("b");
    expect(dailyNotesByDay([meta("x", "2026-11-30")]).size).toBe(0);
  });
});

describe("tasksByDay", () => {
  it("groups open dated tasks by their due day", () => {
    const pages = [
      { page: { id: "p", title: "Work" }, tasks: [
        { blockId: "a", text: "Ship 2026-12-01", checked: false },
        { blockId: "b", text: "Done 2026-12-01", checked: true },
        { blockId: "c", text: "Plan Dec 3, 2026", checked: false },
        { blockId: "d", text: "Undated", checked: false },
      ] },
      { page: { id: "q", title: "Home" }, tasks: null },
    ] as unknown as PageTasks[];
    const days = tasksByDay(pages, "en-US");
    expect([...days.keys()]).toEqual(["2026-12-01", "2026-12-03"]);
    expect(days.get("2026-12-01")?.map((item) => item.task.blockId)).toEqual(["a"]);
  });
});

describe("pagesCreatedOn", () => {
  it("lists pages started that local day, newest first, without folders or the day's note", () => {
    const at = (h: number) => new Date(2026, 11, 1, h).toISOString();
    const pages = [
      meta("a", "Morning", "", "page", at(8)),
      meta("b", "Evening", "", "page", at(20)),
      meta("f", "Folder", "", "folder", at(9)),
      meta("n", "2026-12-01", "j", "page", at(7)),
      meta("y", "Yesterday", "", "page", new Date(2026, 10, 30, 23).toISOString()),
    ];
    const result = pagesCreatedOn(pages, new Date(2026, 11, 1), new Set(["n"]), 1);
    expect(result.total).toBe(2);
    expect(result.pages.map((page) => page.id)).toEqual(["b"]);
  });
});
