import { describe, expect, it } from "vitest";
import type { PageMeta } from "./api";
import { newView, parseSchema, rowsOf, serializeRowValues, serializeSchema, templateIdsOf, type DatabaseSchema, type Property } from "./database";
import {
  addTemplateId,
  defaultTemplateId,
  findTemplate,
  isDatabaseTemplate,
  moveTemplateId,
  removeTemplateId,
  rowTitleFromTemplate,
  rowValuesFromTemplate,
  setDefaultTemplate,
  templatePageIds,
  templatesOf,
  withoutTemplates,
} from "./databaseTemplates";
import { templateValues } from "./templates";

function page(id: string, kind: "database" | "page", data = "", parentId = "", title = id): PageMeta {
  return { id, parentId, title, icon: "", cover: "", position: 0, updatedAt: "", createdAt: "", kind, data } as PageMeta;
}

const properties = [
  { id: "status", name: "Status", type: "select", options: [{ id: "todo", name: "Todo", color: "gray" }] },
  { id: "score", name: "Score", type: "formula", formula: "1 + 1" },
  { id: "tags", name: "Tags", type: "multiSelect", options: [] },
] as Property[];

function schemaWith(extra: Partial<DatabaseSchema> = {}): DatabaseSchema {
  const value: DatabaseSchema = { version: 1, titleName: "Name", properties: structuredClone(properties), views: [] };
  value.views = [newView("table", value, "All"), newView("board", value, "Board")];
  return { ...value, ...extra };
}

function workspace(extra: Partial<DatabaseSchema> = { templates: ["t1", "t2"] }) {
  const db = page("db", "database", serializeSchema(schemaWith(extra)));
  return [
    db,
    page("r1", "page", serializeRowValues({ status: "todo" }), "db", "First row"),
    page("t1", "page", serializeRowValues({ status: "todo", tags: ["a"] }), "db", "Bug report"),
    page("t2", "page", "", "db", "Standup {{date}}"),
    page("loose", "page", "", "", "A page"),
  ];
}

describe("database templates in the schema", () => {
  it("round-trips the template list and default through parse/serialize", () => {
    const stored = parseSchema(serializeSchema(schemaWith({ templates: ["t1", "t2", "t1", ""], defaultTemplate: "t2" })));
    expect(stored.templates).toEqual(["t1", "t2"]);
    expect(stored.defaultTemplate).toBe("t2");
    const view = { ...stored.views[1], defaultTemplate: "" };
    const again = parseSchema(serializeSchema({ ...stored, views: [stored.views[0], view] }));
    expect(again.views[1].defaultTemplate).toBe("");
    expect(again.views[0].defaultTemplate).toBeUndefined();
  });

  it("leaves no template keys on a database without templates", () => {
    const stored = parseSchema(serializeSchema(schemaWith()));
    expect("templates" in stored).toBe(false);
    expect("defaultTemplate" in stored).toBe(false);
  });
});

describe("templates are not rows", () => {
  it("rowsOf skips templates when the database meta is in the list", () => {
    expect(rowsOf(workspace(), "db").map((row) => row.id)).toEqual(["r1"]);
  });

  it("rowsOf takes explicit template ids for child-only lists", () => {
    const children = workspace().filter((item) => item.parentId === "db");
    expect(rowsOf(children, "db").map((row) => row.id).sort()).toEqual(["r1", "t1", "t2"]);
    const ids = templateIdsOf(workspace()[0]);
    expect(rowsOf(children, "db", ids).map((row) => row.id)).toEqual(["r1"]);
  });

  it("finds template pages across the workspace and filters them out", () => {
    const pages = workspace();
    expect([...templatePageIds(pages)].sort()).toEqual(["t1", "t2"]);
    expect(withoutTemplates(pages).map((item) => item.id)).toEqual(["db", "r1", "loose"]);
    expect(isDatabaseTemplate(pages[2], pages[0])).toBe(true);
    expect(isDatabaseTemplate(pages[1], pages[0])).toBe(false);
    expect(isDatabaseTemplate(pages[4], pages[0])).toBe(false);
  });

  it("lists live templates in menu order, skipping trashed or missing ones", () => {
    const pages = workspace({ templates: ["t2", "gone", "t1"] });
    expect(templatesOf(pages, "db", { templates: ["t2", "gone", "t1"] }).map((item) => item.id)).toEqual(["t2", "t1"]);
    pages[2] = { ...pages[2], deletedAt: "2026-01-01" };
    expect(templatesOf(pages, "db", { templates: ["t2", "t1"] }).map((item) => item.id)).toEqual(["t2"]);
  });
});

describe("default template", () => {
  const live = [{ id: "t1" }, { id: "t2" }];

  it("uses the view's own choice, else the database's", () => {
    const schema = schemaWith({ templates: ["t1", "t2"], defaultTemplate: "t1" });
    expect(defaultTemplateId(schema, schema.views[0], live)).toBe("t1");
    expect(defaultTemplateId(schema, { defaultTemplate: "t2" }, live)).toBe("t2");
    expect(defaultTemplateId(schema, { defaultTemplate: "" }, live)).toBe("");
  });

  it("falls back to an empty page when the default is gone", () => {
    const schema = schemaWith({ templates: ["t1", "t2"], defaultTemplate: "t1" });
    expect(defaultTemplateId(schema, undefined, [{ id: "t2" }])).toBe("");
    expect(defaultTemplateId({ templates: ["t2"], defaultTemplate: "t1" }, undefined, live)).toBe("");
  });

  it("sets a database-wide default and clears per-view choices", () => {
    const schema = schemaWith({ templates: ["t1", "t2"] });
    setDefaultTemplate(schema, "t2", schema.views[1].id);
    expect(schema.views[1].defaultTemplate).toBe("t2");
    setDefaultTemplate(schema, "t1");
    expect(schema.defaultTemplate).toBe("t1");
    expect(schema.views[1].defaultTemplate).toBeUndefined();
    setDefaultTemplate(schema, "");
    expect(schema.defaultTemplate).toBeUndefined();
  });

  it("lets a view opt out (empty page) and back in (follow the database)", () => {
    const schema = schemaWith({ templates: ["t1"], defaultTemplate: "t1" });
    const id = schema.views[0].id;
    setDefaultTemplate(schema, "", id);
    expect(defaultTemplateId(schema, schema.views[0], [{ id: "t1" }])).toBe("");
    setDefaultTemplate(schema, null, id);
    expect(defaultTemplateId(schema, schema.views[0], [{ id: "t1" }])).toBe("t1");
  });
});

describe("editing the template list", () => {
  it("adds after a given template, removes and clears defaults, and reorders", () => {
    const schema = schemaWith({ templates: ["t1", "t2"], defaultTemplate: "t1" });
    addTemplateId(schema, "t3", "t1");
    expect(schema.templates).toEqual(["t1", "t3", "t2"]);
    addTemplateId(schema, "t4");
    expect(schema.templates).toEqual(["t1", "t3", "t2", "t4"]);
    schema.views[0].defaultTemplate = "t1";
    removeTemplateId(schema, "t1");
    expect(schema.templates).toEqual(["t3", "t2", "t4"]);
    expect(schema.defaultTemplate).toBeUndefined();
    expect(schema.views[0].defaultTemplate).toBeUndefined();
    moveTemplateId(schema, "t4", -2);
    expect(schema.templates).toEqual(["t4", "t3", "t2"]);
    moveTemplateId(schema, "t4", -1);
    expect(schema.templates).toEqual(["t4", "t3", "t2"]);
  });

  it("finds a template by id, name or 'default'", () => {
    const pages = workspace({ templates: ["t1", "t2"], defaultTemplate: "t2" });
    const schema = parseSchema(pages[0].data);
    expect(findTemplate(pages, "db", schema, "t1")?.id).toBe("t1");
    expect(findTemplate(pages, "db", schema, "bug REPORT")?.id).toBe("t1");
    expect(findTemplate(pages, "db", schema, "default")?.id).toBe("t2");
    expect(findTemplate(pages, "db", schema, "r1")).toBeUndefined();
    expect(findTemplate(pages, "db", { templates: ["t1"] }, "default")).toBeUndefined();
  });
});

describe("rows made from a template", () => {
  it("copies stored values, never computed ones, with view seeds and extras on top", () => {
    const schema = schemaWith();
    const values = rowValuesFromTemplate(schema, { status: "todo", score: 9, tags: ["a"], gone: 1 }, { tags: ["seed"] }, { status: "done" });
    expect(values).toEqual({ status: "done", tags: ["seed"] });
  });

  it("does not share arrays with the template", () => {
    const template = { tags: ["a"] };
    const values = rowValuesFromTemplate(schemaWith(), template, {});
    (values.tags as string[]).push("b");
    expect(template.tags).toEqual(["a"]);
  });

  it("starts rows with the template title, placeholders filled in", () => {
    const values = templateValues(new Date(2026, 2, 5, 9, 30));
    expect(rowTitleFromTemplate("Bug report", values)).toBe("Bug report");
    expect(rowTitleFromTemplate("  ", values)).toBe("");
    expect(rowTitleFromTemplate("Standup {{date}}", values)).toBe(`Standup ${values.date}`);
  });
});
