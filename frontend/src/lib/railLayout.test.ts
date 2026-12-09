import { describe, expect, it } from "vitest";
import {
  BUILTIN_RAIL_ITEMS,
  RAIL_LOCKED_KEY,
  isRailItemHidden,
  mergeRailLayout,
  normalizeRailLayout,
  railItemKey,
  railMovePatch,
  railPlacePatch,
  railRows,
  railSlots,
  resolveRail,
} from "./railLayout";
import type { RailLayout } from "./railLayout";

const contributed = [
  { key: "plugin:acme:inbox", group: "top" as const, order: 50, title: "Inbox", icon: "inbox" },
  { key: "plugin:acme:timer", group: "bottom" as const, order: 5, title: "Timer", icon: "timer" },
];
const slots = railSlots(contributed);
const keys = (list: { key: string }[]) => list.map((slot) => slot.key);
const apply = (layout: RailLayout | undefined, patch: RailLayout | undefined) => normalizeRailLayout(mergeRailLayout(layout, patch));

describe("railSlots / resolveRail", () => {
  it("lays out the built-ins by default, contributions by group and order", () => {
    const rail = resolveRail(slots, undefined);
    expect(keys(rail.top)).toEqual(["builtin:tree", "builtin:browser", "builtin:graph", "builtin:today", "builtin:terminal", "plugin:acme:inbox"]);
    expect(keys(rail.bottom)).toEqual(["plugin:acme:timer", "builtin:plugins", "builtin:settings", "builtin:workspaces"]);
    expect(rail.hidden).toEqual([]);
    expect(BUILTIN_RAIL_ITEMS.find((item) => item.id === "graph")).toMatchObject({ title: "Graph view", icon: "waypoints", group: "top" });
  });

  it("moves, reorders and hides by key", () => {
    const rail = resolveRail(slots, {
      items: { "builtin:graph": { group: "bottom", order: 1 }, "builtin:browser": { hidden: true }, "plugin:acme:inbox": { order: 0 } },
    });
    expect(keys(rail.top)).toEqual(["plugin:acme:inbox", "builtin:tree", "builtin:today", "builtin:terminal"]);
    expect(keys(rail.bottom)[0]).toBe("builtin:graph");
    expect(keys(rail.hidden)).toEqual(["builtin:browser"]);
  });

  it("keeps equal orders in input order", () => {
    const rail = resolveRail(slots, { items: { "plugin:acme:inbox": { order: 10 } } });
    expect(keys(rail.top).slice(0, 2)).toEqual(["builtin:tree", "plugin:acme:inbox"]);
  });

  it("never hides Settings", () => {
    const rail = resolveRail(slots, { items: { [RAIL_LOCKED_KEY]: { hidden: true } } });
    expect(keys(rail.bottom)).toContain(RAIL_LOCKED_KEY);
    expect(isRailItemHidden(RAIL_LOCKED_KEY, { items: { [RAIL_LOCKED_KEY]: { hidden: true } } })).toBe(false);
  });
});

describe("normalizeRailLayout / mergeRailLayout", () => {
  it("drops junk, clamps orders and strips hidden from Settings", () => {
    expect(
      normalizeRailLayout({
        items: {
          "builtin:graph": { group: "bottom", order: 9999.4, extra: 1 },
          "bad key!": { hidden: true },
          [RAIL_LOCKED_KEY]: { hidden: true },
          "builtin:browser": { group: "left" },
        },
      }),
    ).toEqual({ items: { "builtin:graph": { group: "bottom", order: 1000 } } });
    expect(normalizeRailLayout(null)).toBeUndefined();
    expect(normalizeRailLayout({ items: [] })).toBeUndefined();
  });

  it("merges per key with the later layout winning", () => {
    const merged = mergeRailLayout({ items: { "builtin:graph": { hidden: true, group: "bottom" } } }, { items: { "builtin:graph": { hidden: false } } });
    expect(merged).toEqual({ items: { "builtin:graph": { hidden: false, group: "bottom" } } });
  });
});

describe("railPlacePatch / railMovePatch", () => {
  it("places a button at an index and renumbers its group", () => {
    const layout = apply(undefined, railPlacePatch(slots, undefined, "builtin:graph", { index: 0 }));
    expect(keys(resolveRail(slots, layout).top)).toEqual(["builtin:graph", "builtin:tree", "builtin:browser", "builtin:today", "builtin:terminal", "plugin:acme:inbox"]);
    expect(layout?.items?.["builtin:graph"]).toEqual({ group: "top", order: 10 });
  });

  it("moves a button to the end of the other group", () => {
    const layout = apply(undefined, railPlacePatch(slots, undefined, "builtin:browser", { group: "bottom" }));
    const rail = resolveRail(slots, layout);
    expect(keys(rail.top)).not.toContain("builtin:browser");
    expect(keys(rail.bottom).slice(-1)).toEqual(["builtin:browser"]);
  });

  it("moves up and down, and stops at the ends", () => {
    const down = apply(undefined, railMovePatch(slots, undefined, "builtin:tree", 1));
    expect(keys(resolveRail(slots, down).top).slice(0, 2)).toEqual(["builtin:browser", "builtin:tree"]);
    expect(railMovePatch(slots, undefined, "builtin:tree", -1)).toBeUndefined();
    expect(railMovePatch(slots, undefined, "builtin:workspaces", 1)).toBeUndefined();
    expect(railMovePatch(slots, undefined, "nope", 1)).toBeUndefined();
  });

  it("steps over hidden buttons on the rail but not in the full list", () => {
    const hidden: RailLayout = { items: { "builtin:browser": { hidden: true } } };
    const onRail = apply(hidden, railMovePatch(slots, hidden, "builtin:tree", 1));
    expect(keys(resolveRail(slots, onRail).top).slice(0, 2)).toEqual(["builtin:graph", "builtin:tree"]);
    expect(onRail?.items?.["builtin:browser"]?.hidden).toBe(true);
    const inList = apply(hidden, railMovePatch(slots, hidden, "builtin:tree", 1, { hidden: true }));
    expect(keys(railRows(slots, inList).top).slice(0, 3)).toEqual(["builtin:browser", "builtin:tree", "builtin:graph"]);
  });

  it("lists hidden buttons in their place", () => {
    const rows = railRows(slots, { items: { "builtin:graph": { hidden: true } } });
    expect(rows.top.map((row) => [row.key, row.hidden])).toEqual([
      ["builtin:tree", false],
      ["builtin:browser", false],
      ["builtin:graph", true],
      ["builtin:today", false],
      ["builtin:terminal", false],
      ["plugin:acme:inbox", false],
    ]);
  });
});

describe("railItemKey", () => {
  it("accepts built-in ids, full keys and unique suffixes", () => {
    const known = keys(slots);
    expect(railItemKey("graph", known)).toBe("builtin:graph");
    expect(railItemKey("plugin:acme:inbox", known)).toBe("plugin:acme:inbox");
    expect(railItemKey("timer", known)).toBe("plugin:acme:timer");
    expect(railItemKey("missing", known)).toBe("missing");
  });
});
