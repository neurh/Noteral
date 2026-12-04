import { describe, expect, it } from "vitest";
import { createTabSleeper, tabsToSleep, type SleepPolicy } from "./tabSleep";

const policy: SleepPolicy = { keepAwake: 2, graceMs: 1000 };

describe("tabsToSleep", () => {
  it("keeps visible tabs and the most recently viewed background tabs awake", () => {
    const tabs = [
      { id: "shown", hiddenAt: null, web: true },
      { id: "old", hiddenAt: 100, web: true },
      { id: "older", hiddenAt: 50, web: true },
      { id: "recent", hiddenAt: 500, web: true },
      { id: "recent2", hiddenAt: 400, web: true },
    ];
    expect(tabsToSleep(tabs, 5000, policy).sort()).toEqual(["old", "older"]);
  });

  it("waits for the grace period", () => {
    const tabs = [
      { id: "a", hiddenAt: 3000, web: true },
      { id: "b", hiddenAt: 2900, web: true },
      { id: "c", hiddenAt: 2000, web: true },
      { id: "d", hiddenAt: 1500, web: true },
    ];
    expect(tabsToSleep(tabs, 2400, policy)).toEqual([]);
    expect(tabsToSleep(tabs, 2600, policy)).toEqual(["d"]);
    expect(tabsToSleep(tabs, 3000, policy)).toEqual(["c", "d"]);
  });

  it("ignores tabs without a web page", () => {
    const tabs = [
      { id: "start", hiddenAt: 1, web: false },
      { id: "a", hiddenAt: 2, web: true },
    ];
    expect(tabsToSleep(tabs, 10_000, { keepAwake: 0, graceMs: 0 })).toEqual(["a"]);
  });
});

function harness() {
  let time = 0;
  let tick: (() => void) | null = null;
  const slept: string[] = [];
  const sleeper = createTabSleeper({
    policy,
    now: () => time,
    sleep: (id) => slept.push(id),
    setInterval: (run) => {
      tick = run;
      return 1;
    },
    clearInterval: () => {
      tick = null;
    },
  });
  return {
    sleeper,
    slept,
    at: (ms: number) => {
      time = ms;
    },
    ticking: () => tick !== null,
    tick: () => tick?.(),
  };
}

describe("createTabSleeper", () => {
  it("sleeps the oldest background tab once it is due, only once", () => {
    const h = harness();
    h.sleeper.update("a", { visible: false, web: true });
    h.at(10);
    h.sleeper.update("b", { visible: false, web: true });
    h.at(20);
    h.sleeper.update("c", { visible: false, web: true });
    h.sleeper.update("d", { visible: true, web: true });
    expect(h.ticking()).toBe(true);
    h.at(500);
    h.tick();
    expect(h.slept).toEqual([]);
    h.at(1500);
    h.tick();
    expect(h.slept).toEqual(["a"]);
    h.tick();
    expect(h.slept).toEqual(["a"]);
    // b and c are still awake in the background, so it keeps checking.
    expect(h.ticking()).toBe(true);
  });

  it("stops ticking when no background tab is awake", () => {
    const h = harness();
    h.sleeper.update("a", { visible: true, web: true });
    expect(h.ticking()).toBe(false);
    h.sleeper.update("b", { visible: false, web: true });
    expect(h.ticking()).toBe(true);
    h.sleeper.remove("b");
    expect(h.ticking()).toBe(false);
  });

  it("a tab shown again is awake and its hidden clock restarts", () => {
    const h = harness();
    for (const id of ["a", "b", "c"]) h.sleeper.update(id, { visible: false, web: true });
    h.at(2000);
    h.tick();
    expect(h.slept).toHaveLength(1);
    const first = h.slept[0];
    h.sleeper.update(first, { visible: true, web: true });
    h.at(2100);
    h.sleeper.update(first, { visible: false, web: true });
    // It is now the most recently viewed background tab: another one sleeps instead.
    h.at(3500);
    h.tick();
    expect(h.slept.slice(1)).not.toContain(first);
    expect(h.slept).toHaveLength(2);
  });

  it("follows the view when a navigation woke a sleeping tab", () => {
    const h = harness();
    for (const id of ["a", "b", "c"]) h.sleeper.update(id, { visible: false, web: true });
    h.at(2000);
    h.tick();
    const first = h.slept[0];
    h.sleeper.update(first, { visible: false, web: true, asleep: false });
    h.tick();
    expect(h.slept.filter((id) => id === first)).toHaveLength(2);
  });
});
