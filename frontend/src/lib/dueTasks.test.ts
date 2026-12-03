// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PageMeta, PageTasks, TaskItem } from "./api";

const listTasks = vi.fn();

vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return { ...actual, api: { ...actual.api, listTasks: (...args: unknown[]) => listTasks(...args) } };
});

import { dueNow, msUntilMidnight, refreshDueTasks, resetDueTasksForTests, useDueTasks } from "./dueTasks";
import { useAppStore } from "../store";
import { act, renderHook } from "@testing-library/react";

function page(id: string): PageMeta {
  return { id, parentId: "", title: id, icon: "", cover: "", position: 0, updatedAt: "", createdAt: "", kind: "page", data: "" } as PageMeta;
}

function task(blockId: string, text: string, checked = false): TaskItem {
  return { blockId, text, checked } as TaskItem;
}

const groups = (): PageTasks[] => [
  { page: page("pg_a"), open: 3, done: 1, tasks: [task("a1", "Pay rent 2026-12-01"), task("a2", "Call Sam 2026-12-03"), task("a3", "Done 2026-12-02", true), task("a4", "No date")] },
  { page: page("pg_b"), open: 3, done: 0, tasks: [task("b1", "Old 2026-11-20"), task("b2", "Later 2026-12-04"), task("b3", "Standup 2026-12-03")] },
];

describe("dueNow", () => {
  it("splits open dated tasks into overdue (oldest first) and today", () => {
    const due = dueNow(groups(), new Date(2026, 11, 3, 9, 30));
    expect(due.overdue.map((item) => item.task.blockId)).toEqual(["b1", "a1"]);
    expect(due.today.map((item) => item.task.blockId)).toEqual(["a2", "b3"]);
    expect(due.overdue[0].page.id).toBe("pg_b");
  });

  it("skips ticked, undated and future tasks", () => {
    const ids = (() => {
      const due = dueNow(groups(), new Date(2026, 11, 3));
      return [...due.overdue, ...due.today].map((item) => item.task.blockId);
    })();
    expect(ids).not.toContain("a3");
    expect(ids).not.toContain("a4");
    expect(ids).not.toContain("b2");
  });

  it("buckets by local midnight, not by the hour", () => {
    expect(dueNow(groups(), new Date(2026, 11, 3, 23, 59)).today.map((item) => item.task.blockId)).toEqual(["a2", "b3"]);
    const next = dueNow(groups(), new Date(2026, 11, 4, 0, 0));
    expect(next.today.map((item) => item.task.blockId)).toEqual(["b2"]);
    expect(next.overdue.map((item) => item.task.blockId)).toEqual(["b1", "a1", "a2", "b3"]);
  });

  it("counts the time to the next local midnight", () => {
    expect(msUntilMidnight(new Date(2026, 11, 3, 23, 59, 0))).toBe(60_000);
    expect(msUntilMidnight(new Date(2026, 11, 3, 0, 0, 0))).toBe(86_400_000);
  });
});

describe("useDueTasks", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    vi.setSystemTime(new Date(2026, 11, 3, 10, 0));
    resetDueTasksForTests();
    listTasks.mockReset();
    listTasks.mockResolvedValue(groups());
    useAppStore.setState({ workspace: { id: "ws_1", name: "One" }, pages: [page("pg_a"), page("pg_b")] } as never);
  });

  afterEach(() => {
    resetDueTasksForTests();
    vi.useRealTimers();
  });

  it("lists once for all users and again only after the pages settle", async () => {
    const first = renderHook(() => useDueTasks());
    const second = renderHook(() => useDueTasks());
    await act(async () => {});
    expect(listTasks).toHaveBeenCalledTimes(1);
    expect(listTasks).toHaveBeenCalledWith("ws_1");
    expect(first.result.current.loaded).toBe(true);
    expect(second.result.current.today).toHaveLength(2);

    // Three saves in a row: one listing, three seconds after the last.
    for (let i = 0; i < 3; i++) {
      act(() => useAppStore.setState({ pages: [page("pg_a"), page("pg_b")] }));
      await act(async () => vi.advanceTimersByTime(1000));
    }
    expect(listTasks).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTime(2000));
    expect(listTasks).toHaveBeenCalledTimes(2);
    first.unmount();
    second.unmount();
  });

  it("moves today's tasks to overdue at midnight", async () => {
    const hook = renderHook(() => useDueTasks());
    await act(async () => {});
    expect(hook.result.current.today).toHaveLength(2);
    await act(async () => vi.advanceTimersByTime(14 * 3600_000 + 1000));
    expect(hook.result.current.today.map((item) => item.task.blockId)).toEqual(["b2"]);
    expect(hook.result.current.overdue).toHaveLength(4);
    expect(listTasks).toHaveBeenCalledTimes(1);
    hook.unmount();
  });

  it("starts again for another workspace and can be refreshed now", async () => {
    const hook = renderHook(() => useDueTasks());
    await act(async () => {});
    listTasks.mockResolvedValue([]);
    act(() => useAppStore.setState({ workspace: { id: "ws_2", name: "Two" } } as never));
    await act(async () => {});
    expect(listTasks).toHaveBeenLastCalledWith("ws_2");
    expect(hook.result.current.today).toHaveLength(0);
    listTasks.mockResolvedValue(groups());
    await act(async () => refreshDueTasks());
    expect(hook.result.current.today).toHaveLength(2);
    hook.unmount();
  });
});
