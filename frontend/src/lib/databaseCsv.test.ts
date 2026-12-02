import { describe, expect, it } from "vitest";
import type { PageMeta } from "./api";
import { TITLE_ID, newView, parseRowValues, rowsOf, type DatabaseRow, type DatabaseSchema, type Property } from "./database";
import { csvBaseName, csvFileName, csvToDatabase, formatCSV, inferColumnType, parseCSV, toCSV } from "./databaseCsv";

function meta(id: string, title: string, position: number, values: Record<string, unknown> = {}): PageMeta {
  return {
    id,
    title,
    parentId: "db",
    position,
    icon: "",
    cover: "",
    kind: "page",
    data: JSON.stringify({ values }),
    createdAt: "2026-01-01T10:00:00Z",
    updatedAt: "2026-01-02T10:00:00Z",
  } as unknown as PageMeta;
}

function fixture() {
  const status: Property = {
    id: "p_status",
    name: "Status",
    type: "status",
    options: [
      { id: "o_todo", name: "Todo", color: "default", group: "todo" },
      { id: "o_done", name: "Done", color: "green", group: "complete" },
    ],
  };
  const tags: Property = {
    id: "p_tags",
    name: "Tags",
    type: "multiSelect",
    options: [
      { id: "o_a", name: "alpha", color: "blue" },
      { id: "o_b", name: "beta", color: "red" },
    ],
  };
  const props: Property[] = [
    status,
    tags,
    { id: "p_due", name: "Due", type: "date" },
    { id: "p_done", name: "Done?", type: "checkbox" },
    { id: "p_est", name: "Estimate", type: "number", format: "dollar" },
    { id: "p_note", name: "Note", type: "text" },
  ];
  const schema: DatabaseSchema = { titleName: "Name", properties: props, views: [] } as unknown as DatabaseSchema;
  const view = newView("table", schema);
  schema.views = [view];
  const rows: DatabaseRow[] = rowsOf(
    [
      meta("r1", "Write, plan", 0, {
        p_status: "o_done",
        p_tags: ["o_a", "o_b"],
        p_due: { start: "2026-03-01", end: "2026-03-04" },
        p_done: true,
        p_est: 1200.5,
        p_note: 'He said "hi"\nthen left',
      }),
      meta("r2", "Ship", 1, { p_status: "o_todo", p_due: { start: "2026-04-10" }, p_est: 3 }),
    ],
    "db",
  );
  return { schema, view, rows };
}

describe("parseCSV", () => {
  it("reads quotes, doubled quotes and line breaks inside quotes", () => {
    expect(parseCSV('a,"b, c","say ""hi"""\n"two\nlines",x,y\n')).toEqual([
      ["a", "b, c", 'say "hi"'],
      ["two\nlines", "x", "y"],
    ]);
  });

  it("handles CRLF, a BOM, a missing final newline and blank lines", () => {
    expect(parseCSV("﻿Name,Age\r\nAda,36\r\n\r\nBob,41")).toEqual([
      ["Name", "Age"],
      ["Ada", "36"],
      ["Bob", "41"],
    ]);
  });

  it("keeps empty cells and rows of only commas", () => {
    expect(parseCSV("a,,c\n,,\n")).toEqual([
      ["a", "", "c"],
      ["", "", ""],
    ]);
    expect(parseCSV('""\n')).toEqual([[""]]);
    expect(parseCSV("")).toEqual([]);
  });

  it("round-trips through formatCSV", () => {
    const table = [
      ["plain", "with, comma", 'quote "q"'],
      ["line\nbreak", " padded ", ""],
    ];
    expect(parseCSV(formatCSV(table))).toEqual(table);
  });
});

describe("inferColumnType", () => {
  it("picks number, checkbox and date only when every filled cell fits", () => {
    expect(inferColumnType(["1", "2.5", "", "-3", "1e3"])).toBe("number");
    expect(inferColumnType(["1", "two"])).toBe("text");
    expect(inferColumnType(["yes", "No", "x", ""])).toBe("checkbox");
    expect(inferColumnType(["true", "false", "✓"])).toBe("checkbox");
    expect(inferColumnType(["2026-01-02", "2026-03-01/2026-03-04"])).toBe("date");
    expect(inferColumnType(["2026-01-02", "soon"])).toBe("text");
    expect(inferColumnType(["2026-13-45"])).toBe("text");
  });

  it("makes a select of a few repeating values and text otherwise", () => {
    expect(inferColumnType(["red", "blue", "red", "blue", "red"])).toBe("select");
    expect(inferColumnType(["a", "b", "c", "d"])).toBe("text");
    expect(inferColumnType(["only"])).toBe("text");
    expect(inferColumnType(["", ""])).toBe("text");
  });
});

describe("toCSV", () => {
  it("writes visible columns in view order with typed values", () => {
    const { schema, view, rows } = fixture();
    const csv = toCSV(rows, schema, view);
    expect(csv.startsWith("﻿")).toBe(true);
    expect(csv.endsWith("\r\n")).toBe(true);
    expect(parseCSV(csv)).toEqual([
      ["Name", "Status", "Tags", "Due", "Done?", "Estimate", "Note"],
      ["Write, plan", "Done", "alpha, beta", "2026-03-01/2026-03-04", "true", "1200.5", 'He said "hi"\nthen left'],
      ["Ship", "Todo", "", "2026-04-10", "false", "3", ""],
    ]);
  });

  it("follows hidden columns and a moved title", () => {
    const { schema, view, rows } = fixture();
    view.hidden = ["p_tags", "p_note", "p_due"];
    view.order = ["p_est", TITLE_ID];
    const [header, first] = parseCSV(toCSV(rows, schema, view));
    expect(header).toEqual(["Estimate", "Name", "Status", "Done?"]);
    expect(first).toEqual(["1200.5", "Write, plan", "Done", "true"]);
  });

  it("names the file after the database and view", () => {
    expect(csvFileName("Projects", "Table")).toBe("Projects - Table.csv");
    expect(csvFileName("a/b: c?", "")).toBe("a b c.csv");
    expect(csvFileName("", "")).toBe("Untitled.csv");
    expect(csvBaseName("Reading list.CSV")).toBe("Reading list");
  });
});

describe("csvToDatabase", () => {
  it("returns null without data rows", () => {
    expect(csvToDatabase([])).toBeNull();
    expect(csvToDatabase([["Name", "Age"]])).toBeNull();
  });

  it("uses the first column as titles and infers property types", () => {
    const db = csvToDatabase(
      parseCSV(
        [
          "Book,Pages,Read,Finished,Shelf,Notes",
          "Dune,412,yes,2026-02-01,Sci-fi,Long",
          "Emma,474,no,,Classic,",
          "Ubik,202,x,2026-03-05,Sci-fi,Short and odd",
          "Kim,,,,Classic,",
        ].join("\n"),
      ),
    )!;
    expect(db.schema.titleName).toBe("Book");
    expect(db.schema.properties.map((p) => [p.name, p.type])).toEqual([
      ["Pages", "number"],
      ["Read", "checkbox"],
      ["Finished", "date"],
      ["Shelf", "select"],
      ["Notes", "text"],
    ]);
    const shelf = db.schema.properties[3];
    expect(shelf.options?.map((o) => o.name)).toEqual(["Sci-fi", "Classic"]);
    expect(new Set(shelf.options?.map((o) => o.color)).size).toBe(2);
    expect(db.rows.map((r) => r.title)).toEqual(["Dune", "Emma", "Ubik", "Kim"]);

    const [pages, read, finished, , notes] = db.schema.properties;
    const dune = parseRowValues(db.rows[0].data);
    expect(dune[pages.id]).toBe(412);
    expect(dune[read.id]).toBe(true);
    expect(dune[finished.id]).toEqual({ start: "2026-02-01" });
    expect(dune[shelf.id]).toBe(shelf.options![0].id);
    expect(dune[notes.id]).toBe("Long");
    const emma = parseRowValues(db.rows[1].data);
    expect(emma[read.id]).toBeUndefined();
    expect(emma[finished.id]).toBeUndefined();
    expect(emma[shelf.id]).toBe(shelf.options![1].id);
    expect(db.skipped).toBe(0);
    expect(db.schema.views.length).toBeGreaterThan(0);
  });

  it("names empty and duplicate headers and pads ragged rows", () => {
    const db = csvToDatabase([["", "Tag", "Tag", ""], ["a", "1"], ["b", "2", "3", "4", "5"]])!;
    expect(db.schema.titleName).toBe("Name");
    expect(db.schema.properties.map((p) => p.name)).toEqual(["Tag", "Tag 2", "Column 4", "Column 5"]);
    expect(db.rows.map((r) => r.title)).toEqual(["a", "b"]);
    expect(parseRowValues(db.rows[0].data)).toEqual({ [db.schema.properties[0].id]: 1 });
  });

  it("caps the rows it takes", () => {
    const table = [["Name"], ...Array.from({ length: 25 }, (_, i) => [`row ${i}`])];
    const db = csvToDatabase(table, 10)!;
    expect(db.rows).toHaveLength(10);
    expect(db.skipped).toBe(15);
  });

  it("reads an exported view back as the same values", () => {
    const { schema, view, rows } = fixture();
    const db = csvToDatabase(parseCSV(toCSV(rows, schema, view)))!;
    const byName = Object.fromEntries(db.schema.properties.map((p) => [p.name, p]));
    expect(byName.Due.type).toBe("date");
    expect(byName["Done?"].type).toBe("checkbox");
    expect(byName.Estimate.type).toBe("number");
    const first = parseRowValues(db.rows[0].data);
    expect(db.rows[0].title).toBe("Write, plan");
    expect(first[byName.Due.id]).toEqual({ start: "2026-03-01", end: "2026-03-04" });
    expect(first[byName["Done?"].id]).toBe(true);
    expect(first[byName.Estimate.id]).toBe(1200.5);
    expect(first[byName.Note.id]).toBe('He said "hi"\nthen left');
  });
});
