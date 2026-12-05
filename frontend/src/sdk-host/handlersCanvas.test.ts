import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../plugins/runtime", () => ({ pluginRuntime: { invoke: vi.fn(), editContributions: vi.fn(), runMenuCommand: vi.fn() } }));

const { CANVAS_HANDLERS } = await import("./handlersCanvas");
const { allHandlers } = await import("./registry");
const { registerCanvasHost } = await import("../components/canvas/canvasBridge");
const { customizations, normalizeCustomizations } = await import("../lib/customizations");
const { contributions, normalizeSet } = await import("../lib/contributions");
const { METHODS, PERMISSIONS } = await import("./spec");
import type { CanvasDoc, CanvasNode } from "../components/canvas/canvasModel";

type Ctx = Parameters<(typeof CANVAS_HANDLERS)[string]>[1];
const assistant = { caller: "assistant" } as Ctx;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const call = async (name: string, params: Record<string, unknown> = {}, ctx: Ctx = assistant): Promise<any> => CANVAS_HANDLERS[name](params, ctx);

const COUNTER = { type: "acme.counter", title: "Counter", html: "<div></div>", width: 200, height: 140, defaultData: { value: 0 } };

function fakeCanvas(pageId = "canvas-1") {
  let doc: CanvasDoc = { type: "canvas", version: 1, nodes: [], edges: [] };
  const steps: CanvasDoc[] = [];
  const revealed: string[][] = [];
  const selected: string[] = [];
  let seq = 0;
  const host = {
    pageId,
    read: () => doc,
    apply: (change: (doc: CanvasDoc) => CanvasDoc) => {
      steps.push(doc);
      doc = change(doc);
    },
    selection: () => selected,
    reveal: (ids: string[]) => revealed.push(ids),
    freeSpot: () => ({ x: 100, y: 50 }),
    makeNode: (type: CanvasNode["type"], at: { x: number; y: number }, extra: Partial<CanvasNode> = {}): CanvasNode => ({ id: `n${++seq}`, type, x: at.x, y: at.y, width: 10, height: 10, ...extra }),
  };
  const unregister = registerCanvasHost(host);
  return { host, steps, revealed, selected, unregister, doc: () => doc };
}

beforeEach(() => {
  customizations.set(normalizeCustomizations({}));
  contributions.retain("plugin", new Set());
  contributions.retain("layer", new Set());
});

describe("canvas SDK", () => {
  it("has a handler and permission for every canvas method", () => {
    const handlers = allHandlers();
    for (const spec of METHODS.filter((m) => m.name.startsWith("canvas."))) expect(handlers[spec.name], spec.name).toBeTypeOf("function");
    expect(PERMISSIONS.some((p) => p.id === "canvas")).toBe(true);
  });

  it("registers, lists and removes card types", async () => {
    const info = await call("canvas.registerCardType", { ...COUNTER, width: 5000 });
    expect(info).toMatchObject({ type: "acme.counter", title: "Counter", width: 2000, height: 140, resizable: true, keepRatio: false, owner: { kind: "layer", id: "assistant" } });
    expect(contributions.current().cardTypeMap.get("acme.counter")?.html).toBe("<div></div>");
    expect((await call("canvas.listCardTypes")).map((item: { type: string }) => item.type)).toEqual(["acme.counter"]);
    await expect(call("canvas.registerCardType", { ...COUNTER, type: "Bad Id" })).rejects.toThrow(/lowercase/);
    await call("canvas.unregisterCardType", { type: "acme.counter" });
    expect(contributions.current().cardTypes).toEqual([]);
    await expect(call("canvas.unregisterCardType", { type: "acme.counter" })).rejects.toThrow(/No card type/);
  });

  it("normalizes stored card types", () => {
    const set = normalizeSet({ cardTypes: [COUNTER, { type: "x" }, { ...COUNTER, title: "Dup" }] });
    expect(set.cardTypes).toEqual([{ type: "acme.counter", title: "Counter", html: "<div></div>", width: 200, height: 140, defaultData: { value: 0 } }]);
  });

  it("explains that no canvas is open", async () => {
    await expect(call("canvas.read")).rejects.toThrow(/No canvas is open/);
  });

  it("adds, changes, connects and removes cards as undo steps", async () => {
    const canvas = fakeCanvas();
    try {
      await call("canvas.registerCardType", COUNTER);
      const ids = await call("canvas.addCards", {
        cards: [
          { type: "note", text: "Idea", color: "yellow" },
          { type: "custom", cardType: "acme.counter" },
          { type: "text", text: "Placed", x: 0, y: 0, width: 300, height: 80 },
        ],
        select: true,
      });
      expect(ids).toHaveLength(3);
      expect(canvas.steps).toHaveLength(1);
      expect(canvas.revealed).toEqual([ids]);
      const [note, counter, text] = canvas.doc().nodes;
      expect(note).toMatchObject({ type: "note", text: "Idea", color: "yellow", x: 100, y: 50 });
      expect(counter).toMatchObject({ type: "custom", cardType: "acme.counter", data: { value: 0 }, width: 200, height: 140 });
      expect(counter.x).toBeGreaterThan(note.x);
      expect(text).toMatchObject({ x: 0, y: 0, width: 300, height: 80 });

      await expect(call("canvas.addCards", { cards: [{ type: "custom", cardType: "nope" }] })).rejects.toThrow(/no card type "nope"/);
      await expect(call("canvas.addCards", { cards: [{ type: "note", color: "chartreuse" }] })).rejects.toThrow(/not a card color/);
      await expect(call("canvas.addCards", { cards: [{ type: "note", x: 5 }] })).rejects.toThrow(/both x and y/);

      await call("canvas.updateCard", { id: counter.id, patch: { data: { value: 3 }, x: 10 } });
      expect(canvas.doc().nodes[1]).toMatchObject({ data: { value: 3 }, x: 10 });
      await call("canvas.updateCard", { id: note.id, patch: { color: "", text: "Changed" } });
      expect(canvas.doc().nodes[0].color).toBeUndefined();
      expect(canvas.doc().nodes[0].text).toBe("Changed");
      await expect(call("canvas.updateCard", { id: note.id, patch: { data: { a: 1 } } })).rejects.toThrow(/only custom cards have data/);
      await expect(call("canvas.updateCard", { id: "missing", patch: { x: 1 } })).rejects.toThrow(/No card "missing"/);

      const link = await call("canvas.connect", { from: note.id, to: counter.id, label: "counts" });
      const read = await call("canvas.read");
      expect(read).toMatchObject({ pageId: "canvas-1", links: [{ id: link, from: note.id, to: counter.id, label: "counts" }] });
      expect(read.cards).toHaveLength(3);

      await call("canvas.removeCards", { ids: [note.id] });
      expect(canvas.doc().nodes.map((node) => node.id)).toEqual([counter.id, text.id]);
      expect(canvas.doc().edges).toEqual([]);
      await expect(call("canvas.removeCards", { ids: ["gone"] })).rejects.toThrow(/Not on/);
    } finally {
      canvas.unregister();
    }
  });

  it("builds a mind map in one step, grows existing cards and reports the selection", async () => {
    const canvas = fakeCanvas();
    try {
      const [idea] = await call("canvas.addCards", { cards: [{ type: "note", text: "Idea" }] });
      canvas.selected.push(idea, "gone");
      expect((await call("canvas.read", {})).selected).toEqual([idea]);
      const steps = canvas.steps.length;
      const result = await call("canvas.build", {
        layout: "mindmap",
        cards: [
          { key: "root", kind: "card", text: "## Launch" },
          { key: "a", text: "Beta list", parent: "root", color: "#ff8800" },
          { key: "b", kind: "todo", text: "Write post\nRecord demo", parent: "root" },
          { key: "c", text: "More on the idea", parent: idea },
        ],
        updates: [{ id: idea, text: "Big idea" }],
      });
      expect(canvas.steps.length).toBe(steps + 1);
      expect(result).toMatchObject({ added: 4, updated: 1, linked: 3 });
      const doc = canvas.doc();
      expect(doc.nodes.find((n) => n.id === result.ids.a)?.color).toBe("#ff8800");
      expect(doc.nodes.find((n) => n.id === result.ids.b)?.text).toBe("- [ ] Write post\n- [ ] Record demo");
      expect(doc.nodes.find((n) => n.id === idea)?.text).toBe("Big idea");
      expect(doc.edges.some((e) => e.fromNode === idea && e.toNode === result.ids.c)).toBe(true);
      expect(canvas.revealed[canvas.revealed.length - 1]).toEqual(expect.arrayContaining([result.ids.root, idea]));
      await expect(call("canvas.build", { updates: [{ id: "nope", text: "x" }] })).rejects.toThrow(/nope/);
      await expect(call("canvas.build", {})).rejects.toThrow(/Nothing to build/);
    } finally {
      canvas.unregister();
    }
  });
});
