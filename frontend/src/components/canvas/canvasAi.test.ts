import { describe, expect, it } from "vitest";
import { applyPlan, fitHeight, planFrom, planSummary } from "./canvasAi";
import { emptyCanvas, intersects, rectOf, type CanvasDoc } from "./canvasModel";

const spot = { freeSpot: () => ({ x: 1000, y: 1000 }) };

function board(): CanvasDoc {
  return {
    ...emptyCanvas(),
    nodes: [
      { id: "a", type: "note", x: 0, y: 0, width: 200, height: 130, text: "Faster onboarding", color: "yellow" },
      { id: "b", type: "text", x: 260, y: 0, width: 260, height: 120, text: "# Pricing\nToo many tiers" },
      { id: "c", type: "note", x: 0, y: 200, width: 200, height: 130, text: "Dark mode", locked: true },
    ],
    edges: [{ id: "e1", fromNode: "a", toNode: "b", label: "affects" }],
  };
}

describe("planFrom", () => {
  it("reads a plan and drops what it can't use", () => {
    const plan = planFrom({ layout: "mindmap", cards: [{ key: "r", kind: "card", text: "Root" }, { key: "x", kind: "sticky", text: "Idea", color: "Blue", parent: "r" }, { kind: "note", text: "" }] });
    expect(plan?.layout).toBe("mindmap");
    expect(plan?.cards).toHaveLength(2);
    expect(plan?.cards[1]).toMatchObject({ kind: "note", color: "blue", parent: "r" });
  });

  it("rejects empty plans", () => {
    expect(planFrom("nope")).toBeNull();
    expect(planFrom({})).toBeNull();
  });
});

describe("applyPlan", () => {
  it("builds a mind map that hangs together and sits in free space", () => {
    const doc = board();
        const kids = ["One", "Two", "Three", "Four", "Five"].map((t, i) => ({ key: `k${i}`, kind: "note", text: t, parent: "root" }));
    const plan = planFrom(({ layout: "mindmap", cards: [{ key: "root", kind: "card", text: "Topic" }, ...kids] }))!;
    const result = applyPlan(doc, plan, spot)!;
    expect(result.added).toBe(6);
    expect(result.linked).toBe(5);
    const fresh = result.doc.nodes.slice(3);
    for (let i = 0; i < fresh.length; i++) for (let j = i + 1; j < fresh.length; j++) expect(intersects(rectOf(fresh[i]), rectOf(fresh[j]))).toBe(false);
    const root = fresh.find((n) => n.text === "Topic")!;
    expect(fresh.some((n) => n.x < root.x) && fresh.some((n) => n.x > root.x)).toBe(true);
    expect(Math.min(...fresh.map((n) => n.x))).toBe(1000);
  });

  it("grows ideas out of an existing card and rewrites unlocked text only", () => {
    const doc = board();
    const a = "a";
    const c = "c";
    const plan = planFrom(({ cards: [{ key: "n1", text: "Checklist", parent: a }], updates: [{ id: a, text: "Much faster onboarding" }, { id: c, text: "nope" }] }))!;
    const result = applyPlan(doc, plan, spot)!;
    const child = result.doc.nodes.find((n) => n.text === "Checklist")!;
    expect(child.x).toBeGreaterThan(200);
    expect(result.doc.edges.some((e) => e.fromNode === "a" && e.toNode === child.id)).toBe(true);
    expect(result.doc.nodes.find((n) => n.id === "a")!.text).toBe("Much faster onboarding");
    expect(result.doc.nodes.find((n) => n.id === "c")!.text).toBe("Dark mode");
    expect(result.updated).toBe(1);
  });

  it("frames existing cards into groups side by side", () => {
    const doc = board();
    const id = (x: string) => x;
    const plan = planFrom(({ groups: [{ label: "Product", cards: [id("a"), id("c")] }, { label: "Business", cards: [id("b"), id("a")] }] }))!;
    const result = applyPlan(doc, plan, spot)!;
    const frames = result.doc.nodes.filter((n) => n.type === "group");
    expect(frames.map((f) => f.label)).toEqual(["Product", "Business"]);
    expect(intersects(rectOf(frames[0]), rectOf(frames[1]))).toBe(false);
    for (const card of ["a", "c"]) {
      const n = result.doc.nodes.find((x) => x.id === card)!;
      expect(n.x).toBeGreaterThanOrEqual(frames[0].x);
      expect(n.x + n.width).toBeLessThanOrEqual(frames[0].x + frames[0].width);
    }
  });

  it("lays out columns with a frame per column and turns todo lines into tasks", () => {
    const plan = planFrom(({ layout: "columns", cards: [{ key: "1", kind: "todo", text: "Write spec\nShip", group: "To do" }, { key: "2", kind: "note", text: "Login", group: "Done" }] }))!;
    const result = applyPlan(emptyCanvas(), plan, spot)!;
    const frames = result.doc.nodes.filter((n) => n.type === "group");
    expect(frames.map((f) => f.label)).toEqual(["To do", "Done"]);
    expect(result.doc.nodes.find((n) => n.type === "text")!.text).toBe("- [ ] Write spec\n- [ ] Ship");
  });

  it("links a timeline in order and ignores unknown ids", () => {
    const plan = planFrom(({ layout: "timeline", cards: [{ key: "q1", text: "Q1" }, { key: "q2", text: "Q2" }, { key: "q3", text: "Q3" }], links: [{ from: "zz", to: "q1" }] }))!;
    const result = applyPlan(emptyCanvas(), plan, spot)!;
    expect(result.linked).toBe(2);
    expect(result.skipped).toEqual(["zz"]);
    expect(Object.keys(result.ids)).toEqual(["q1", "q2", "q3"]);
    expect(planSummary(result)).toBe("3 cards added · 2 links");
  });

  it("returns null when nothing applies", () => {
    const doc = board();
    const plan = planFrom(({ updates: [{ id: "c99", text: "x" }] }))!;
    expect(applyPlan(doc, plan, spot)).toBeNull();
  });
});

it("fits heights to text", () => {
  expect(fitHeight("note", "short")).toBe(130);
  expect(fitHeight("card", "line\n".repeat(20))).toBeGreaterThan(400);
});
