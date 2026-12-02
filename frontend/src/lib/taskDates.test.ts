import { describe, expect, it } from "vitest";
import type { PageTasks } from "./api";
import { formatMentionDate } from "./mentionSearch";
import { dueBucket, dueDescription, dueLabel, findTaskDate, overdueCount, splitByDue, taskDueDate } from "./taskDates";

const today = new Date(2026, 10, 30, 15, 0); // Mon Nov 30 2026

describe("taskDueDate", () => {
  it("reads ISO dates and daily-note mentions", () => {
    expect(taskDueDate("Send invoice 2026-12-03")).toBe("2026-12-03");
    expect(taskDueDate("Review 2026-02-30 notes")).toBe("");
    expect(taskDueDate("ticket 12026-12-03x")).toBe("");
    expect(taskDueDate("no date here, just 42")).toBe("");
  });

  it("reads what the @ menu writes, in the app's locale and English", () => {
    for (const locale of ["en-US", "en-GB", "de-DE", "fr-FR", "ja-JP"]) {
      const text = `Call the bank ${formatMentionDate({ label: "Tomorrow", date: new Date(2026, 11, 1) }, locale)} `;
      expect(taskDueDate(text, locale), `${locale}: ${text}`).toBe("2026-12-01");
    }
    expect(taskDueDate("Book flights Dec 14, 2026")).toBe("2026-12-14");
    expect(taskDueDate("Book flights 14 Dec 2026")).toBe("2026-12-14");
    expect(taskDueDate("Meeting Dec 3, 2026, 4:05 PM")).toBe("2026-12-03");
  });

  it("takes the first date written", () => {
    expect(taskDueDate("Move 2026-12-09 meeting to Dec 4, 2026")).toBe("2026-12-09");
    expect(taskDueDate("Due Dec 4, 2026 (was 2026-12-09)")).toBe("2026-12-04");
  });
});

describe("findTaskDate", () => {
  it("gives where an ISO date starts and ends", () => {
    const text = "Send invoice 2026-12-03 to Sam";
    expect(findTaskDate(text)).toEqual({ start: 13, end: 23, date: "2026-12-03" });
    expect(findTaskDate("2026-12-03")).toEqual({ start: 0, end: 10, date: "2026-12-03" });
    expect(findTaskDate("no date")).toBeNull();
    expect(findTaskDate("Review 2026-02-30")).toBeNull();
  });

  it("gives the span of a written date in en-US and en-GB", () => {
    const us = "Call Dec 3, 2026, 14:05 about rent";
    const usHit = findTaskDate(us, "en-US");
    expect(usHit?.date).toBe("2026-12-03");
    expect(us.slice(usHit!.start, usHit!.end)).toBe("Dec 3, 2026");
    const gb = "Call 3 Dec 2026 about rent";
    const gbHit = findTaskDate(gb, "en-GB");
    expect(gbHit?.date).toBe("2026-12-03");
    expect(gb.slice(gbHit!.start, gbHit!.end)).toBe("3 Dec 2026");
  });

  it("picks the first date, as taskDueDate does", () => {
    const text = "Dec 5, 2026 or 2026-12-01";
    const hit = findTaskDate(text, "en-US");
    expect(hit?.date).toBe("2026-12-05");
    expect(hit?.start).toBe(0);
    expect(taskDueDate(text, "en-US")).toBe(hit?.date);
  });
});

describe("labels and buckets", () => {
  it("buckets by day, not by hour", () => {
    expect(dueBucket("2026-11-29", today)).toBe("overdue");
    expect(dueBucket("2026-11-30", today)).toBe("today");
    expect(dueBucket("2026-12-01", today)).toBe("upcoming");
  });

  it("words the chip", () => {
    expect(dueLabel("2026-11-30", today)).toBe("Today");
    expect(dueLabel("2026-12-01", today)).toBe("Tomorrow");
    expect(dueLabel("2026-11-29", today)).toBe("Yesterday");
    expect(dueLabel("2026-12-04", today, "en-US")).toBe("Fri");
    expect(dueLabel("2026-12-15", today, "en-US")).toBe("Dec 15");
    expect(dueLabel("2027-01-04", today, "en-US")).toBe("Jan 4, 2027");
    expect(dueDescription("2026-11-20", today, "en-US")).toBe("Overdue, was due Nov 20");
    expect(dueDescription("2026-12-01", today)).toBe("Due tomorrow");
  });
});

const page = (id: string, tasks: { blockId: string; text: string; checked?: boolean }[]): PageTasks =>
  ({
    page: { id, title: id },
    tasks: tasks.map((task) => ({ checked: false, ...task })),
    open: tasks.filter((task) => !task.checked).length,
    done: tasks.filter((task) => task.checked).length,
  }) as PageTasks;

describe("splitByDue", () => {
  const pages = [
    page("Work", [
      { blockId: "a", text: "Ship it 2026-12-05" },
      { blockId: "b", text: "Undated" },
      { blockId: "c", text: "Late 2026-11-02" },
    ]),
    page("Home", [
      { blockId: "d", text: "Today thing 2026-11-30" },
      { blockId: "e", text: "Soon 2026-12-01" },
    ]),
    page("Done", [{ blockId: "f", text: "Old 2026-10-01", checked: true }]),
  ];

  it("lifts dated tasks into sections, soonest first, and leaves the rest by page", () => {
    const { sections, rest } = splitByDue(pages, today);
    expect(sections.map((section) => [section.title, section.tasks.map((item) => item.task.blockId)])).toEqual([
      ["Overdue", ["f", "c"]],
      ["Today", ["d"]],
      ["Upcoming", ["e", "a"]],
    ]);
    expect(rest.map((group) => [group.page.id, (group.tasks ?? []).map((task) => task.blockId)])).toEqual([["Work", ["b"]]]);
  });

  it("counts only open overdue tasks", () => {
    expect(overdueCount(pages, today)).toBe(1);
  });
});
