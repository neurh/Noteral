import { describe, expect, it } from "vitest";
import { nextTreeAction, todayBadge } from "./Rail";
import type { DueTask } from "../lib/dueTasks";

describe("rail page-tree button", () => {
  it("opens the sidebar on the tree when it is closed", () => {
    expect(nextTreeAction(false, "tree")).toBe("open");
    expect(nextTreeAction(false, "favorites")).toBe("open");
    expect(nextTreeAction(false, "recent")).toBe("open");
    expect(nextTreeAction(false, "trash")).toBe("open");
  });

  it("switches an open sidebar to the tree instead of closing it", () => {
    expect(nextTreeAction(true, "favorites")).toBe("switch");
    expect(nextTreeAction(true, "recent")).toBe("switch");
    expect(nextTreeAction(true, "trash")).toBe("switch");
  });

  it("hides the sidebar when the tree is already showing", () => {
    expect(nextTreeAction(true, "tree")).toBe("hide");
  });
});

describe("today button badge", () => {
  const task = (id: string): DueTask => ({ page: { id: "p" } as DueTask["page"], task: { blockId: id, text: "x", checked: false } as DueTask["task"], due: "2026-12-03" });

  it("shows nothing when no task is due", () => {
    expect(todayBadge({ overdue: [], today: [] })).toBeNull();
  });

  it("counts today's tasks in the accent colour", () => {
    expect(todayBadge({ overdue: [], today: [task("a"), task("b"), task("c")] })).toEqual({ badge: "3", description: "3 tasks due" });
  });

  it("turns red and says so when any task is overdue", () => {
    expect(todayBadge({ overdue: [task("a")], today: [task("b")] })).toEqual({ badge: "2", tone: "danger", description: "2 tasks due, 1 overdue" });
    expect(todayBadge({ overdue: [task("a")], today: [] })?.description).toBe("1 task due, 1 overdue");
  });

  it("caps the number", () => {
    expect(todayBadge({ overdue: [], today: Array.from({ length: 120 }, (_, i) => task(String(i))) })?.badge).toBe("99+");
  });
});
