/**
 * Background browser tabs go to sleep.
 *
 * Every browser tab stays mounted so switching back is instant, but a live web
 * page keeps running its scripts, timers, animations and network in the app's
 * own web process while hidden. With many tabs open that slows the whole app.
 *
 * Like a browser's memory saver: the few most recently viewed background tabs
 * stay live; older ones that have been hidden for a while unload their page
 * frame. The tab keeps its address, history, title, icon and Reader copy, and
 * the page loads again (at the address it had reached) when the tab is shown.
 */

export interface SleepPolicy {
  /** Background tabs that stay live, most recently viewed first. */
  keepAwake: number;
  /** How long a background tab beyond those stays live. */
  graceMs: number;
}

export const SLEEP_POLICY: SleepPolicy = { keepAwake: 3, graceMs: 5 * 60_000 };

export interface SleepCandidate {
  id: string;
  /** When it was last hidden; null while it is on screen. */
  hiddenAt: number | null;
  /** It shows a web page (start pages and empty tabs cost nothing). */
  web: boolean;
}

/** The tabs that should sleep now. */
export function tabsToSleep(tabs: readonly SleepCandidate[], now: number, policy: SleepPolicy = SLEEP_POLICY): string[] {
  const hidden = tabs.filter((tab) => tab.web && tab.hiddenAt !== null).sort((a, b) => b.hiddenAt! - a.hiddenAt!);
  return hidden.slice(Math.max(0, policy.keepAwake)).filter((tab) => now - tab.hiddenAt! >= policy.graceMs).map((tab) => tab.id);
}

export interface TabSleeper {
  /**
   * Report a tab's state; call whenever it is shown, hidden or changes page.
   * `asleep` is whether its frame is unloaded now (a navigation wakes it).
   */
  update(id: string, state: { visible: boolean; web: boolean; asleep?: boolean }): void;
  /** The tab closed. */
  remove(id: string): void;
  /** Put tabs to sleep that are due now. */
  check(): void;
}

export interface SleeperOptions {
  sleep: (id: string) => void;
  policy?: SleepPolicy;
  now?: () => number;
  /** How often to look for tabs to put to sleep while some are hidden. */
  intervalMs?: number;
  setInterval?: (run: () => void, ms: number) => unknown;
  clearInterval?: (handle: unknown) => void;
}

export function createTabSleeper(options: SleeperOptions): TabSleeper {
  const policy = options.policy ?? SLEEP_POLICY;
  const now = options.now ?? Date.now;
  const every = options.intervalMs ?? 30_000;
  const start = options.setInterval ?? ((run, ms) => setInterval(run, ms));
  const stop = options.clearInterval ?? ((handle) => clearInterval(handle as ReturnType<typeof setInterval>));
  const tabs = new Map<string, SleepCandidate & { asleep: boolean }>();
  let timer: unknown = null;

  // Tick only while some hidden web tab is still awake.
  const schedule = () => {
    const waiting = [...tabs.values()].some((tab) => tab.web && tab.hiddenAt !== null && !tab.asleep);
    if (waiting && timer === null) timer = start(check, every);
    else if (!waiting && timer !== null) {
      stop(timer);
      timer = null;
    }
  };

  const check = () => {
    // Tabs already asleep still count, so they don't free a slot for an older one.
    for (const id of tabsToSleep([...tabs.values()], now(), policy)) {
      const tab = tabs.get(id)!;
      if (tab.asleep) continue;
      tab.asleep = true;
      options.sleep(id);
    }
    schedule();
  };

  return {
    update(id, { visible, web, asleep: frameAsleep }) {
      const previous = tabs.get(id);
      const hiddenAt = visible ? null : previous && previous.hiddenAt !== null ? previous.hiddenAt : now();
      // Shown again (the view wakes the page itself), or no page to keep.
      const asleep = visible || !web ? false : frameAsleep ?? previous?.asleep ?? false;
      tabs.set(id, { id, hiddenAt, web, asleep });
      schedule();
    },
    remove(id) {
      tabs.delete(id);
      schedule();
    },
    check,
  };
}
