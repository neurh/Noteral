import { beforeEach, describe, expect, it, vi } from "vitest";

let stored = "";
const saveCanvasTemplates = vi.fn(async (json: string) => {
  stored = json;
});
vi.mock("../../lib/api", () => ({ api: { getCanvasTemplates: async () => stored, saveCanvasTemplates: (json: string) => saveCanvasTemplates(json) } }));
vi.mock("../../plugins/runtime", () => ({ pluginRuntime: { invoke: vi.fn(), editContributions: vi.fn(), runMenuCommand: vi.fn() } }));

const { userTemplates, templateEntries, findTemplate, parseTemplatesDoc, normalizeTemplateCards, loadUserTemplates } = await import("./canvasUserTemplates");
const { CANVAS_HANDLERS } = await import("../../sdk-host/handlersCanvas");
const { registerCanvasHost } = await import("./canvasBridge");
const { TEMPLATES } = await import("./canvasTemplates");
import type { CanvasDoc, CanvasNode } from "./canvasModel";

type Ctx = Parameters<(typeof CANVAS_HANDLERS)[string]>[1];
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const call = async (name: string, params: Record<string, unknown> = {}, ctx = { caller: "assistant" } as Ctx): Promise<any> => CANVAS_HANDLERS[name](params, ctx);

const note = (id: string, x: number, y: number, text = id): CanvasNode => ({ id, type: "note", x, y, width: 200, height: 120, text });

beforeEach(async () => {
  await loadUserTemplates();
  for (const t of [...userTemplates.get().templates]) await userTemplates.remove(t.id);
  await userTemplates.restoreBuiltIns();
  saveCanvasTemplates.mockClear();
});

describe("user canvas templates", () => {
  it("normalizes cards to the origin and drops locks and dangling lines", () => {
    const { nodes, edges } = normalizeTemplateCards(
      [{ ...note("a", 300, 500), locked: true }, note("b", 600, 520)],
      [
        { id: "e1", fromNode: "a", toNode: "b" },
        { id: "e2", fromNode: "a", toNode: "gone" },
      ],
    );
    expect(nodes.map((n) => [n.x, n.y])).toEqual([
      [0, 0],
      [300, 20],
    ]);
    expect(nodes[0].locked).toBeUndefined();
    expect(edges.map((e) => e.id)).toEqual(["e1"]);
  });

  it("saves, renames and deletes templates, persisting each change", async () => {
    const id = await userTemplates.save({ name: "  Retro  ", description: "Went well / to improve", nodes: [note("a", 40, 40), note("b", 300, 40)], edges: [] });
    expect(id).toMatch(/^t[a-z0-9]+$/);
    expect(saveCanvasTemplates).toHaveBeenCalledTimes(1);
    expect(parseTemplatesDoc(stored).templates[0]).toMatchObject({ id, name: "Retro", description: "Went well / to improve", source: "user" });
    expect(findTemplate(id)?.build().nodes).toHaveLength(2);

    await userTemplates.rename(id, "Sprint retro");
    expect(userTemplates.get().templates[0].name).toBe("Sprint retro");

    expect(await userTemplates.remove(id)).toBe(true);
    expect(userTemplates.get().templates).toEqual([]);
    expect(await userTemplates.remove(id)).toBe(false);
  });

  it("hides built-in templates and brings them back", async () => {
    const first = TEMPLATES[0].id;
    expect(await userTemplates.remove(first)).toBe(true);
    expect(templateEntries().some((t) => t.id === first)).toBe(false);
    expect(findTemplate(first)).not.toBeNull();
    await userTemplates.restoreBuiltIns();
    expect(templateEntries().some((t) => t.id === first)).toBe(true);
  });

  it("rejects templates without a name or cards", async () => {
    await expect(userTemplates.save({ name: " ", nodes: [note("a", 0, 0)], edges: [] })).rejects.toThrow(/name/);
    await expect(userTemplates.save({ name: "Empty", nodes: [], edges: [] })).rejects.toThrow(/card/);
  });

  it("ignores broken files", () => {
    expect(parseTemplatesDoc("not json")).toEqual({ version: 1, templates: [], hidden: [] });
    const doc = parseTemplatesDoc(JSON.stringify({ templates: [{ id: "x", name: "No cards", nodes: [] }, { id: "ok", name: "Ok", nodes: [note("a", 5, 5)] }], hidden: ["nope", TEMPLATES[0].id] }));
    expect(doc.templates.map((t) => t.id)).toEqual(["ok"]);
    expect(doc.hidden).toEqual([TEMPLATES[0].id]);
  });
});

describe("canvas template SDK", () => {
  it("lets the assistant make, list, insert and remove a template", async () => {
    const id: string = await call("canvas.saveTemplate", {
      name: "Decision",
      description: "Options and a call",
      layout: "columns",
      cards: [
        { text: "Option A", group: "Options" },
        { text: "Option B", group: "Options" },
        { text: "Decision", group: "Outcome" },
      ],
    });
    const saved = userTemplates.get().templates.find((t) => t.id === id)!;
    expect(saved.source).toBe("assistant");
    expect(saved.nodes.length).toBeGreaterThanOrEqual(3);

    const list = await call("canvas.listTemplates");
    expect(list.find((t: { id: string }) => t.id === id)).toMatchObject({ name: "Decision", builtIn: false, source: "assistant" });
    expect(list.some((t: { builtIn: boolean }) => t.builtIn)).toBe(true);

    const inserted: string[][] = [];
    const doc: CanvasDoc = { type: "canvas", version: 1, nodes: [], edges: [] };
    const unregister = registerCanvasHost({
      pageId: "c1",
      read: () => doc,
      apply: () => {},
      selection: () => [],
      reveal: () => {},
      freeSpot: () => ({ x: 0, y: 0 }),
      makeNode: (type, at, extra = {}) => ({ id: "n", type, x: at.x, y: at.y, width: 10, height: 10, ...extra }),
      insertTemplate: async (tid) => {
        inserted.push([tid]);
        return ["x1"];
      },
    });
    expect(await call("canvas.insertTemplate", { template: id })).toEqual(["x1"]);
    expect(inserted).toEqual([[id]]);
    await expect(call("canvas.insertTemplate", { template: "missing" })).rejects.toThrow(/No template/);
    unregister();

    await call("canvas.removeTemplate", { template: id });
    expect(userTemplates.get().templates.some((t) => t.id === id)).toBe(false);
    await expect(call("canvas.removeTemplate", { template: id })).rejects.toThrow(/No template/);
  });

  it("saves the selected cards of the open canvas", async () => {
    const doc: CanvasDoc = { type: "canvas", version: 1, nodes: [note("a", 100, 100), note("b", 400, 100), note("c", 900, 900)], edges: [{ id: "e", fromNode: "a", toNode: "b" }] };
    const unregister = registerCanvasHost({
      pageId: "c2",
      read: () => doc,
      apply: () => {},
      selection: () => ["a", "b"],
      reveal: () => {},
      freeSpot: () => ({ x: 0, y: 0 }),
      makeNode: (type, at, extra = {}) => ({ id: "n", type, x: at.x, y: at.y, width: 10, height: 10, ...extra }),
    });
    const id: string = await call("canvas.saveTemplate", { name: "Pair" });
    const saved = userTemplates.get().templates.find((t) => t.id === id)!;
    expect(saved.nodes.map((n) => n.text).sort()).toEqual(["a", "b"]);
    expect(saved.edges).toHaveLength(1);
    expect(saved.nodes.find((n) => n.text === "a")).toMatchObject({ x: 0, y: 0 });
    unregister();
  });
});

describe("shape kinds over the SDK", () => {
  it("adds, reads and changes a shape's outline, and canvas.build picks shapes", async () => {
    let doc: CanvasDoc = { type: "canvas", version: 1, nodes: [], edges: [] };
    let seq = 0;
    const unregister = registerCanvasHost({
      pageId: "c3",
      read: () => doc,
      apply: (change) => {
        doc = change(doc);
      },
      selection: () => [],
      reveal: () => {},
      freeSpot: () => ({ x: 0, y: 0 }),
      makeNode: (type, at, extra = {}) => ({ id: `s${++seq}`, type, x: at.x, y: at.y, width: 10, height: 10, ...extra }),
    });
    const [id] = await call("canvas.addCards", { cards: [{ type: "shape", shape: "cylinder", text: "DB" }] });
    expect(doc.nodes[0].shape).toBe("cylinder");
    await expect(call("canvas.addCards", { cards: [{ type: "note", shape: "diamond", text: "x" }] })).rejects.toThrow(/only for shape/);
    await expect(call("canvas.addCards", { cards: [{ type: "shape", shape: "star", text: "x" }] })).rejects.toThrow(/must be one of/);
    await call("canvas.updateCard", { id, patch: { shape: "diamond" } });
    const read = await call("canvas.read");
    expect(read.cards.find((c: { id: string }) => c.id === id).shape).toBe("diamond");
    unregister();

    const { planFrom } = await import("./canvasAi");
    const plan = planFrom({ layout: "flow", cards: [{ key: "a", text: "Start", shape: "ellipse" }, { key: "b", kind: "shape", text: "Step" }] })!;
    expect(plan.cards.map((c) => [c.kind, c.shape])).toEqual([
      ["shape", "ellipse"],
      ["shape", undefined],
    ]);
  });
});
