import { describe, expect, it, vi } from "vitest";
import { animationFrameScheduler, createFrameBatcher, type FrameScheduler } from "./frameBatch";

function manualScheduler() {
  const runs: (() => void)[] = [];
  const scheduler: FrameScheduler = {
    request(run) {
      runs.push(run);
      return () => {
        const at = runs.indexOf(run);
        if (at >= 0) runs.splice(at, 1);
      };
    },
  };
  return { scheduler, runs, frame: () => runs.splice(0).forEach((run) => run()) };
}

describe("createFrameBatcher", () => {
  it("runs only the latest job per key, once per frame", () => {
    const { scheduler, runs, frame } = manualScheduler();
    const batch = createFrameBatcher(scheduler);
    const seen: string[] = [];
    batch.queue("a", () => seen.push("a1"));
    batch.queue("a", () => seen.push("a2"));
    batch.queue("b", () => seen.push("b1"));
    expect(runs).toHaveLength(1);
    expect(seen).toEqual([]);
    frame();
    expect(seen).toEqual(["a2", "b1"]);
    expect(batch.size).toBe(0);
  });

  it("schedules a new frame after a flush", () => {
    const { scheduler, runs, frame } = manualScheduler();
    const batch = createFrameBatcher(scheduler);
    const seen: number[] = [];
    batch.queue("a", () => seen.push(1));
    frame();
    batch.queue("a", () => seen.push(2));
    expect(runs).toHaveLength(1);
    frame();
    expect(seen).toEqual([1, 2]);
  });

  it("cancel drops a key and the frame when nothing is left", () => {
    const { scheduler, runs, frame } = manualScheduler();
    const batch = createFrameBatcher(scheduler);
    const seen: string[] = [];
    batch.queue("a", () => seen.push("a"));
    batch.queue("b", () => seen.push("b"));
    batch.cancel("a");
    expect(runs).toHaveLength(1);
    batch.cancel("b");
    expect(runs).toHaveLength(0);
    frame();
    expect(seen).toEqual([]);
  });

  it("flush runs everything now and cancels the frame", () => {
    const { scheduler, runs } = manualScheduler();
    const batch = createFrameBatcher(scheduler);
    const seen: string[] = [];
    batch.queue("a", () => seen.push("a"));
    batch.flush();
    expect(seen).toEqual(["a"]);
    expect(runs).toHaveLength(0);
  });

  it("a failing job does not drop the others", () => {
    vi.useFakeTimers();
    try {
      const { scheduler, frame } = manualScheduler();
      const batch = createFrameBatcher(scheduler);
      const seen: string[] = [];
      batch.queue("a", () => {
        throw new Error("boom");
      });
      batch.queue("b", () => seen.push("b"));
      frame();
      expect(seen).toEqual(["b"]);
      expect(() => vi.runAllTimers()).toThrow("boom");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("animationFrameScheduler", () => {
  it("falls back to a timer when no frame comes (hidden window)", () => {
    vi.useFakeTimers();
    const raf = vi.fn(() => 7);
    const caf = vi.fn();
    vi.stubGlobal("requestAnimationFrame", raf);
    vi.stubGlobal("cancelAnimationFrame", caf);
    try {
      const run = vi.fn();
      animationFrameScheduler(100).request(run);
      expect(raf).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(99);
      expect(run).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(run).toHaveBeenCalledTimes(1);
      expect(caf).toHaveBeenCalledWith(7);
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it("runs once on the frame and not again on the timer", () => {
    vi.useFakeTimers();
    let frame: FrameRequestCallback = () => undefined;
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      frame = cb;
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
    try {
      const run = vi.fn();
      animationFrameScheduler(100).request(run);
      frame(0);
      vi.advanceTimersByTime(200);
      expect(run).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });
});
