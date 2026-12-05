import { describe, expect, it } from "vitest";
import {
  History,
  alignNodes,
  bestSides,
  canvasStats,
  canvasToMarkdown,
  clipOf,
  distributeNodes,
  edgeGeometry,
  findNodes,
  fitRect,
  fromJsonCanvas,
  groupAround,
  groupContents,
  parseCanvas,
  placeClip,
  readingOrder,
  removeItems,
  replaceInCanvas,
  serializeCanvas,
  simplifyStroke,
  snapToOthers,
  strokeNode,
  taskProgress,
  toggleTask,
  toJsonCanvas,
  urlIn,
  withGroupContents,
  zoomAt,
  type CanvasDoc,
} from "./canvasModel";

const doc = (): CanvasDoc =>
  parseCanvas(
    JSON.stringify({
      type: "canvas",
      nodes: [
        { id: "g", type: "group", x: -20, y: -20, width: 600, height: 300, label: "Sprint" },
        { id: "a", type: "text", x: 0, y: 0, width: 200, height: 100, text: "# Goals\nShip the canvas" },
        { id: "b", type: "note", x: 300, y: 10, width: 200, height: 100, text: "Polish", color: "yellow" },
        { id: "c", type: "page", x: 0, y: 400, width: 300, height: 200, pageId: "pg_1" },
      ],
      edges: [
        { id: "e1", fromNode: "a", toNode: "b", label: "then" },
        { id: "bad", fromNode: "a", toNode: "missing" },
      ],
    }),
  );

describe("parseCanvas", () => {
  it("keeps valid nodes, drops dangling edges and junk", () => {
    const d = doc();
    expect(d.nodes.map((n) => n.id)).toEqual(["g", "a", "b", "c"]);
    expect(d.edges.map((e) => e.id)).toEqual(["e1"]);
    expect(parseCanvas("[]").nodes).toEqual([]);
    expect(parseCanvas("not json").nodes).toEqual([]);
    expect(parseCanvas(JSON.stringify({ nodes: [{ id: "x", type: "bogus" }, { type: "text" }] })).nodes).toEqual([]);
  });

  it("round-trips through serializeCanvas", () => {
    const d = doc();
    expect(parseCanvas(serializeCanvas(d))).toEqual(d);
  });
});

describe("geometry", () => {
  it("connects facing sides", () => {
    expect(bestSides({ x: 0, y: 0, width: 100, height: 100 }, { x: 300, y: 0, width: 100, height: 100 })).toEqual(["right", "left"]);
    expect(bestSides({ x: 0, y: 0, width: 100, height: 100 }, { x: 0, y: -400, width: 100, height: 100 })).toEqual(["top", "bottom"]);
    const g = edgeGeometry({ id: "e", fromNode: "a", toNode: "b" }, { x: 0, y: 0, width: 100, height: 100 }, { x: 300, y: 0, width: 100, height: 100 });
    expect(g.start).toEqual({ x: 100, y: 50 });
    expect(g.end).toEqual({ x: 300, y: 50 });
    expect(g.mid.x).toBeCloseTo(200);
    expect(Math.abs(g.endAngle)).toBeCloseTo(0);
  });

  it("zooms about a point and fits a rect", () => {
    const v = zoomAt({ x: 0, y: 0, zoom: 1 }, 2, { x: 100, y: 100 });
    expect(v).toEqual({ x: -100, y: -100, zoom: 2 });
    const fit = fitRect({ x: 0, y: 0, width: 1000, height: 500 }, { width: 600, height: 400 }, 50);
    expect(fit.zoom).toBeCloseTo(0.5);
    expect(fit.x).toBeCloseTo(50);
  });

  it("snaps to the nearest edge or center and reports a guide", () => {
    const r = snapToOthers({ x: 103, y: 500, width: 100, height: 50 }, [{ x: 100, y: 0, width: 100, height: 50 }], 6);
    expect(r.dx).toBe(-3);
    expect(r.dy).toBe(0);
    expect(r.guides[0]).toMatchObject({ axis: "x", at: 100 });
  });
});

describe("editing", () => {
  it("finds group contents and moves them with it", () => {
    const d = doc();
    expect(groupContents(d, "g").sort()).toEqual(["a", "b"]);
    expect([...withGroupContents(d, ["g"])].sort()).toEqual(["a", "b", "g"]);
  });

  it("aligns and distributes", () => {
    const d = doc();
    const aligned = alignNodes(d, ["a", "b", "c"], "left");
    expect(aligned.nodes.filter((n) => n.id !== "g").every((n) => n.x === 0)).toBe(true);
    const three = parseCanvas(
      JSON.stringify({
        nodes: [
          { id: "1", type: "text", x: 0, y: 0, width: 100, height: 10 },
          { id: "2", type: "text", x: 150, y: 0, width: 100, height: 10 },
          { id: "3", type: "text", x: 500, y: 0, width: 100, height: 10 },
        ],
      }),
    );
    expect(distributeNodes(three, ["1", "2", "3"], "x").nodes.map((n) => n.x)).toEqual([0, 250, 500]);
  });

  it("removes nodes with their edges", () => {
    const d = removeItems(doc(), ["b"]);
    expect(d.nodes.map((n) => n.id)).toEqual(["g", "a", "c"]);
    expect(d.edges).toEqual([]);
  });

  it("copies with fresh ids and remapped edges", () => {
    const clip = placeClip(clipOf(doc(), ["g"]), { x: 10, y: 10 });
    expect(clip.nodes).toHaveLength(3);
    expect(clip.nodes.some((n) => ["g", "a", "b"].includes(n.id))).toBe(false);
    const ids = new Set(clip.nodes.map((n) => n.id));
    expect(clip.edges).toHaveLength(1);
    expect(ids.has(clip.edges[0].fromNode) && ids.has(clip.edges[0].toNode)).toBe(true);
    expect(clip.nodes[0].x).toBe(-10);
  });

  it("frames a selection in a group behind it", () => {
    const result = groupAround(doc(), ["c"], "Pages")!;
    expect(result.doc.nodes[0].id).toBe(result.id);
    expect(groupContents(result.doc, result.id)).toEqual(["c"]);
  });
});

describe("text", () => {
  const titleOf = (id: string) => (id === "pg_1" ? "Roadmap" : "");

  it("counts words and builds an outline", () => {
    const stats = canvasStats(doc(), titleOf);
    expect(stats.wordCount).toBe(8); // Sprint Goals Ship the canvas Polish Roadmap then
    expect(stats.blockCount).toBe(4);
    expect(stats.outline).toEqual([
      { id: "g", text: "Sprint", level: 1 },
      { id: "a", text: "Goals", level: 2 },
    ]);
  });

  it("exports Markdown with connections", () => {
    const md = canvasToMarkdown(doc(), titleOf);
    expect(md).toContain("## Sprint");
    expect(md).toContain("[Roadmap](noteral://page/pg_1)");
    expect(md).toContain("- Goals → Polish (then)");
  });

  it("finds and replaces", () => {
    expect(findNodes(doc(), "polish")).toEqual(["b"]);
    expect(findNodes(doc(), "roadmap", titleOf)).toEqual(["c"]);
    const { doc: next, count } = replaceInCanvas(doc(), "canvas", "board");
    expect(count).toBe(1);
    expect(next.nodes.find((n) => n.id === "a")?.text).toBe("# Goals\nShip the board");
  });

  it("orders cards in rows", () => {
    const order = readingOrder([
      { id: "r", x: 300, y: 10, width: 100, height: 100 },
      { id: "l", x: 0, y: 0, width: 100, height: 100 },
      { id: "below", x: 0, y: 200, width: 100, height: 100 },
    ]);
    expect(order.map((n) => n.id)).toEqual(["l", "r", "below"]);
  });
});

describe("JSON Canvas", () => {
  it("exports and imports", () => {
    const out = JSON.parse(toJsonCanvas(doc(), () => "Roadmap"));
    expect(out.nodes.find((n: { id: string }) => n.id === "c")).toMatchObject({ type: "file", file: "Roadmap.md" });
    const back = fromJsonCanvas(JSON.stringify({ nodes: [{ id: "x", type: "text", text: "hi", x: 1, y: 2, width: 3, height: 4, color: "4" }], edges: [] }))!;
    expect(back.nodes[0]).toMatchObject({ type: "text", text: "hi", color: "green" });
    expect(fromJsonCanvas("{}")).toBeNull();
  });
});

describe("strokes and history", () => {
  it("simplifies straight runs and fits a node", () => {
    const pts: [number, number][] = Array.from({ length: 50 }, (_, i) => [i, i]);
    expect(simplifyStroke(pts)).toHaveLength(2);
    const node = strokeNode([[10, 10], [50, 30]], 2)!;
    expect(node).toMatchObject({ type: "draw", x: 8, y: 8, width: 44, height: 24 });
    expect(node.points).toEqual([[2, 2], [42, 22]]);
  });

  it("undoes and redoes", () => {
    const h = new History();
    h.push("a");
    h.push("b");
    expect(h.undo("c")).toBe("b");
    expect(h.undo("b")).toBe("a");
    expect(h.undo("a")).toBeNull();
    expect(h.redo("a")).toBe("b");
  });

  it("discards a change that came to nothing", () => {
    const h = new History();
    h.push("a");
    h.push("b");
    h.discard("x");
    expect(h.canUndo).toBe(true);
    h.discard("b");
    expect(h.undo("a")).toBe("a");
    expect(h.canUndo).toBe(false);
  });

  it("recognizes pasted links", () => {
    expect(urlIn(" https://example.com/x ")).toBe("https://example.com/x");
    expect(urlIn("see https://example.com")).toBeNull();
  });
});

describe("tasks", () => {
  it("ticks the nth task and skips code blocks", () => {
    const text = "**To do**\n- [ ] one\n```\n- [ ] not a task\n```\n- [x] two\n  * [ ] three";
    expect(toggleTask(text, 0)).toBe(text.replace("- [ ] one", "- [x] one"));
    expect(toggleTask(text, 1)).toBe(text.replace("- [x] two", "- [ ] two"));
    expect(toggleTask(text, 2)).toBe(text.replace("* [ ] three", "* [x] three"));
    expect(toggleTask(text, 3)).toBeNull();
    expect(taskProgress(text)).toEqual({ done: 1, total: 3 });
  });

  it("keeps icon stickers through parse", () => {
    const doc = parseCanvas(JSON.stringify({ nodes: [{ id: "a", type: "icon", x: 0, y: 0, width: 96, height: 96, icon: "emoji:🚀", label: "Launch" }], edges: [] }));
    expect(doc.nodes[0]).toMatchObject({ type: "icon", icon: "emoji:🚀", label: "Launch" });
    expect(canvasToMarkdown(doc)).toContain("🚀 Launch");
  });
});
