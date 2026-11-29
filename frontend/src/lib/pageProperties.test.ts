import { describe, expect, it } from "vitest";
import { pagePropertySchema, pagePropertyValues, withPageSchema, withPageValues } from "./pageProperties";
import type { Property } from "./database";

const status: Property = { id: "p1", name: "Status", type: "text" };
const due: Property = { id: "p2", name: "Due", type: "date" };

describe("page properties", () => {
  it("reads nothing from an empty page", () => {
    expect(pagePropertySchema("").properties).toEqual([]);
    expect(pagePropertyValues("")).toEqual({});
  });

  it("round-trips the schema and values", () => {
    let raw = withPageSchema("", { ...pagePropertySchema(""), properties: [status, due] });
    raw = withPageValues(raw, { p1: "Draft", p2: "2026-11-27" });
    expect(pagePropertySchema(raw).properties.map((p) => p.name)).toEqual(["Status", "Due"]);
    expect(pagePropertyValues(raw)).toEqual({ p1: "Draft", p2: "2026-11-27" });
  });

  it("drops the values of a removed property", () => {
    let raw = withPageSchema("", { ...pagePropertySchema(""), properties: [status, due] });
    raw = withPageValues(raw, { p1: "Draft", p2: "2026-11-27" });
    raw = withPageSchema(raw, { ...pagePropertySchema(raw), properties: [status] });
    expect(pagePropertyValues(raw)).toEqual({ p1: "Draft" });
  });

  it("keeps empty values out and leaves unknown keys alone", () => {
    const raw = withPageValues(JSON.stringify({ extra: 1, properties: [status] }), { p1: "", p2: [] });
    const parsed = JSON.parse(raw);
    expect(parsed.values).toBeUndefined();
    expect(parsed.extra).toBe(1);
  });

  it("becomes empty again when everything is removed", () => {
    const raw = withPageSchema(withPageSchema("", { ...pagePropertySchema(""), properties: [status] }), { ...pagePropertySchema(""), properties: [] });
    expect(pagePropertySchema(raw).properties).toEqual([]);
  });
});
