import { describe, expect, it } from "vitest";
import type { PageTasks } from "./api";
import { taskKey, taskSummary, taskTotals, visibleTaskGroups, withTaskChecked } from "./tasks";

function page(id: string, title: string, tasks: [string, string, boolean][]): PageTasks {
  const items = tasks.map(([blockId, text, checked]) => ({ blockId, text, checked }));
  return {
    page: { id, title } as PageTasks["page"],
    tasks: items,
    open: items.filter((task) => !task.checked).length,
    done: items.filter((task) => task.checked).length,
  };
}

const pages = [
  page("p1", "Lisbon trip", [
    ["a", "Book flights", false],
    ["b", "Renew passport", true],
  ]),
  page("p2", "Groceries", [["c", "Buy coffee", true]]),
  page("p3", "Work", [
    ["d", "Send the invoice", false],
    ["e", "Book a meeting room", false],
  ]),
];

describe("tasks helpers", () => {
  it("shows open tasks and drops pages with none left", () => {
    const groups = visibleTaskGroups(pages, "open", "");
    expect(groups.map((group) => group.page.id)).toEqual(["p1", "p3"]);
    expect(groups[0].tasks.map((task) => task.blockId)).toEqual(["a"]);
    expect(visibleTaskGroups(pages, "all", "").map((group) => group.tasks.length)).toEqual([2, 1, 2]);
    // A task ticked a moment ago stays on the open list until the view reloads.
    expect(visibleTaskGroups(pages, "open", "", new Set([taskKey("p2", "c")])).map((group) => group.page.id)).toEqual(["p1", "p2", "p3"]);
  });

  it("filters by every word in the task text or page title", () => {
    expect(visibleTaskGroups(pages, "open", "book").flatMap((group) => group.tasks.map((task) => task.blockId))).toEqual(["a", "e"]);
    expect(visibleTaskGroups(pages, "open", "LISBON book").flatMap((group) => group.tasks.map((task) => task.blockId))).toEqual(["a"]);
    expect(visibleTaskGroups(pages, "open", "coffee")).toEqual([]);
    expect(visibleTaskGroups(pages, "all", "coffee")).toHaveLength(1);
  });

  it("sums and summarises", () => {
    expect(taskTotals(pages)).toEqual({ open: 3, done: 2, pages: 2 });
    expect(taskSummary(pages)).toBe("3 open tasks on 2 pages");
    expect(taskSummary([page("p", "One", [["x", "Only", false]])])).toBe("1 open task on 1 page");
    expect(taskSummary([pages[1]])).toBe("Nothing left to do");
    expect(taskSummary([])).toBe("No tasks yet");
  });

  it("ticks one task and keeps counts in step", () => {
    const next = withTaskChecked(pages, "p3", "d", true);
    expect(next[2].open).toBe(1);
    expect(next[2].done).toBe(1);
    expect(next[2].tasks?.[0].checked).toBe(true);
    expect(next[0]).toBe(pages[0]);
    // Same state again is a no-op on the counts.
    expect(withTaskChecked(next, "p3", "d", true)[2].open).toBe(1);
    expect(withTaskChecked(next, "p3", "d", false)[2].open).toBe(2);
  });
});
