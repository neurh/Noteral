import { describe, expect, it } from "vitest";
import { CHROME_FIELDS, checkChromeValue, mergeChrome, normalizeChrome, renderChrome } from "./chrome";
import { BUILTIN_TOPBAR_ITEMS, mergeTopBarLayout, normalizeTopBarLayout, resolveTopBar, topBarMovePatch, topBarPlacePatch, topBarSlots } from "./topBarLayout";

describe("chrome styles", () => {
  it("checks lengths, colours and switches", () => {
    expect(checkChromeValue("tabs", "height", 26)).toEqual({ value: 26 });
    expect(checkChromeValue("tabs", "height", "27.3px")).toEqual({ value: 27.5 });
    expect(checkChromeValue("tabs", "height", 100)).toHaveProperty("error");
    expect(checkChromeValue("tabs", "height", "2em")).toHaveProperty("error");
    expect(checkChromeValue("tabs", "background", "#123456")).toEqual({ value: "#123456" });
    expect(checkChromeValue("tabs", "background", "color-mix(in srgb, var(--accent) 20%, transparent)")).toHaveProperty("value");
    expect(checkChromeValue("tabs", "background", "red;}*{display:none")).toHaveProperty("error");
    expect(checkChromeValue("tabs", "background", "url(x.png)")).toHaveProperty("error");
    expect(checkChromeValue("tabs", "close", "always")).toEqual({ value: "always" });
    expect(checkChromeValue("tabs", "close", "sometimes")).toHaveProperty("error");
    expect(checkChromeValue("tabs", "nope", 1)).toHaveProperty("error");
  });

  it("drops what it can't use when normalizing, and merges per field", () => {
    expect(normalizeChrome({ tabs: { height: 26, bogus: 1, background: "url(x)" }, nope: { a: 1 } })).toEqual({ tabs: { height: 26 } });
    expect(normalizeChrome({ tabs: {} })).toBeUndefined();
    expect(mergeChrome({ tabs: { height: 26, radius: 4 } }, { tabs: { radius: 2 }, rail: { width: 48 } })).toEqual({ tabs: { height: 26, radius: 2 }, rail: { width: 48 } });
  });

  it("renders variables on the app shell and fixed rules for switches", () => {
    expect(renderChrome(undefined)).toBe("");
    const css = renderChrome({ tabs: { height: 26, activeBackground: "var(--accent-soft)", close: "hidden" }, rail: { width: 48 } });
    expect(css).toContain(".app-shell {");
    expect(css).toContain("--tab-h: 26px;");
    expect(css).toContain("--tab-active-bg: var(--accent-soft);");
    expect(css).toContain("--rail-w: 48px;");
    expect(css).toContain(".tab-close");
    // Default switch values add no rules.
    expect(renderChrome({ tabs: { close: "auto" } })).not.toContain(".tab-close");
  });

  it("gives every length field a sane range", () => {
    for (const [region, fields] of Object.entries(CHROME_FIELDS)) {
      for (const [name, field] of Object.entries(fields)) {
        if (field.kind === "length") expect(field.min, `${region}.${name}`).toBeLessThan(field.max);
        if (field.kind !== "enum") expect(field.css, `${region}.${name}`).toMatch(/^--[a-z-]+$/);
      }
    }
  });
});

describe("top bar layout", () => {
  const slots = topBarSlots([{ key: "plugin:demo:sync", id: "sync", title: "Sync", icon: "refresh-cw", side: "right" as const, order: 50 }]);

  it("places the built-ins and contributed buttons by side and order", () => {
    const resolved = resolveTopBar(slots, undefined);
    expect(resolved.left.map((slot) => slot.key)).toEqual(["builtin:sidebarLeft"]);
    expect(resolved.center.map((slot) => slot.key)).toEqual(["builtin:search", "builtin:assistant"]);
    expect(resolved.right.map((slot) => slot.key)).toEqual(["builtin:sidebarRight", "plugin:demo:sync"]);
    expect(BUILTIN_TOPBAR_ITEMS).toHaveLength(4);
  });

  it("moves, hides and places items", () => {
    const hidden = resolveTopBar(slots, { items: { "builtin:assistant": { hidden: true } } });
    expect(hidden.hidden.map((slot) => slot.key)).toEqual(["builtin:assistant"]);
    const placed = topBarPlacePatch(slots, undefined, "plugin:demo:sync", { side: "left", index: 0 });
    expect(resolveTopBar(slots, placed).left.map((slot) => slot.key)).toEqual(["plugin:demo:sync", "builtin:sidebarLeft"]);
    const moved = topBarMovePatch(slots, undefined, "plugin:demo:sync", -1);
    expect(resolveTopBar(slots, moved).right.map((slot) => slot.key)).toEqual(["plugin:demo:sync", "builtin:sidebarRight"]);
  });

  it("normalizes and merges layouts", () => {
    expect(normalizeTopBarLayout({ items: { a: { side: "top", order: "x" } } })).toBeUndefined();
    expect(normalizeTopBarLayout({ items: { a: { side: "left", order: 5, hidden: false } } })).toEqual({ items: { a: { side: "left", order: 5, hidden: false } } });
    expect(mergeTopBarLayout({ items: { a: { side: "left" } } }, { items: { a: { hidden: true }, b: { order: 1 } } })).toEqual({
      items: { a: { side: "left", hidden: true }, b: { order: 1 } },
    });
  });
});
