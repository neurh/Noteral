import { describe, expect, it } from "vitest";
import type { PageTasks } from "./api";
import { formatMentionDate } from "./mentionSearch";
import { dueBucket, dueDescription, dueLabel, overdueCount, splitByDue, taskDueDate } from "./taskDates";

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
