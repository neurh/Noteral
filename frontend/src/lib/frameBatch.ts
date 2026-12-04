/**
 * Coalesces bursts of work into one run per animation frame.
 *
 * Streamed AI replies arrive as many small events (the main reply plus up to
 * `parallel` sub-agents, each ~25 events/s). Rendering each one is wasted work:
 * the screen only changes once per frame. `queue(key, fn)` keeps only the
 * latest `fn` per key and runs every pending one together on the next frame,
 * so React renders once for all of them.
 *
 * A background window gets no animation frames, so a timer backs the frame up.
 */
export interface FrameBatcher {
  /** Run `fn` on the next frame, replacing anything already queued under `key`. */
  queue(key: string, fn: () => void): void;
  /** Drop what is queued under `key` without running it. */
  cancel(key: string): void;
  /** Run everything queued now. */
  flush(): void;
  /** How many keys are waiting. */
  readonly size: number;
}

export interface FrameScheduler {
  request(run: () => void): () => void;
}

/** requestAnimationFrame, backed by a timer for when frames are paused (hidden window). */
export function animationFrameScheduler(fallbackMs = 100): FrameScheduler {
  return {
    request(run) {
      let done = false;
      const once = () => {
        if (done) return;
        done = true;
        if (frame) cancelAnimationFrame(frame);
        clearTimeout(timer);
        run();
      };
      const frame = typeof requestAnimationFrame === "function" ? requestAnimationFrame(once) : 0;
      const timer = setTimeout(once, fallbackMs);
      return () => {
        done = true;
        if (frame) cancelAnimationFrame(frame);
        clearTimeout(timer);
      };
    },
  };
}

export function createFrameBatcher(scheduler: FrameScheduler = animationFrameScheduler()): FrameBatcher {
  const pending = new Map<string, () => void>();
  let cancelScheduled: (() => void) | null = null;

  const flush = () => {
    cancelScheduled?.();
    cancelScheduled = null;
    const jobs = [...pending.values()];
    pending.clear();
    for (const job of jobs) {
      try {
        job();
      } catch (error) {
        // One failing job must not drop the others.
        setTimeout(() => {
          throw error;
        });
      }
    }
  };

  return {
    queue(key, fn) {
      pending.set(key, fn);
      if (!cancelScheduled) cancelScheduled = scheduler.request(flush);
    },
    cancel(key) {
      pending.delete(key);
      if (!pending.size && cancelScheduled) {
        cancelScheduled();
        cancelScheduled = null;
      }
    },
    flush,
    get size() {
      return pending.size;
    },
  };
}
