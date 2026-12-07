import { describe, expect, it } from "vitest";
import { TITLE_ID, cleanGraphConfig, newView, parseSchema, serializeSchema, type DatabaseRow, type DatabaseSchema, type GraphViewConfig, type RowValues } from "../../lib/database";
import { CANVAS_TONE_NAMES, nodeRadius, toneColor } from "../graph/graphData";
import { compactGraphConfig, graphSummary } from "./GraphSettings";
import { graphSizeOf } from "./graphViewData";
import {
  GRAPH_INLINE_HEIGHT,
  HUB_PREFIX,
  PAGE_LINK_VIA,
  SIZE_EMPTY,
  SIZE_MAX,
  SIZE_MIN,
  SIZE_UNIFORM,
  buildRowGraph,
  findNodes,
  graphConfigOf,
  localHops,
  narrowModel,
  nodeInDirection,
  optionTone,
  pairKey,
  rowsWithOption,
  sizeScale,
  type RowGraphInput,
} from "./graphViewData";

const schema: DatabaseSchema = {
  version: 1,
  titleName: "Name",
  views: [],
  properties: [
    { id: "notes", name: "Notes", type: "text" },
    {
      id: "status",
      name: "Status",
      type: "status",
      options: [
        { id: "todo", name: "Not started", color: "default", group: "todo" },
        { id: "doing", name: "In progress", color: "blue", group: "inProgress" },
        { id: "done", name: "Done", color: "green", group: "complete" },
      ],
    },
    {
      id: "tags",
      name: "Tags",
      type: "multiSelect",
      options: [
        { id: "a", name: "Alpha", color: "red" },
        { id: "b", name: "Beta", color: "yellow" },
      ],
    },
    { id: "deps", name: "Depends on", type: "relation", relation: { databaseId: "db" } },
    { id: "refs", name: "References", type: "relation", relation: { databaseId: "other" } },
    { id: "pts", name: "Points", type: "number" },
    { id: "btn", name: "Run", type: "button" },
  ],
} as DatabaseSchema;

let seq = 0;
function row(id: string, values: RowValues = {}, title = id.toUpperCase()): DatabaseRow {
  return {
    id,
    meta: { id, parentId: "db", title, icon: "", cover: "", position: ++seq, updatedAt: "2026-01-01T00:00:00Z", kind: "page", data: "", createdAt: "2026-01-01T00:00:00Z" },
    values,
  };
}

function build(rows: DatabaseRow[], graph: GraphViewConfig = {}, extra: Partial<RowGraphInput> = {}) {
  return buildRowGraph({ rows, schema, config: graphConfigOf({ graph }, schema), ...extra });
}

function linkBetween(graph: ReturnType<typeof build>, a: string, b: string) {
  return graph.model.links.find((l) => (l.source === a && l.target === b) || (l.source === b && l.target === a));
}

describe("graphConfigOf", () => {
  it("fills defaults from the schema", () => {
    const config = graphConfigOf({}, schema);
    expect(config).toEqual({
      relations: ["deps", "refs"],
      pageLinks: true,
      outside: true,
      colorBy: "status",
      sizeBy: "connections",
      groupBy: "",
      label: TITLE_ID,
      labels: "auto",
      orphans: true,
      arrows: false,
      spacing: 1,
      height: GRAPH_INLINE_HEIGHT,
      fixedHeight: false,
    });
  });

  it("drops settings that no longer fit the schema", () => {
    const config = graphConfigOf(
      { graph: { relations: ["deps", "gone", "notes"], colorBy: "notes", groupBy: "pts", sizeBy: "notes", label: "btn", spacing: 9, height: 50, labels: "weird" as never } },
      schema,
    );
    expect(config.relations).toEqual(["deps"]);
    expect(config.colorBy).toBe("");
    expect(config.groupBy).toBe("");
    expect(config.sizeBy).toBe("connections");
    expect(config.label).toBe(TITLE_ID);
    expect(config.spacing).toBe(2);
    expect(config.height).toBe(240);
    expect(config.labels).toBe("auto");
  });

  it("keeps an explicit no-colour choice and a number size", () => {
    const config = graphConfigOf({ graph: { colorBy: "", sizeBy: "pts", relations: [] } }, schema);
    expect(config.colorBy).toBe("");
    expect(config.sizeBy).toBe("pts");
    expect(config.relations).toEqual([]);
  });
});

describe("cleanGraphConfig and schema round trip", () => {
  it("type-checks, dedups and clamps", () => {
    expect(cleanGraphConfig(null)).toBeUndefined();
    expect(cleanGraphConfig("x")).toBeUndefined();
    expect(cleanGraphConfig({ relations: ["a", "a", 3, ""], colorBy: 4, arrows: "yes", orphans: false, labels: "all", spacing: 0.1, height: 2000 })).toEqual({
      relations: ["a"],
      orphans: false,
      labels: "all",
      spacing: 0.5,
      height: 900,
    });
  });

  it("new graph views colour by the first status/select and survive a save", () => {
    const view = newView("graph", schema);
    expect(view.type).toBe("graph");
    expect(view.graph).toEqual({ colorBy: "status" });
    const saved = serializeSchema({ ...schema, views: [{ ...view, graph: { ...view.graph, relations: ["deps"], spacing: 1.5 } }] });
    const parsed = parseSchema(saved);
    expect(parsed.views[0].type).toBe("graph");
    expect(parsed.views[0].graph).toEqual({ colorBy: "status", relations: ["deps"], spacing: 1.5 });
  });
});

describe("graph size", () => {
  it("names the preset a height matches, and fill for a page database without one", () => {
    expect(graphSizeOf(graphConfigOf({}, schema), false)).toBe("fill");
    expect(graphSizeOf(graphConfigOf({}, schema), true)).toBe("medium");
    expect(graphSizeOf(graphConfigOf({ graph: { height: 640 } }, schema), false)).toBe("large");
    expect(graphSizeOf(graphConfigOf({ graph: { height: 500 } }, schema), true)).toBe("");
  });

  it("keeps a chosen height even at the default", () => {
    const base = graphConfigOf({}, schema);
    expect(compactGraphConfig({ ...base, height: GRAPH_INLINE_HEIGHT, fixedHeight: true }, schema)).toEqual({ height: GRAPH_INLINE_HEIGHT });
    expect(compactGraphConfig({ ...base, height: 640, fixedHeight: false }, schema)).toEqual({});
  });
});

describe("compactGraphConfig / graphSummary", () => {
  it("stores only what differs from the defaults", () => {
    const base = graphConfigOf({}, schema);
    expect(compactGraphConfig(base, schema)).toEqual({});
    expect(compactGraphConfig({ ...base, relations: ["deps"], arrows: true, colorBy: "" }, schema)).toEqual({ relations: ["deps"], arrows: true, colorBy: "" });
    // Same relations in another order still count as "all".
    expect(compactGraphConfig({ ...base, relations: ["refs", "deps"] }, schema)).toEqual({});
  });

  it("summarises the edge sources", () => {
    expect(graphSummary({}, schema)).toBe("2 relations + links");
    expect(graphSummary({ graph: { relations: ["deps"], pageLinks: false } }, schema)).toBe("Depends on");
    expect(graphSummary({ graph: { relations: [] } }, schema)).toBe("Page links");
    expect(graphSummary({ graph: { relations: [], pageLinks: false } }, schema)).toBe("No edges");
  });

});

describe("buildRowGraph edges", () => {
  it("joins related rows and merges both directions into one mutual edge", () => {
    const rows = [row("a", { deps: ["b"] }), row("b", { deps: ["a"] }), row("c", { deps: ["a"] })];
    const graph = build(rows);
    expect(graph.model.links.filter((l) => l.kind === "link")).toHaveLength(2);
    expect(linkBetween(graph, "a", "b")?.mutual).toBe(true);
    const ca = linkBetween(graph, "a", "c")!;
    expect(ca).toMatchObject({ source: "c", target: "a", mutual: false });
    expect(graph.relationEdges).toBe(2);
    expect(graph.via.get(pairKey("a", "b"))).toEqual(["Depends on"]);
    expect(graph.model.neighbors.get("a")).toEqual(new Set(["b", "c"]));
  });

  it("ignores self links and relations that are switched off", () => {
    const rows = [row("a", { deps: ["a", "b"] }), row("b")];
    expect(build(rows).model.links).toHaveLength(1);
    expect(build(rows, { relations: [] }).model.links).toHaveLength(0);
  });

  it("adds page links between shown rows and records both sources", () => {
    const rows = [row("a", { deps: ["b"] }), row("b"), row("c")];
    const pageLinks = [
      { source: "b", target: "a" },
      { source: "a", target: "c" },
      { source: "a", target: "elsewhere" },
    ];
    const graph = build(rows, {}, { pageLinks });
    expect(graph.model.links).toHaveLength(2);
    expect(linkBetween(graph, "a", "b")?.mutual).toBe(true);
    expect(graph.via.get(pairKey("a", "b"))).toEqual(["Depends on", PAGE_LINK_VIA]);
    expect(graph.pageLinkEdges).toBe(2);
    expect(build(rows, { pageLinks: false }, { pageLinks }).model.links).toHaveLength(1);
  });

  it("shows related pages outside the database, but not filtered-out rows", () => {
    const rows = [row("a", { refs: ["x", "trashed"], deps: ["hiddenRow"] })];
    const lookup = (id: string) => (id === "x" ? { title: "Outside X", icon: "" } : id === "hiddenRow" ? { title: "Hidden", icon: "" } : undefined);
    const graph = build(rows, {}, { lookup, databaseRowIds: new Set(["a", "hiddenRow"]) });
    expect([...graph.kinds]).toEqual([
      ["a", "row"],
      ["x", "outside"],
    ]);
    expect(graph.outsideCount).toBe(1);
    expect(graph.model.nodes.find((n) => n.id === "x")?.hops).toBe(2);
    expect(build(rows, { outside: false }, { lookup }).model.nodes).toHaveLength(1);
  });

  it("hides unconnected rows when asked and counts them", () => {
    const rows = [row("a", { deps: ["b"] }), row("b"), row("c")];
    const shown = build(rows);
    expect(shown.orphanRows).toBe(1);
    expect(shown.model.orphanCount).toBe(1);
    const hidden = build(rows, { orphans: false });
    expect(hidden.hiddenOrphans).toBe(1);
    expect(hidden.rowCount).toBe(2);
    expect(hidden.kinds.has("c")).toBe(false);
  });
});

describe("buildRowGraph colours, sizes, labels and hubs", () => {
  const rows = [
    row("a", { status: "doing", tags: ["b", "a"], pts: 1, deps: ["b"] }),
    row("b", { status: "todo", pts: 9 }),
    row("c", { status: "done", tags: ["a"] }),
    row("d", {}),
  ];

  it("tints rows by their first option, with a legend entry per used option", () => {
    const graph = build(rows);
    expect(graph.tones.get("a")).toBe(CANVAS_TONE_NAMES.indexOf("blue"));
    expect(graph.tones.has("b")).toBe(false); // default colour: neutral
    expect(graph.tones.get("c")).toBe(CANVAS_TONE_NAMES.indexOf("green"));
    expect(graph.colorGroups.map((g) => [g.key, g.count])).toEqual([
      ["todo", 1],
      ["doing", 1],
      ["done", 1],
      ["", 1],
    ]);
    expect(graph.colorGroups[3].label).toBe("No Status");
    // Multi-select: option order, not cell order, decides the colour.
    const byTags = build(rows, { colorBy: "tags" });
    expect(byTags.tones.get("a")).toBe(CANVAS_TONE_NAMES.indexOf("red"));
    expect(build(rows, { colorBy: "" }).tones.size).toBe(0);
  });

  it("maps every option colour to a canvas tone", () => {
    for (const color of ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"] as const) {
      const tone = optionTone(color);
      expect(tone).toBeGreaterThanOrEqual(0);
      expect(toneColor(tone)).toBe(`var(--tone-${color}-fg)`);
    }
    expect(optionTone("default")).toBe(-1);
    expect(toneColor(-1)).toBe("var(--text-muted)");
  });

  it("sizes by connections, uniformly, or by a number", () => {
    expect(build(rows).model.nodes.every((n) => n.radius === undefined)).toBe(true);
    expect(build(rows, { sizeBy: "uniform" }).model.nodes.every((n) => n.radius === SIZE_UNIFORM)).toBe(true);
    const byPoints = new Map(build(rows, { sizeBy: "pts" }).model.nodes.map((n) => [n.id, n.radius]));
    expect(byPoints.get("a")).toBe(SIZE_MIN);
    expect(byPoints.get("b")).toBe(SIZE_MAX);
    expect(byPoints.get("c")).toBe(SIZE_EMPTY);
  });

  it("labels nodes by a property, falling back to the title", () => {
    const labelled = [row("a", { notes: "Alpha note" }, "Task A"), row("b", {}, "Task B")];
    const graph = build(labelled, { label: "notes" });
    expect(graph.model.nodes.map((n) => n.title)).toEqual(["Alpha note", "Task B"]);
    expect(findNodes(graph, "task alpha")).toEqual(["a"]);
    expect(findNodes(graph, "task b")).toEqual(["b"]);
    expect(findNodes(graph, "note")).toEqual(["a"]);
  });

  it("adds a hub per used option when grouping", () => {
    const graph = build(rows, { groupBy: "tags" });
    expect(graph.kinds.get(HUB_PREFIX + "a")).toBe("hub");
    expect(graph.kinds.get(HUB_PREFIX + "b")).toBe("hub");
    expect(graph.hubOption.get(HUB_PREFIX + "a")).toBe("a");
    const hub = graph.model.nodes.find((n) => n.id === HUB_PREFIX + "a")!;
    expect(hub.kind).toBe("folder");
    expect(hub.degree).toBe(2);
    expect(graph.model.links.filter((l) => l.kind === "contains")).toHaveLength(3);
    expect(graph.tones.get(HUB_PREFIX + "a")).toBe(CANVAS_TONE_NAMES.indexOf("red"));
    // Hub lines are not "connections".
    expect(graph.model.linkCount).toBe(1);
  });
});

describe("find and legend helpers", () => {
  it("finds every word, rows before hubs and outside pages, prefix matches first", () => {
    const rows = [row("a", { tags: ["a"], refs: ["x"] }, "Plan alpha"), row("b", {}, "Alpha plan")];
    const graph = build(rows, { groupBy: "tags" }, { lookup: () => ({ title: "Alpha outside", icon: "" }) });
    expect(findNodes(graph, "alpha")).toEqual(["b", "a", HUB_PREFIX + "a", "x"]);
    expect(findNodes(graph, "plan alpha")).toEqual(["a", "b"]);
    expect(findNodes(graph, "  ")).toEqual([]);
  });

  it("rowsWithOption picks a legend entry's rows, '' for rows without one", () => {
    const status = schema.properties.find((p) => p.id === "status")!;
    const rows = [row("a", { status: "doing" }), row("b", {}), row("c", { status: "doing" })];
    expect(rowsWithOption(rows, status, "doing")).toEqual(new Set(["a", "c"]));
    expect(rowsWithOption(rows, status, "")).toEqual(new Set(["b"]));
  });
});

describe("sizeScale and nodeRadius", () => {
  it("scales by square root between the bounds", () => {
    const [low, mid, high, none] = sizeScale([0, 25, 100, undefined]);
    expect(low).toBe(SIZE_MIN);
    expect(high).toBe(SIZE_MAX);
    expect(mid).toBeCloseTo(SIZE_MIN + 0.5 * (SIZE_MAX - SIZE_MIN));
    expect(none).toBe(SIZE_EMPTY);
    const [same] = sizeScale([4, 4]);
    expect(same).toBeGreaterThan(SIZE_MIN);
    expect(same).toBeLessThan(SIZE_MAX);
  });

  it("nodeRadius prefers an explicit radius", () => {
    expect(nodeRadius({ kind: "page", links: 0, degree: 0, radius: 9 })).toBe(9);
    expect(nodeRadius({ kind: "page", links: 4, degree: 4, radius: 0 })).toBeCloseTo(3.6 + 2 * 1.7);
    expect(nodeRadius({ kind: "page", links: 4, degree: 4 })).toBeCloseTo(3.6 + 2 * 1.7);
  });
});

describe("local graph and hiding", () => {
  // a - b - c - d in a chain; a and d share the Alpha tag hub.
  const chain = [row("a", { deps: ["b"], tags: ["a"] }), row("b", { deps: ["c"] }), row("c", { deps: ["d"] }), row("d", { tags: ["a"] })];

  it("localHops walks the edges up to the depth", () => {
    const graph = build(chain, { pageLinks: false });
    expect([...localHops(graph.model, graph.kinds, "a", 1)]).toEqual([["a", 0], ["b", 1]]);
    expect(localHops(graph.model, graph.kinds, "a", 2).get("c")).toBe(2);
    expect(localHops(graph.model, graph.kinds, "a", 2).has("d")).toBe(false);
  });

  it("localHops reaches a group hub but does not walk through it", () => {
    const graph = build(chain, { pageLinks: false, groupBy: "tags" });
    const hub = `${HUB_PREFIX}a`;
    // From a: b and the Alpha hub at one hop, c at two; d only through the hub.
    const hops = localHops(graph.model, graph.kinds, "a", 2);
    expect(hops.get(hub)).toBe(1);
    expect(hops.get("c")).toBe(2);
    expect(hops.get("d")).toBeUndefined();
    // Starting at the hub shows its whole group.
    expect(localHops(graph.model, graph.kinds, hub, 1).has("d")).toBe(true);
  });

  it("narrowModel keeps only the chosen nodes, their edges and whole-graph sizes", () => {
    const graph = build(chain, { pageLinks: false });
    const before = graph.model.nodes.find((n) => n.id === "b");
    const narrow = narrowModel(graph.model, (id) => id !== "c", new Map([["b", 0], ["a", 1]]));
    expect(narrow.nodes.map((n) => n.id).sort()).toEqual(["a", "b", "d"]);
    expect(narrow.links).toHaveLength(1);
    expect(narrow.linkCount).toBe(1);
    expect(narrow.orphanCount).toBe(1);
    expect(narrow.neighbors.get("b")).toEqual(new Set(["a"]));
    const b = narrow.nodes.find((n) => n.id === "b");
    expect(b?.links).toBe(before?.links);
    expect(b?.hops).toBe(0);
    expect(narrow.nodes.find((n) => n.id === "d")?.hops).toBe(-1);
    // The source model is untouched.
    expect(graph.model.nodes.find((n) => n.id === "b")?.hops).toBe(before?.hops);
  });

  it("nodeInDirection picks the closest node roughly that way", () => {
    const at: Record<string, { x: number; y: number }> = { o: { x: 0, y: 0 }, r: { x: 10, y: 1 }, far: { x: 40, y: 0 }, up: { x: 0, y: -10 }, diag: { x: 8, y: 8 } };
    const ids = Object.keys(at);
    const pos = (id: string) => at[id];
    expect(nodeInDirection(ids, "o", { x: 1, y: 0 }, pos)).toBe("r");
    expect(nodeInDirection(ids, "o", { x: 0, y: -1 }, pos)).toBe("up");
    expect(nodeInDirection(ids, "o", { x: 0, y: 1 }, pos)).toBe("diag");
    expect(nodeInDirection(ids, "o", { x: -1, y: 0 }, pos)).toBeUndefined();
    expect(nodeInDirection(ids, "missing", { x: 1, y: 0 }, pos)).toBeUndefined();
  });
});
