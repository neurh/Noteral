import { describe, expect, it } from "vitest";
import { buildGraph, defaultFilter, matchNodes, neighborhood, nodeRadius, type GraphFilter, type GraphPage } from "./graphData";

const pages: GraphPage[] = [
  { id: "a", title: "Alpha", kind: "page", parentId: "" },
  { id: "b", title: "Beta", kind: "page", parentId: "f" },
  { id: "c", title: "Gamma", kind: "page", parentId: "" },
  { id: "d", title: "Delta notes", kind: "page", parentId: "" },
  { id: "e", title: "  ", kind: "page", parentId: "" },
  { id: "f", title: "Projects", kind: "folder", parentId: "" },
  { id: "db", title: "Reading list", kind: "database", parentId: "" },
  { id: "row", title: "Café society", kind: "custom", parentId: "db" },
];

const edges = [
  { source: "a", target: "b" },
  { source: "b", target: "a" },
  { source: "a", target: "c" },
  { source: "a", target: "c" },
  { source: "c", target: "d" },
  { source: "a", target: "a" },
  { source: "a", target: "trashed" },
];

const all: GraphFilter = { showOrphans: true, showFolders: true, showCollections: true };

describe("buildGraph", () => {
  it("drops self links, duplicates and links to missing pages, and merges mutual links", () => {
    const graph = buildGraph(pages, edges, { ...all, showFolders: false, showCollections: false });
    const pairs = graph.links.map((l) => `${l.source}>${l.target}${l.mutual ? "*" : ""}`);
    expect(pairs.sort()).toEqual(["a>b*", "a>c", "c>d"]);
    expect(graph.linkCount).toBe(3);
  });

  it("counts links per node and names untitled pages", () => {
    const graph = buildGraph(pages, edges, { ...all, showFolders: false, showCollections: false });
    const a = graph.nodes.find((n) => n.id === "a");
    expect(a?.links).toBe(2);
    expect(graph.nodes.find((n) => n.id === "e")?.title).toBe("Untitled");
    expect(graph.nodes.find((n) => n.id === "row")?.kind).toBe("page");
  });

  it("hides orphans on request", () => {
    const shown = buildGraph(pages, edges, { ...all, showFolders: false, showCollections: false });
    expect(shown.nodes.map((n) => n.id)).toContain("e");
    expect(shown.orphanCount).toBe(2); // e, and row once its collection is hidden
    const hidden = buildGraph(pages, edges, { showOrphans: false, showFolders: false, showCollections: false });
    expect(hidden.nodes.map((n) => n.id).sort()).toEqual(["a", "b", "c", "d"]);
  });

  it("shows folders and collections with containment edges", () => {
    const graph = buildGraph(pages, edges, all);
    const contains = graph.links.filter((l) => l.kind === "contains").map((l) => `${l.source}>${l.target}`);
    expect(contains.sort()).toEqual(["db>row", "f>b"]);
    expect(graph.linkCount).toBe(3);
    expect(graph.nodes.find((n) => n.id === "f")?.kind).toBe("folder");
    expect(graph.nodes.find((n) => n.id === "f")?.degree).toBe(1);
    // Containment does not count as a page link.
    expect(graph.nodes.find((n) => n.id === "b")?.links).toBe(1);
    const noFolders = buildGraph(pages, edges, { ...all, showFolders: false });
    expect(noFolders.nodes.some((n) => n.id === "f")).toBe(false);
    expect(noFolders.nodes.some((n) => n.id === "db")).toBe(true);
  });

  it("restricts to a neighbourhood around a focused page", () => {
    const one = buildGraph(pages, edges, { ...defaultFilter, focusId: "c", depth: 1 });
    expect(one.nodes.map((n) => n.id).sort()).toEqual(["a", "c", "d"]);
    expect(one.nodes.find((n) => n.id === "c")?.hops).toBe(0);
    expect(one.nodes.find((n) => n.id === "a")?.hops).toBe(1);
    expect(one.links.every((l) => l.source !== "b" && l.target !== "b")).toBe(true);
    const two = buildGraph(pages, edges, { ...defaultFilter, focusId: "c", depth: 2 });
    expect(two.nodes.map((n) => n.id).sort()).toEqual(["a", "b", "c", "d"]);
    expect(two.nodes.find((n) => n.id === "b")?.hops).toBe(2);
  });

  it("keeps a focused page even when it is an orphan or a hidden kind", () => {
    const lonely = buildGraph(pages, edges, { showOrphans: false, showFolders: false, showCollections: false, focusId: "e", depth: 2 });
    expect(lonely.nodes.map((n) => n.id)).toEqual(["e"]);
    const folder = buildGraph(pages, edges, { ...defaultFilter, showFolders: false, focusId: "f", depth: 1 });
    // A hidden-kind focus still brings its contents along.
    expect(folder.nodes.map((n) => n.id).sort()).toEqual(["b", "f"]);
  });

  it("ignores a focus id that is not a page", () => {
    const graph = buildGraph(pages, edges, { ...all, focusId: "nope", depth: 1 });
    expect(graph.nodes.length).toBe(pages.length);
  });
});

describe("neighborhood", () => {
  it("walks hops breadth first", () => {
    const adj = new Map<string, Set<string>>([
      ["a", new Set(["b"])],
      ["b", new Set(["a", "c"])],
      ["c", new Set(["b", "d"])],
      ["d", new Set(["c"])],
    ]);
    expect([...neighborhood(adj, "a", 0)]).toEqual([["a", 0]]);
    expect(Object.fromEntries(neighborhood(adj, "a", 2))).toEqual({ a: 0, b: 1, c: 2 });
  });
});

describe("matchNodes", () => {
  const graph = buildGraph(pages, edges, all);
  it("matches every word, ignoring case and accents, best first", () => {
    expect(matchNodes(graph.nodes, "cafe")).toEqual(["row"]);
    expect(matchNodes(graph.nodes, "DELTA")).toEqual(["d"]);
    expect(matchNodes(graph.nodes, "notes delta")).toEqual(["d"]);
    expect(matchNodes(graph.nodes, "   ")).toEqual([]);
    const extra = buildGraph([...pages, { id: "x", title: "Beta", kind: "page", parentId: "" }, { id: "y", title: "Alphabet", kind: "page", parentId: "" }], [], all);
    expect(matchNodes(extra.nodes, "alpha")).toEqual(["a", "y"]);
  });
});

describe("nodeRadius", () => {
  it("grows with links and is capped", () => {
    expect(nodeRadius({ kind: "page", links: 0, degree: 0 })).toBeLessThan(nodeRadius({ kind: "page", links: 9, degree: 9 }));
    expect(nodeRadius({ kind: "page", links: 10_000, degree: 10_000 })).toBe(15);
    expect(nodeRadius({ kind: "folder", links: 0, degree: 4 })).toBeGreaterThan(nodeRadius({ kind: "folder", links: 0, degree: 0 }));
  });
});
