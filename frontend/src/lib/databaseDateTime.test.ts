import { describe, expect, it } from "vitest";
import {
  cellText,
  formatDate,
  formatDateValue,
  formatTime,
  parseRowValues,
  parseSchema,
  parseTimeText,
  sortRows,
  timeOf,
  toDateValue,
  withTime,
  type DatabaseRow,
  type DatabaseSchema,
  type Property,
} from "./database";
import { csvToDatabase } from "./databaseCsv";

const time = (hhmm: string) => formatTime(hhmm);
const row = (id: string, value: unknown, prop = "d"): DatabaseRow =>
  ({ id, meta: { id, title: id }, values: { [prop]: value } }) as unknown as DatabaseRow;

describe("date times", () => {
  it("reads and writes the time part", () => {
    expect(timeOf("2026-03-05T09:30")).toBe("09:30");
    expect(timeOf("2026-03-05")).toBe("");
    expect(withTime("2026-03-05", "14:05")).toBe("2026-03-05T14:05");
    expect(withTime("2026-03-05T09:30", "")).toBe("2026-03-05");
  });

  it("parses typed times", () => {
    expect(parseTimeText("9")).toBe("09:00");
    expect(parseTimeText("9:30")).toBe("09:30");
    expect(parseTimeText("0930")).toBe("09:30");
    expect(parseTimeText("21:45")).toBe("21:45");
    expect(parseTimeText("9pm")).toBe("21:00");
    expect(parseTimeText("12 am")).toBe("00:00");
    expect(parseTimeText("12:15 p.m.")).toBe("12:15");
    expect(parseTimeText("noon")).toBe("12:00");
    expect(parseTimeText("25:00")).toBeNull();
    expect(parseTimeText("13pm")).toBeNull();
    expect(parseTimeText("9:75")).toBeNull();
    expect(parseTimeText("soon")).toBeNull();
  });

  it("shows times only when the property includes them", () => {
    const value = { start: "2020-03-05T09:30" };
    expect(formatDateValue(value)).not.toContain(time("09:30"));
    expect(formatDateValue(value, true)).toContain(time("09:30"));
    // Plain days stay plain with times on (older values keep working).
    expect(formatDateValue({ start: "2020-03-05" }, true)).toBe(formatDateValue({ start: "2020-03-05" }));
    expect(formatDateValue(undefined, true)).toBe("");
  });

  it("collapses a same-day range to its times", () => {
    const text = formatDateValue({ start: "2020-03-05T09:30", end: "2020-03-05T11:00" }, true);
    expect(text.endsWith(`${time("09:30")} → ${time("11:00")}`)).toBe(true);
    const across = formatDateValue({ start: "2020-03-05T09:30", end: "2020-03-06T11:00" }, true);
    expect(across.split(" → ")).toHaveLength(2);
    expect(across).toContain(time("11:00"));
  });

  it("uses times in cell text and sorting", () => {
    const property: Property = { id: "d", name: "When", type: "date", includeTime: true };
    expect(cellText(row("a", { start: "2020-03-05T09:30" }), property)).toContain(time("09:30"));
    const late = row("late", { start: "2020-03-05T18:00" });
    const early = row("early", { start: "2020-03-05T08:00" });
    const schemaWith = (p: Property) => ({ version: 1, titleName: "Name", properties: [p], views: [] }) as DatabaseSchema;
    const rule = [{ propertyId: "d", direction: "asc" as const }];
    expect(sortRows([late, early], schemaWith(property), rule).map((r) => r.id)).toEqual(["early", "late"]);
    // Without times, same-day values keep their order.
    expect(sortRows([late, early], schemaWith({ ...property, includeTime: false }), rule).map((r) => r.id)).toEqual(["late", "early"]);
  });

  it("normalizes stored values", () => {
    expect(toDateValue("2026-01-02")).toEqual({ start: "2026-01-02" });
    expect(toDateValue({ start: "2026-01-02T08:00", end: "2026-01-03T10:00" })).toEqual({ start: "2026-01-02T08:00", end: "2026-01-03T10:00" });
    expect(toDateValue({ start: "", end: "2026-01-03" })).toBeNull();
    expect(toDateValue(null)).toBeNull();
  });

  it("keeps includeTime through the schema", () => {
    const schema = parseSchema(JSON.stringify({ version: 1, titleName: "Name", properties: [{ id: "d", name: "When", type: "date", includeTime: true }], views: [] }));
    expect(schema.properties[0].includeTime).toBe(true);
  });

  it("imports timed CSV dates with times on", () => {
    const result = csvToDatabase([["Name", "When"], ["A", "2026-03-05T09:30"], ["B", "2026-03-06"]])!;
    const when = result.schema.properties.find((p) => p.name === "When")!;
    expect(when.type).toBe("date");
    expect(when.includeTime).toBe(true);
    expect(parseRowValues(result.rows[0].data)).toMatchObject({ [when.id]: { start: "2026-03-05T09:30" } });
  });
});

describe("date formats", () => {
  const now = new Date(2026, 11, 5);
  it("formats a day in each style", () => {
    expect(formatDate("2026-03-05", "mdy", now)).toBe("03/05/2026");
    expect(formatDate("2026-03-05", "dmy", now)).toBe("05/03/2026");
    expect(formatDate("2026-03-05", "ymd", now)).toBe("2026-03-05");
    expect(formatDate("2026-12-05", "relative", now)).toBe("Today");
    expect(formatDate("2026-12-06", "relative", now)).toBe("Tomorrow");
    expect(formatDate("2026-12-03", "relative", now)).toBe("2 days ago");
    expect(formatDate("2027-03-05", "short", now)).toMatch(/2027/);
  });
  it("uses the property's date and time style in cells", () => {
    const value = { start: "2026-03-05T14:30" };
    expect(formatDateValue(value, { includeTime: true, date: "ymd", time: "24h" })).toBe("2026-03-05 14:30");
    expect(formatDateValue(value, { includeTime: true, date: "ymd" })).toBe("2026-03-05 2:30 PM");
    expect(formatDateValue(value, { date: "ymd", time: "24h" })).toBe("2026-03-05");
  });
});

describe("what a date with time shows", () => {
  const timed = { start: "2026-03-05T14:30", end: "2026-03-05T16:00" };
  it("shows the date and time, only the date, or only the time", () => {
    const base = { includeTime: true, date: "ymd" as const, time: "24h" as const };
    expect(formatDateValue(timed, base)).toBe("2026-03-05 14:30 → 16:00");
    expect(formatDateValue(timed, { ...base, show: "date" })).toBe("2026-03-05");
    expect(formatDateValue(timed, { ...base, show: "time" })).toBe("14:30 → 16:00");
    // A value without a time still names its day under "time only".
    expect(formatDateValue({ start: "2026-03-05" }, { ...base, show: "time" })).toBe("2026-03-05");
  });
  it("formats years and months, and shows ends that read alike once", () => {
    const now = new Date(2026, 11, 5);
    expect(formatDate("2026-03-05", "year", now)).toBe("2026");
    expect(formatDate("2026-03-05", "month", now)).toMatch(/2026/);
    expect(formatDateValue({ start: "2026-03-05", end: "2026-08-01" }, { date: "year" })).toBe("2026");
    expect(formatDateValue({ start: "2026-03-05", end: "2027-08-01" }, { date: "year" })).toBe("2026 → 2027");
    expect(formatDateValue({ start: "2026-03-05", end: "2026-03-05" }, {})).not.toContain("→");
  });
});
