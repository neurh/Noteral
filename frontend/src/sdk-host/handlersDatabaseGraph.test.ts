import { describe, expect, it, vi } from "vitest";
import type { DatabaseSchema } from "../lib/database";

vi.mock("../plugins/runtime", () => ({ pluginRuntime: { invoke: vi.fn(), editContributions: vi.fn(), runMenuCommand: vi.fn() } }));

const { graphInfo, patchGraph } = await import("./handlersDatabase");
const { METHODS } = await import("./spec");

const schema = {
  version: 1,
  titleName: "Name",
  views: [],
  properties: [
    { id: "st", name: "Status", type: "status", options: [{ id: "a", name: "Open", color: "blue", group: "todo" }] },
    { id: "rel", name: "Blocks", type: "relation", relation: { databaseId: "db" } },
    { id: "pts", name: "Points", type: "number" },
    { id: "txt", name: "Notes", type: "text" },
  ],
} as DatabaseSchema;

describe("graph view SDK settings", () => {
  it("accepts graph as a view type with a graph patch", () => {
    const addView = METHODS.find((m) => m.name === "databases.addView")!;
    const props = (addView.params as { properties: Record<string, { enum?: string[]; properties?: Record<string, unknown> }> }).properties;
    expect(props.type.enum).toContain("graph");
    expect(Object.keys(props.graph.properties ?? {})).toEqual(expect.arrayContaining(["relations", "colorBy", "sizeBy", "groupBy", "orphans"]));
  });

  it("resolves property names to ids and back", () => {
    const graph = patchGraph(schema, {}, { relations: ["Blocks"], colorBy: "Status", sizeBy: "Points", label: "Notes", spacing: 7, arrows: true });
    expect(graph).toEqual({ relations: ["rel"], colorBy: "st", sizeBy: "pts", label: "txt", spacing: 2, arrows: true });
    expect(graphInfo(schema, graph)).toEqual({ relations: ["Blocks"], colorBy: "Status", sizeBy: "Points", label: "Notes", spacing: 2, arrows: true });
    expect(patchGraph(schema, graph, { colorBy: "", sizeBy: "uniform" })).toMatchObject({ colorBy: "", sizeBy: "uniform" });
  });

  it("rejects properties of the wrong type with a clear message", () => {
    expect(() => patchGraph(schema, {}, { colorBy: "Notes" })).toThrow(/select, multi-select or status/);
    expect(() => patchGraph(schema, {}, { relations: ["Points"] })).toThrow(/relation properties/);
    expect(() => patchGraph(schema, {}, { sizeBy: "Notes" })).toThrow(/number property/);
    expect(() => patchGraph(schema, {}, { groupBy: "Nope" })).toThrow(/Unknown property "Nope"/);
  });
});
