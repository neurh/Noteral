import { describe, expect, it } from "vitest";
import { TITLE_ID, cellText, convertValue, groupRows, matchesFilter, parseSchema, seedValuesForView, setRelatedPageLookup, type DatabaseRow, type DatabaseSchema, type Property } from "./database";
import { applySetActions, fillTemplate, setActionValue } from "./databaseButtons";
import { withFormulas } from "./databaseFormulas";
import { computeRollup, rollupFunctionsFor, rollupItems, withRelations, type RelationContext } from "./databaseRelations";

function row(id: string, title: string, values: Record<string, unknown> = {}, parentId = "projects"): DatabaseRow {
  return {
    id,
    meta: { id, parentId, title, icon: "", cover: "", position: 0, updatedAt: "2026-11-01T10:00:00Z", createdAt: "2026-10-01T10:00:00Z", kind: "page", data: "" },
    values,
  } as DatabaseRow;
}

// Projects: the related database.
const hours: Property = { id: "hours", name: "Hours", type: "number" };
const done: Property = { id: "done", name: "Done", type: "checkbox" };
const stage: Property = { id: "stage", name: "Stage", type: "select", options: [{ id: "a", name: "Alpha", color: "blue" }, { id: "b", name: "Beta", color: "green" }] };
const due: Property = { id: "due", name: "Due", type: "date" };
const double: Property = { id: "double", name: "Double", type: "formula", formula: "{Hours} * 2" };
const projectSchema: DatabaseSchema = { version: 1, titleName: "Project", properties: [hours, done, stage, due, double], views: [] };
const projectRows = [
  row("p1", "Website", { hours: 3, done: true, stage: "a", due: { start: "2026-11-03" } }),
  row("p2", "App", { hours: 5, stage: "b", due: { start: "2026-12-10", end: "2026-12-12" } }),
  row("p3", "", { stage: "a" }),
];
const projects = withFormulas(projectRows, projectSchema);
const pages = new Map(projectRows.map((r) => [r.id, r]));
setRelatedPageLookup((id) => {
  const r = pages.get(id);
  return r ? { id, title: r.meta.title, parentId: r.meta.parentId } : undefined;
});
const ctx: RelationContext = { database: (id) => (id === "projects" ? projects : undefined) };
const exists = (pageId: string, databaseId: string) => pages.get(pageId)?.meta.parentId === databaseId;

// Tasks: links to projects.
const link: Property = { id: "link", name: "Projects", type: "relation", relation: { databaseId: "projects" } };
const rollup = (id: string, propertyId: string, fn: NonNullable<Property["rollup"]>["function"]): Property => ({ id, name: id, type: "rollup", rollup: { relationId: "link", propertyId, function: fn } });

function tasks(...extra: Property[]) {
  const schema: DatabaseSchema = { version: 1, titleName: "Task", properties: [link, ...extra], views: [] };
  const rows = [row("t1", "Plan", { link: ["p1", "p2", "gone"] }, "tasks"), row("t2", "Idle", {}, "tasks")];
  return withRelations(rows, schema, ctx, exists);
}

describe("relations", () => {
  it("keeps only links to live rows of the related database", () => {
    const { rows } = tasks();
    expect(rows[0].values.link).toEqual(["p1", "p2"]);
    expect(rows[1].values.link).toBeUndefined();
    expect(cellText(rows[0], link)).toBe("Website, App");
  });

  it("filters, groups and converts like a list of pages", () => {
    const { rows } = tasks();
    expect(matchesFilter(rows[0], link, { id: "f", propertyId: "link", op: "contains", value: "web" } as never)).toBe(true);
    expect(matchesFilter(rows[1], link, { id: "f", propertyId: "link", op: "isEmpty" } as never)).toBe(true);
    const groups = groupRows(rows, link);
    expect(groups.map((g) => [g.name, g.rows.map((r) => r.id)])).toEqual([
      ["No Projects", ["t2"]],
      ["App", ["t1"]],
      ["Website", ["t1"]],
    ]);
    expect(convertValue(["p1", "p2"], link, { id: "x", name: "x", type: "text" })).toBe("Website, App");
  });

  it("filters by picked pages, and seeds new rows with them", () => {
    const { rows } = tasks();
    const rule = (op: string, value: unknown) => ({ id: "f", propertyId: "link", op, value }) as never;
    expect(matchesFilter(rows[0], link, rule("contains", ["p2"]))).toBe(true);
    expect(matchesFilter(rows[0], link, rule("contains", ["p3"]))).toBe(false);
    expect(matchesFilter(rows[0], link, rule("notContains", ["p1"]))).toBe(false);
    expect(matchesFilter(rows[1], link, rule("notContains", ["p1"]))).toBe(true);
    const schema: DatabaseSchema = { version: 1, titleName: "Task", properties: [link], views: [] };
    const view = { id: "v", name: "v", type: "table", filters: [rule("contains", ["p2"])], sorts: [], hidden: [], order: [], widths: {} } as never;
    expect(seedValuesForView(schema, view)).toEqual({ link: ["p2"] });
    expect(seedValuesForView(schema, { ...(view as object), filters: [rule("contains", "web")] } as never)).toEqual({});
  });

  it("survives a schema round trip", () => {
    const schema: DatabaseSchema = { version: 1, titleName: "T", properties: [{ ...link, relation: { databaseId: "projects", syncedPropertyId: "back", limit: "one" } }, rollup("r", "hours", "sum")], views: [] };
    const parsed = parseSchema(JSON.stringify(schema));
    expect(parsed.properties[0].relation).toEqual({ databaseId: "projects", syncedPropertyId: "back", limit: "one" });
    expect(parsed.properties[1].rollup).toEqual({ relationId: "link", propertyId: "hours", function: "sum" });
  });
});

describe("rollups", () => {
  it("calculates numbers, dates, checkboxes and counts over linked rows", () => {
    const { rows, schema } = tasks(
      rollup("sum", "hours", "sum"),
      rollup("avg", "double", "average"),
      rollup("range", "due", "dateRange"),
      rollup("pct", "done", "percentChecked"),
      rollup("count", TITLE_ID, "countAll"),
      rollup("none", "hours", "sum"),
    );
    const [t1, t2] = rows;
    expect(t1.values.sum).toBe(8);
    expect(t1.values.avg).toBe(8);
    expect(t1.values.range).toEqual({ start: "2026-11-03", end: "2026-12-12" });
    expect(t1.values.pct).toBe(0.5);
    expect(t1.values.count).toBe(2);
    expect(t2.values.none).toBe(0);
    expect(schema.properties.find((p) => p.id === "pct")?.format).toBe("percent");
    expect(schema.properties.find((p) => p.id === "range")?.resultType).toBe("date");
  });

  it("shows original values as items, and unique ones once", () => {
    const { rows } = tasks(rollup("titles", TITLE_ID, "showOriginal"), rollup("stages", "stage", "showUnique"));
    expect(rollupItems(rows[0], "titles")?.map((i) => [i.text, i.pageId])).toEqual([["Website", "p1"], ["App", "p2"]]);
    expect(rollupItems(rows[0], "stages")?.map((i) => i.text)).toEqual(["Alpha", "Beta"]);
    expect(cellText(rows[0], { id: "titles", name: "t", type: "rollup", resultType: "text" })).toContain("Website");
  });

  it("feeds formulas and keeps its items through them", () => {
    const formula: Property = { id: "f", name: "F", type: "formula", formula: "{sum} + 1" };
    const related = tasks(rollup("sum", "hours", "sum"), rollup("titles", TITLE_ID, "showOriginal"), formula);
    const { rows } = withFormulas(related.rows, related.schema);
    expect(rows[0].values.f).toBe(9);
    expect(rollupItems(rows[0], "titles")).toHaveLength(2);
  });

  it("only rolls up related pages matching its conditions", () => {
    const where = [{ id: "w", propertyId: "stage", op: "is", value: "a" }] as never;
    const sum: Property = { id: "sum", name: "sum", type: "rollup", rollup: { relationId: "link", propertyId: "hours", function: "sum", where } };
    const count: Property = { id: "n", name: "n", type: "rollup", rollup: { relationId: "link", propertyId: TITLE_ID, function: "countAll", where: [{ id: "w", propertyId: "done", op: "is", value: false }] as never } };
    const { rows } = tasks(sum, count);
    expect(rows[0].values.sum).toBe(3);
    expect(rows[0].values.n).toBe(1);
    // A rule about a deleted property is ignored.
    const stale: Property = { ...sum, id: "s2", rollup: { ...sum.rollup!, where: [{ id: "w", propertyId: "gone", op: "is", value: "x" }] as never } };
    expect(tasks(stale).rows[0].values.s2).toBe(8);
  });

  it("reports broken setups as empty", () => {
    const { rows } = tasks({ id: "bad", name: "Bad", type: "rollup", rollup: { relationId: "missing", propertyId: "hours", function: "sum" } });
    expect(rows[0].values.bad).toBeUndefined();
  });

  it("offers calculations that fit the property", () => {
    expect(rollupFunctionsFor(hours).some((f) => f.fn === "sum")).toBe(true);
    expect(rollupFunctionsFor(done).some((f) => f.fn === "percentChecked")).toBe(true);
    expect(rollupFunctionsFor(stage).some((f) => f.fn === "sum")).toBe(false);
    expect(computeRollup([], hours, "median").value).toBeUndefined();
    expect(computeRollup(projects.rows, hours, "median").value).toBe(4);
    expect(computeRollup(projects.rows, hours, "countEmpty").value).toBe(1);
  });
});

describe("buttons", () => {
  const today = new Date(2026, 11, 2);
  const count: Property = { id: "n", name: "Count", type: "number" };
  const flag: Property = { id: "c", name: "Flag", type: "checkbox" };
  const note: Property = { id: "s", name: "Note", type: "text" };
  const when: Property = { id: "d", name: "When", type: "date" };
  const tags: Property = { id: "m", name: "Tags", type: "multiSelect", options: [{ id: "x", name: "X", color: "red" }, { id: "y", name: "Y", color: "blue" }] };
  const schema: DatabaseSchema = { version: 1, titleName: "Name", properties: [count, flag, note, when, tags], views: [] };
  const r = row("r", "Ship it", { n: 2, m: ["x"] }, "db");

  it("fills {Property} placeholders", () => {
    expect(fillTemplate("{Name} · {count} · {today} · {Nope}", r, schema, today)).toBe("Ship it · 2 · 2026-12-02 · {Nope}");
  });

  it("changes values by mode", () => {
    expect(setActionValue({ id: "a", kind: "set", mode: "increment", value: 3 }, count, 2, r, schema)).toBe(5);
    expect(setActionValue({ id: "a", kind: "set", mode: "toggle" }, flag, true, r, schema)).toBe(false);
    expect(setActionValue({ id: "a", kind: "set", mode: "today", value: 7 }, when, undefined, r, schema, today)).toEqual({ start: "2026-12-09" });
    expect(setActionValue({ id: "a", kind: "set", mode: "add", value: ["y", "x"] }, tags, ["x"], r, schema)).toEqual(["x", "y"]);
    expect(setActionValue({ id: "a", kind: "set", mode: "remove", value: ["x"] }, tags, ["x"], r, schema)).toBeUndefined();
    const one: Property = { ...link, relation: { databaseId: "projects", limit: "one" } };
    expect(setActionValue({ id: "a", kind: "set", mode: "add", value: ["p2"] }, one, ["p1"], r, schema)).toEqual(["p2"]);
  });

  it("applies every edit at once, including the title", () => {
    const out = applySetActions(
      [
        { id: "1", kind: "set", propertyId: "n", mode: "increment" },
        { id: "2", kind: "set", propertyId: "s", mode: "value", value: "Done on {today}" },
        { id: "3", kind: "set", propertyId: TITLE_ID, value: "{Name} ✓" },
        { id: "4", kind: "notify", text: "hi" },
      ],
      r,
      schema,
      r.values,
      today,
    );
    expect(out.values).toMatchObject({ n: 3, s: "Done on 2026-12-02", m: ["x"] });
    expect(out.title).toBe("Ship it ✓");
    expect(out.changed).toBe(true);
  });
});
