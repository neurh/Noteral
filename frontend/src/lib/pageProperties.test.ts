import { describe, expect, it } from "vitest";
import { isPageReadOnly, pageAliases, pagePropertySchema, pagePropertyValues, withPageAliases, withPageReadOnly, withPageSchema, withPageValues } from "./pageProperties";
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

  describe("read-only lock", () => {
    it("round-trips and leaves an empty page empty", () => {
      expect(isPageReadOnly("")).toBe(false);
      expect(isPageReadOnly("not json")).toBe(false);
      const locked = withPageReadOnly("", true);
      expect(isPageReadOnly(locked)).toBe(true);
      expect(withPageReadOnly(locked, false)).toBe("");
      expect(isPageReadOnly(JSON.stringify({ readOnly: "yes" }))).toBe(false);
    });

    it("keeps properties, values and the property lock", () => {
      const withProps = withPageValues(withPageSchema("", { ...pagePropertySchema(""), properties: [status, due], locked: true }), { p1: "Draft" });
      const locked = withPageReadOnly(withProps, true);
      expect(pagePropertySchema(locked).properties.map((p) => p.id)).toEqual(["p1", "p2"]);
      expect(pagePropertySchema(locked).locked).toBe(true);
      expect(pagePropertyValues(locked)).toEqual({ p1: "Draft" });
      const unlocked = withPageReadOnly(locked, false);
      expect(isPageReadOnly(unlocked)).toBe(false);
      expect(pagePropertySchema(unlocked).locked).toBe(true);
      expect(pagePropertyValues(unlocked)).toEqual({ p1: "Draft" });
    });

    it("survives property and value edits", () => {
      const locked = withPageReadOnly("", true);
      const schema = withPageSchema(locked, { ...pagePropertySchema(locked), properties: [status] });
      expect(isPageReadOnly(schema)).toBe(true);
      const values = withPageValues(schema, { p1: "Done" });
      expect(isPageReadOnly(values)).toBe(true);
      expect(isPageReadOnly(withPageSchema(values, { ...pagePropertySchema(values), properties: [] }))).toBe(true);
    });
  });
});

describe("page aliases", () => {
  it("reads select option names and split text, trimmed and deduped", () => {
    const raw = JSON.stringify({
      properties: [
        { id: "a", name: "Aliases", type: "multiSelect", options: [{ id: "o1", name: "JS", color: "blue" }, { id: "o2", name: "ECMAScript", color: "red" }] },
        { id: "b", name: "alias", type: "text" },
        { id: "c", name: "Tags", type: "multiSelect", options: [{ id: "o3", name: "lang", color: "gray" }] },
      ],
      values: { a: ["o1", "o2", "missing"], b: " js , Node\nDeno, ", c: ["o3"] },
    });
    expect(pageAliases(raw)).toEqual(["JS", "ECMAScript", "Node", "Deno"]);
    expect(pageAliases("")).toEqual([]);
    expect(pageAliases("{broken")).toEqual([]);
    expect(pageAliases(JSON.stringify({ values: { a: "x" } }))).toEqual([]);
  });

  it("writes a multiSelect aliases property and keeps everything else", () => {
    const base = withPageReadOnly(withPageValues(withPageSchema("", { properties: [status] } as never), { p1: "Draft" }), true);
    const next = withPageAliases(base, ["JS", " js ", "", "ECMAScript"]);
    expect(pageAliases(next)).toEqual(["JS", "ECMAScript"]);
    expect(pagePropertyValues(next).p1).toBe("Draft");
    expect(isPageReadOnly(next)).toBe(true);
    const property = pagePropertySchema(next).properties.find((p) => p.name === "aliases")!;
    expect(property.type).toBe("multiSelect");
    // Editing keeps the property and the options of names it already had.
    const again = withPageAliases(next, ["ECMAScript", "Node"]);
    const property2 = pagePropertySchema(again).properties.find((p) => p.name === "aliases")!;
    expect(property2.id).toBe(property.id);
    expect(property2.options!.find((o) => o.name === "ECMAScript")!.id).toBe(property.options!.find((o) => o.name === "ECMAScript")!.id);
    expect(pageAliases(again)).toEqual(["ECMAScript", "Node"]);
    // No aliases clears the value but leaves the property.
    const cleared = withPageAliases(again, []);
    expect(pageAliases(cleared)).toEqual([]);
    expect(pagePropertyValues(cleared)[property.id]).toBeUndefined();
  });

  it("rewrites an imported text alias as a multiSelect", () => {
    const raw = JSON.stringify({ properties: [{ id: "t", name: "alias", type: "text" }], values: { t: "Old" } });
    const next = withPageAliases(raw, ["New"]);
    const schema = pagePropertySchema(next);
    expect(schema.properties).toHaveLength(1);
    expect(schema.properties[0]).toMatchObject({ id: "t", name: "alias", type: "multiSelect" });
    expect(pageAliases(next)).toEqual(["New"]);
  });
});
