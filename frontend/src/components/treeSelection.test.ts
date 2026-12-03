import { describe, expect, it } from "vitest";
import { loadExpanded, pruneExpanded, rangeBetween, storeExpanded, topLevelOnly, treeKeyTarget, visibleOrder, withAncestorsExpanded } from "./treeSelection";

const children = new Map([
  ["", [{ id: "a" }, { id: "b" }, { id: "c" }]],
  ["a", [{ id: "a1" }, { id: "a2" }]],
  ["b", [{ id: "b1" }]],
]);
const parents: Record<string, string> = { a1: "a", a2: "a", b1: "b" };

describe("page tree selection", () => {
  it("lists only rows under expanded parents", () => {
    expect(visibleOrder(children, new Set())).toEqual(["a", "b", "c"]);
    expect(visibleOrder(children, new Set(["a"]))).toEqual(["a", "a1", "a2", "b", "c"]);
  });

  it("selects a range in either direction", () => {
    const order = visibleOrder(children, new Set(["a"]));
    expect(rangeBetween(order, "a1", "b")).toEqual(["a1", "a2", "b"]);
    expect(rangeBetween(order, "c", "a2")).toEqual(["a2", "b", "c"]);
  });

  it("falls back to the clicked row without a visible anchor", () => {
    expect(rangeBetween(["a", "b"], null, "b")).toEqual(["b"]);
    expect(rangeBetween(["a", "b"], "gone", "a")).toEqual(["a"]);
    expect(rangeBetween(["a", "b"], "a", "gone")).toEqual([]);
  });

  it("drops pages already covered by a selected parent", () => {
    const order = visibleOrder(children, new Set(["a", "b"]));
    expect(topLevelOnly(["b1", "a2", "a", "c"], (id) => parents[id], order)).toEqual(["a", "b1", "c"]);
  });
});

describe("page tree keys", () => {
  const parentOf = (id: string) => parents[id];
  const open = new Set(["a"]);
  const order = visibleOrder(children, open); // a, a1, a2, b, c
  const key = (name: string, id: string, shift = false) => treeKeyTarget(name, id, order, children, parentOf, open, shift);

  it("moves up and down the visible rows and stops at the ends", () => {
    expect(key("ArrowDown", "a")).toEqual({ type: "focus", id: "a1" });
    expect(key("ArrowDown", "a2")).toEqual({ type: "focus", id: "b" });
    expect(key("ArrowUp", "b")).toEqual({ type: "focus", id: "a2" });
    expect(key("ArrowUp", "a")).toBeNull();
    expect(key("ArrowDown", "c")).toBeNull();
  });

  it("jumps to the first and last rows", () => {
    expect(key("Home", "b")).toEqual({ type: "focus", id: "a" });
    expect(key("End", "a1")).toEqual({ type: "focus", id: "c" });
    expect(key("Home", "a")).toBeNull();
    expect(key("End", "c")).toBeNull();
  });

  it("opens, then steps into, a row with children", () => {
    expect(key("ArrowRight", "b")).toEqual({ type: "expand", id: "b" });
    expect(key("ArrowRight", "a")).toEqual({ type: "focus", id: "a1" });
    expect(key("ArrowRight", "c")).toBeNull();
  });

  it("closes, then steps out to the parent", () => {
    expect(key("ArrowLeft", "a")).toEqual({ type: "collapse", id: "a" });
    expect(key("ArrowLeft", "a2")).toEqual({ type: "focus", id: "a" });
    expect(key("ArrowLeft", "b")).toBeNull();
    expect(key("ArrowLeft", "c")).toBeNull();
  });

  it("maps the action keys", () => {
    expect(key("Enter", "b")).toEqual({ type: "open", id: "b" });
    expect(key("F2", "b")).toEqual({ type: "rename", id: "b" });
    expect(key("Delete", "b")).toEqual({ type: "trash", id: "b" });
    expect(key("ContextMenu", "b")).toEqual({ type: "menu", id: "b" });
    expect(key("F10", "b", true)).toEqual({ type: "menu", id: "b" });
    expect(key("F10", "b")).toBeNull();
    expect(key("x", "b")).toBeNull();
  });

  it("starts from an end when the focused row is gone", () => {
    expect(key("ArrowDown", "gone")).toEqual({ type: "focus", id: "a" });
    expect(key("End", "gone")).toEqual({ type: "focus", id: "c" });
    expect(key("Enter", "gone")).toBeNull();
  });
});

describe("remembering open rows", () => {
  function memory() {
    const data = new Map<string, string>();
    return {
      data,
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    };
  }

  it("keeps each workspace apart", () => {
    const store = memory();
    storeExpanded("ws_one", new Set(["a", "b"]), store);
    storeExpanded("ws_two", new Set(["z"]), store);
    expect([...loadExpanded("ws_one", store)]).toEqual(["a", "b"]);
    expect([...loadExpanded("ws_two", store)]).toEqual(["z"]);
    expect(store.data.get("noteral.tree.expanded.ws_one")).toBe('["a","b"]');
    storeExpanded("ws_one", new Set(), store);
    expect(store.data.has("noteral.tree.expanded.ws_one")).toBe(false);
  });

  it("survives bad or missing storage", () => {
    const store = memory();
    store.data.set("noteral.tree.expanded.ws", "{not json");
    expect(loadExpanded("ws", store).size).toBe(0);
    store.data.set("noteral.tree.expanded.ws", JSON.stringify(["a", 3, "", null]));
    expect([...loadExpanded("ws", store)]).toEqual(["a"]);
    expect(loadExpanded("ws", null).size).toBe(0);
    const throwing = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("full"); }, removeItem: () => undefined };
    expect(loadExpanded("ws", throwing).size).toBe(0);
    expect(() => storeExpanded("ws", new Set(["a"]), throwing)).not.toThrow();
  });

  it("forgets pages that no longer exist", () => {
    expect([...pruneExpanded(["a", "gone", "b"], new Set(["a", "b", "c"]))]).toEqual(["a", "b"]);
  });
});

describe("withAncestorsExpanded", () => {
  it("returns the same set when every ancestor is already open", () => {
    const current = new Set(["a", "b"]);
    expect(withAncestorsExpanded(current, ["a"])).toBe(current);
    expect(withAncestorsExpanded(current, [])).toBe(current);
  });

  it("opens missing ancestors in a new set", () => {
    const current = new Set(["a"]);
    const next = withAncestorsExpanded(current, ["a", "c"]);
    expect(next).not.toBe(current);
    expect([...next].sort()).toEqual(["a", "c"]);
    expect([...current]).toEqual(["a"]);
  });
});
