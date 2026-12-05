/**
 * CSV export and import for databases.
 *
 * Export writes one view: its visible columns in its order, its filtered and
 * sorted rows. Values are written so they read well in a spreadsheet and come
 * back as the same type on import: dates as ISO (`2026-03-01`, a range as
 * `2026-03-01/2026-03-04`), checkboxes as true/false, numbers unformatted.
 *
 * Import makes a new database: the first column holds the row titles, and each
 * other column becomes a property whose type is inferred from its values.
 */
import {
  TITLE_ID,
  asValueProperty,
  cellText,
  cellValue,
  defaultSchema,
  nextOptionColor,
  propertyById,
  serializeRowValues,
  uid,
  uniquePropertyName,
  visiblePropertyIds,
  type DatabaseRow,
  type DatabaseSchema,
  type DatabaseView,
  type DateValue,
  type Property,
  type PropertyType,
  type RowValues,
  type SelectOption,
} from "./database";

/** Rows a single import takes; the rest of the file is dropped (and reported). */
export const CSV_IMPORT_ROW_LIMIT = 10_000;

// ---------------------------------------------------------------------------
// Export

function quoteCell(value: string): string {
  return /[",\r\n]/.test(value) || /^\s|\s$/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** RFC 4180 text for a table of cells, CRLF line ends, no BOM. */
export function formatCSV(table: readonly (readonly string[])[]): string {
  return table.map((row) => row.map(quoteCell).join(",")).join("\r\n") + (table.length ? "\r\n" : "");
}

/** A cell as CSV text: typed values in a form import reads back as the same type. */
export function csvCell(row: DatabaseRow, input: Property): string {
  if (input.id === TITLE_ID) return row.meta.title ?? "";
  // Plugin types and anything computed keep the text the table shows.
  if (input.type === "custom" || input.type === "createdTime" || input.type === "lastEdited") return cellText(row, input);
  const property = asValueProperty(input);
  const value = cellValue(row, property);
  switch (property.type) {
    case "checkbox":
      return value ? "true" : "false";
    case "number":
      return typeof value === "number" && Number.isFinite(value) ? String(value) : "";
    case "date": {
      if (typeof value === "string") return value;
      if (value && typeof value === "object") {
        const { start, end } = value as DateValue;
        if (!start) return "";
        return end ? `${start}/${end}` : String(start);
      }
      return "";
    }
    default:
      return cellText(row, input);
  }
}

/** The view as CSV: visible columns in view order, the given (already filtered and sorted) rows. */
export function toCSV(rows: readonly DatabaseRow[], schema: DatabaseSchema, view: DatabaseView): string {
  const columns = visiblePropertyIds(schema, view)
    .map((id) => propertyById(schema, id))
    .filter((property): property is Property => !!property);
  const table = [columns.map((property) => property.name), ...rows.map((row) => columns.map((property) => csvCell(row, property)))];
  // The BOM makes spreadsheet apps read the file as UTF-8.
  return `﻿${formatCSV(table)}`;
}

/** A file name for an exported view: "Projects - Table.csv", without characters file systems reject. */
export function csvFileName(databaseTitle: string, viewName: string): string {
  const base = [databaseTitle.trim() || "Untitled", viewName.trim()].filter(Boolean).join(" - ");
  return `${base.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim() || "Untitled"}.csv`;
}

// ---------------------------------------------------------------------------
// Import

/**
 * Parses CSV text into rows of cells. Handles quoted fields, doubled quotes,
 * line breaks inside quotes, CRLF or LF line ends, a UTF-8 BOM and a final
 * newline. Fully blank lines are skipped.
 */
export function parseCSV(text: string): string[][] {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let touched = false;
  const endCell = () => {
    row.push(cell);
    cell = "";
  };
  const endRow = () => {
    endCell();
    if (touched || row.length > 1 || row[0] !== "") rows.push(row);
    row = [];
    touched = false;
  };
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (quoted) {
      if (char === '"') {
        if (source[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
      touched = true;
    } else if (char === ",") {
      endCell();
      touched = true;
    } else if (char === "\r" || char === "\n") {
      if (char === "\r" && source[i + 1] === "\n") i += 1;
      endRow();
    } else {
      cell += char;
    }
  }
  if (cell !== "" || row.length || touched) endRow();
  return rows;
}

const NUMBER = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/i;
/** A day, optionally with a local time of day ("2026-03-05" or "2026-03-05T09:30"). */
const ISO_DATE = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2})?$/;
const TIMED = /T\d{2}:\d{2}$/;
const TRUE_WORDS = new Set(["true", "yes", "y", "x", "✓", "✔", "1"]);
const CHECK_WORDS = new Set(["true", "false", "yes", "no", "x", "✓", "✔"]);

function isDateText(value: string): boolean {
  const [start, end, extra] = value.split("/");
  if (extra !== undefined || !ISO_DATE.test(start) || Number.isNaN(Date.parse(start))) return false;
  return end === undefined || (ISO_DATE.test(end) && !Number.isNaN(Date.parse(end)));
}

/** The property type a column's values point to. Blank cells don't count either way. */
export function inferColumnType(values: readonly string[]): PropertyType {
  const filled = values.map((value) => value.trim()).filter(Boolean);
  if (!filled.length) return "text";
  if (filled.every((value) => CHECK_WORDS.has(value.toLowerCase()))) return "checkbox";
  if (filled.every((value) => NUMBER.test(value))) return "number";
  if (filled.every(isDateText)) return "date";
  const distinct = new Set(filled);
  if (distinct.size <= 12 && filled.length >= 2 && distinct.size <= filled.length / 2 && [...distinct].every((value) => value.length <= 60)) return "select";
  return "text";
}

function cellToValue(property: Property, raw: string): unknown {
  const value = raw.trim();
  if (!value) return undefined;
  switch (property.type) {
    case "number":
      return Number(value);
    case "checkbox":
      // Unchecked is stored as no value.
      return TRUE_WORDS.has(value.toLowerCase()) ? true : undefined;
    case "date": {
      const [start, end] = value.split("/");
      return end ? { start, end } : { start };
    }
    case "select":
      return property.options?.find((option) => option.name === value)?.id;
    default:
      return raw;
  }
}

export interface CsvDatabase {
  schema: DatabaseSchema;
  /** Row pages to create under the database, in file order. */
  rows: { title: string; data: string }[];
  /** Rows past CSV_IMPORT_ROW_LIMIT that were left out. */
  skipped: number;
}

/**
 * A database for a parsed CSV table: the first row is the header, the first
 * column the row titles. Returns null when there are no data rows.
 */
export function csvToDatabase(table: readonly (readonly string[])[], limit = CSV_IMPORT_ROW_LIMIT): CsvDatabase | null {
  const [header = [], ...body] = table;
  if (!body.length) return null;
  const width = Math.max(header.length, ...body.map((row) => row.length));
  const kept = body.slice(0, limit);
  const cell = (row: readonly string[], index: number) => row[index] ?? "";

  const schema = defaultSchema();
  schema.properties = [];
  schema.titleName = header[0]?.trim() || "Name";
  const properties: Property[] = [];
  for (let index = 1; index < width; index += 1) {
    const values = kept.map((row) => cell(row, index));
    const type = inferColumnType(values);
    const name = uniquePropertyName(schema, header[index]?.trim() || `Column ${index + 1}`);
    const property: Property = { id: uid("prop"), name, type };
    if (type === "date" && values.some((value) => value.split("/").some((part) => TIMED.test(part.trim())))) property.includeTime = true;
    if (type === "select") {
      const options: SelectOption[] = [];
      for (const value of values.map((item) => item.trim()).filter(Boolean)) {
        if (!options.some((option) => option.name === value)) options.push({ id: uid("opt"), name: value, color: nextOptionColor(options) });
      }
      property.options = options;
    }
    schema.properties.push(property);
    properties.push(property);
  }
  // The default table view was made before the properties existed; nothing in it refers to them.
  schema.views = schema.views.map((view) => ({ ...view, hidden: [], order: [] }));

  const rows = kept.map((row) => {
    const values: RowValues = {};
    properties.forEach((property, offset) => {
      const value = cellToValue(property, cell(row, offset + 1));
      if (value !== undefined) values[property.id] = value;
    });
    return { title: cell(row, 0).trim(), data: serializeRowValues(values) };
  });
  return { schema, rows, skipped: body.length - kept.length };
}

/** A database name from a file name: "Reading list.csv" → "Reading list". */
export function csvBaseName(fileName: string): string {
  return fileName.replace(/\.(csv|tsv|txt)$/i, "").trim() || "Imported";
}
