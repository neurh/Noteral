import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TaskItem } from "./api";

const setTaskChecked = vi.fn();

vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return { ...actual, api: { ...actual.api, setTaskChecked: (...args: unknown[]) => setTaskChecked(...args) } };
});

import { toggleTask } from "./taskToggle";
import { editorBridge } from "./editorBridge";
import { useAppStore } from "../store";

const task = (text: string, checked = false): TaskItem => ({ blockId: "blk_1", text, checked }) as TaskItem;

const completeRecurringTask = vi.fn();
const saveNow = vi.fn();
const reloadPage = vi.fn();

beforeEach(() => {
  setTaskChecked.mockReset().mockResolvedValue(undefined);
  completeRecurringTask.mockReset();
  saveNow.mockReset().mockResolvedValue(true);
  reloadPage.mockReset().mockResolvedValue(undefined);
  useAppStore.setState({ documents: {}, completeRecurringTask, saveNow, reloadPage } as never);
});

describe("toggleTask", () => {
  it("ticks a plain task on a closed page on disk", async () => {
    expect(await toggleTask("ws", "pg_a", task("Buy milk"))).toBe("done");
    expect(setTaskChecked).toHaveBeenCalledWith("ws", "pg_a", "blk_1", true);
    expect(reloadPage).not.toHaveBeenCalled();
  });

  it("reloads a loaded page after writing it, and unticks a ticked task", async () => {
    useAppStore.setState({ documents: { pg_a: {} } } as never);
    expect(await toggleTask("ws", "pg_a", task("Buy milk", true))).toBe("done");
    expect(setTaskChecked).toHaveBeenCalledWith("ws", "pg_a", "blk_1", false);
    expect(reloadPage).toHaveBeenCalledWith("pg_a");
  });

  it("completes a recurring task on a closed page through the store", async () => {
    completeRecurringTask.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    expect(await toggleTask("ws", "pg_a", task("Water plants every week"))).toBe("reload");
    expect(completeRecurringTask).toHaveBeenCalledWith("pg_a", "blk_1");
    expect(setTaskChecked).not.toHaveBeenCalled();
    expect(await toggleTask("ws", "pg_a", task("Water plants every week"))).toBe("failed");
  });

  it("ticks through the editor when the page is open, then saves", async () => {
    const updateBlock = vi.fn().mockResolvedValue(undefined);
    const off = editorBridge.register("pg_open", { updateBlock } as never);
    try {
      expect(await toggleTask("ws", "pg_open", task("Water plants every week"))).toBe("reload");
      expect(updateBlock).toHaveBeenCalledWith("blk_1", { props: { checked: true } });
      expect(saveNow).toHaveBeenCalledWith("pg_open");
      expect(setTaskChecked).not.toHaveBeenCalled();
      expect(await toggleTask("ws", "pg_open", task("Buy milk"))).toBe("done");
    } finally {
      off?.();
    }
  });

  it("passes save failures to the caller", async () => {
    setTaskChecked.mockRejectedValueOnce(new Error("disk is full"));
    await expect(toggleTask("ws", "pg_a", task("Buy milk"))).rejects.toThrow("disk is full");
  });
});
