import { describe, expect, it } from "vitest";
import { ancestorTrail, buildGraph, colorGroups, descendants, pageLinks, toggleDirection, type GraphFilter, type GraphPage } from "./graphData";
import { defaultGraphPrefs, normalizeGraphPrefs } from "./graphState";

const pages: GraphPage[] = [
  { id: "f", title: "Projects", kind: "folder", parentId: "" },
  { id: "f2", title: "Archive", kind: "folder", parentId: "f" },
  { id: "a", title: "Alpha", kind: "page", parentId: "f" },
  { id: "b", title: "Beta", kind: "page", parentId: "f2" },
  { id: "c", title: "Gamma", kind: "page", parentId: "" },
  { id: "d", title: "Delta", kind: "page", parentId: "" },
  { id: "j", title: "Journal", kind: "folder", parentId: "" },
  { id: "j1", title: "Monday", kind: "page", parentId: "j" },
  { id: "j2", title: "Tuesday", kind: "page", parentId: "j" },
];

const edges = [
  { source: "a", target: "b" },
  { source: "c", target: "a" },
  { source: "a", target: "d" },
  { source: "d", target: "a" },
  { source: "j1", target: "c" },
  { source: "j1", target: "c" },
  { source: "j2", target: "j2" },
  { source: "j2", target: "gone" },
];

const all: GraphFilter = { showOrphans: true, showFolders: false, showCollections: true };
const ids = (filter: GraphFilter) =>
  buildGraph(pages, edges, filter)
    .nodes.map((n) => n.id)
    .sort();

describe("focus direction", () => {
  it("follows links out of the page only", () => {
    expect(ids({ ...all, focusId: "a", depth: 1, direction: "out" })).toEqual(["a", "b", "d"]);
  });
  it("follows links into the page only, mutual links counting both ways", () => {
    expect(ids({ ...all, focusId: "a", depth: 1, direction: "in" })).toEqual(["a", "c", "d"]);
    expect(ids({ ...all, focusId: "a", depth: 2, direction: "in" })).toEqual(["a", "c", "d", "j1"]);
  });
  it("follows both ways by default", () => {
    expect(ids({ ...all, focusId: "a", depth: 1 })).toEqual(["a", "b", "c", "d"]);
  });
});

describe("scope", () => {
  it("keeps a folder and everything under it", () => {
    expect([...descendants(pages, "f")].sort()).toEqual(["a", "b", "f", "f2"]);
    expect(ids({ ...all, scopeId: "f" })).toEqual(["a", "b"]);
    expect(ids({ ...all, showFolders: true, scopeId: "f" })).toEqual(["a", "b", "f", "f2"]);
  });
  it("ignores a scope that does not exist", () => {
    expect(ids({ ...all, scopeId: "nope" })).toHaveLength(6);
  });
});

describe("ancestorTrail", () => {
  const byId = new Map(pages.map((p) => [p.id, p]));
  it("lists ancestors outermost first", () => {
    expect(ancestorTrail(byId, "b").map((p) => p.id)).toEqual(["f", "f2"]);
    expect(ancestorTrail(byId, "c")).toEqual([]);
  });
  it("stops at a cycle", () => {
    const loop = new Map<string, GraphPage>([
      ["x", { id: "x", title: "X", kind: "page", parentId: "y" }],
      ["y", { id: "y", title: "Y", kind: "page", parentId: "x" }],
    ]);
    expect(ancestorTrail(loop, "x").map((p) => p.id)).toEqual(["y"]);
  });
});

describe("pageLinks", () => {
  it("indexes links both ways without duplicates, self links or missing pages", () => {
    const { outgoing, incoming } = pageLinks(pages, edges);
    expect(outgoing.get("a")).toEqual(["b", "d"]);
    expect(incoming.get("a")?.sort()).toEqual(["c", "d"]);
    expect(outgoing.get("j1")).toEqual(["c"]);
    expect(outgoing.has("j2")).toBe(false);
  });
});

describe("colorGroups", () => {
  const graph = buildGraph(pages, edges, { ...all, showFolders: true });
  it("colours by kind", () => {
    const { groups, tones } = colorGroups(pages, graph.nodes, "kind");
    expect(groups.map((g) => [g.key, g.count])).toEqual([
      ["page", 6],
      ["folder", 3],
    ]);
    expect(tones.get("f")).toBe(1);
    expect(tones.get("a")).toBe(0);
  });
  it("colours by top-level folder, gathering single items as Other", () => {
    const { groups, tones } = colorGroups(pages, graph.nodes, "folder");
    expect(groups.map((g) => [g.label, g.count, g.tone])).toEqual([
      ["Projects", 4, 0],
      ["Journal", 3, 1],
      ["Other", 2, -1],
    ]);
    expect(tones.get("b")).toBe(0);
    expect(tones.get("j2")).toBe(1);
    expect(tones.has("c")).toBe(false);
  });
  it("colours nothing in plain mode", () => {
    expect(colorGroups(pages, graph.nodes, "none").groups).toEqual([]);
  });
});

describe("normalizeGraphPrefs", () => {
  it("falls back field by field", () => {
    const prefs = normalizeGraphPrefs({ depth: 9, localDepth: 4, spacing: 7, colorBy: "rainbow", labels: "all", arrows: true });
    expect(prefs.depth).toBe(4);
    expect(prefs.localDepth).toBe(3);
    expect(prefs.spacing).toBe(2);
    expect(prefs.colorBy).toBe(defaultGraphPrefs.colorBy);
    expect(prefs.labels).toBe("all");
    expect(prefs.arrows).toBe(true);
    expect(normalizeGraphPrefs(null)).toEqual(defaultGraphPrefs);
  });
});

describe("toggleDirection", () => {
  it("turns one side off and leaves the other", () => {
    expect(toggleDirection("both", "in")).toBe("out");
    expect(toggleDirection("both", "out")).toBe("in");
  });
  it("turns a side back on", () => {
    expect(toggleDirection("out", "in")).toBe("both");
    expect(toggleDirection("in", "out")).toBe("both");
  });
  it("never turns both sides off", () => {
    expect(toggleDirection("in", "in")).toBe("in");
    expect(toggleDirection("out", "out")).toBe("out");
  });
});
