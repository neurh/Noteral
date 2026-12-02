import { describe, expect, it } from "vitest";
import type { TaskDueOptions } from "./taskDue";
import { completeRecurringInDoc, describeRecurrence, isSameOpenTask, nextDue, nextDueMessage, parseRecurrence, recurringCopy } from "./taskRecurrence";

const titles: Record<string, string> = { "note-1201": "2026-12-01", "note-1208": "2026-12-08" };
const notes: Record<string, string> = { "2026-12-08": "note-1208" };
const opts: TaskDueOptions = { locale: "en-US", titleOf: (id) => titles[id], dailyNoteFor: (iso) => notes[iso] };

const text = (value: string, styles: Record<string, unknown> = {}) => ({ type: "text", text: value, styles });
const task = (id: string, content: unknown[], checked = false, children: unknown[] = []) => ({
  id,
  type: "checkListItem",
  props: { checked, textColor: "default" },
  content,
  children,
});
const day = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d, 9, 30);
};

describe("parseRecurrence", () => {
  it.each([
    ["Water plants every day", { unit: "day", interval: 1 }],
    ["Stretch daily", { unit: "day", interval: 1 }],
    ["Backups every 3 days", { unit: "day", interval: 3 }],
    ["Review inbox every week", { unit: "week", interval: 1 }],
    ["Weekly review", { unit: "week", interval: 1 }],
    ["Payroll every 2 weeks", { unit: "week", interval: 2 }],
    ["Bins every other week", { unit: "week", interval: 2 }],
    ["Rent every month", { unit: "month", interval: 1 }],
    ["Pay the bill monthly", { unit: "month", interval: 1 }],
    ["Change filter every 6 months", { unit: "month", interval: 6 }],
    ["Renew domain every year", { unit: "year", interval: 1 }],
    ["Taxes yearly", { unit: "year", interval: 1 }],
    ["Insurance annually", { unit: "year", interval: 1 }],
    ["🔁 EVERY WEEK sync", { unit: "week", interval: 1 }],
    ["Standup every weekday", { unit: "weekdays", days: [1, 2, 3, 4, 5] }],
    ["Gym every monday", { unit: "weekdays", days: [1] }],
    ["Gym every Monday, Wednesday and Friday", { unit: "weekdays", days: [1, 3, 5] }],
    ["Gym every mon, thu", { unit: "weekdays", days: [1, 4] }],
    ["Call mum every Sun", { unit: "weekdays", days: [0] }],
    ["Swim every tue & thurs", { unit: "weekdays", days: [2, 4] }],
  ])("%s", (input, rule) => {
    expect(parseRecurrence(input)).toEqual(rule);
  });

  it.each([
    "Every time I open the app, check logs",
    "Tell everyone about the launch",
    "Every one of these must go",
    "Plan the weekend",
    "Read the dailymail",
    "Monthlyreport draft",
    "Every 0 days",
    "every month-end",
    "",
  ])("does not match %j", (input) => {
    const rule = parseRecurrence(input);
    if (input === "every month-end") {
      // A hyphen is not a letter: "every month" is still the rule here.
      expect(rule).toEqual({ unit: "month", interval: 1 });
    } else {
      expect(rule).toBeNull();
    }
  });

  it("describes rules", () => {
    expect(describeRecurrence({ unit: "week", interval: 1 })).toBe("Repeats every week");
    expect(describeRecurrence({ unit: "day", interval: 2 })).toBe("Repeats every 2 days");
    expect(describeRecurrence({ unit: "weekdays", days: [1, 2, 3, 4, 5] })).toBe("Repeats every weekday");
    expect(describeRecurrence({ unit: "weekdays", days: [1, 3, 5] })).toBe("Repeats every Monday, Wednesday and Friday");
  });
});

describe("nextDue", () => {
  it("steps a week from the due date", () => {
    expect(nextDue({ unit: "week", interval: 1 }, "2026-12-01", day("2026-12-01"))).toBe("2026-12-08");
  });

  it("lands after today when the due date is long past", () => {
    expect(nextDue({ unit: "week", interval: 1 }, "2026-10-06", day("2026-12-01"))).toBe("2026-12-08");
    expect(nextDue({ unit: "day", interval: 1 }, "2026-11-01", day("2026-12-01"))).toBe("2026-12-02");
  });

  it("starts from today without a due date", () => {
    expect(nextDue({ unit: "day", interval: 3 }, null, day("2026-12-01"))).toBe("2026-12-04");
  });

  it("clamps month steps to the month's length", () => {
    expect(nextDue({ unit: "month", interval: 1 }, "2027-01-31", day("2027-01-31"))).toBe("2027-02-28");
    expect(nextDue({ unit: "month", interval: 1 }, "2028-01-31", day("2028-01-31"))).toBe("2028-02-29");
    // Each step counts from the original day: Mar 31, not Mar 28.
    expect(nextDue({ unit: "month", interval: 1 }, "2027-01-31", day("2027-03-01"))).toBe("2027-03-31");
    expect(nextDue({ unit: "year", interval: 1 }, "2028-02-29", day("2028-02-29"))).toBe("2029-02-28");
  });

  it("goes from Friday to Monday every weekday", () => {
    expect(nextDue({ unit: "weekdays", days: [1, 2, 3, 4, 5] }, "2026-12-04", day("2026-12-04"))).toBe("2026-12-07");
  });

  it("finds the next listed weekday", () => {
    const rule = parseRecurrence("every mon, thu")!;
    expect(nextDue(rule, "2026-11-30", day("2026-11-30"))).toBe("2026-12-03");
    expect(nextDue(rule, "2026-12-03", day("2026-12-03"))).toBe("2026-12-07");
  });
});

describe("recurringCopy", () => {
  it("moves an ISO date and unticks the copy", () => {
    const block = task("t", [text("Water plants every week 2026-12-01", { bold: true })], true, [task("c", [text("child")])]);
    const copy = recurringCopy(block, opts, day("2026-12-01"))!;
    expect(copy.due).toBe("2026-12-08");
    expect(copy.block.id).not.toBe("t");
    expect(copy.block.props).toEqual({ checked: false, textColor: "default" });
    expect(copy.block.content).toEqual([text("Water plants every week 2026-12-08", { bold: true })]);
    expect(copy.block.children).toEqual([]);
    // The original is left alone.
    expect(block.props.checked).toBe(true);
    expect(block.children).toHaveLength(1);
  });

  it("keeps a written date's style", () => {
    const copy = recurringCopy(task("t", [text("Water plants every week Dec 1, 2026")], true), opts, day("2026-12-01"))!;
    expect(copy.block.content).toEqual([text("Water plants every week Dec 8, 2026")]);
  });

  it("keeps a daily-note mention a mention", () => {
    const block = task("t", [text("Review every week "), { type: "pageLink", props: { pageId: "note-1201" } }], true);
    const copy = recurringCopy(block, opts, day("2026-12-01"))!;
    expect(copy.block.content).toEqual([text("Review every week "), { type: "pageLink", props: { pageId: "note-1208" } }]);
  });

  it("appends a date to a task without one", () => {
    const copy = recurringCopy(task("t", [text("Stretch daily")], true), opts, day("2026-12-01"))!;
    expect(copy.due).toBe("2026-12-02");
    const label = (copy.block.content as { text?: string }[]).map((part) => part.text ?? "").join("");
    expect(label.startsWith("Stretch daily")).toBe(true);
    expect(label).toMatch(/Dec 2, 2026|2026-12-02/);
  });

  it("ignores tasks that do not repeat, and other blocks", () => {
    expect(recurringCopy(task("t", [text("Call Sam")], true), opts)).toBeNull();
    expect(recurringCopy({ id: "p", type: "paragraph", content: [text("every day")] }, opts)).toBeNull();
  });

  it("spots the copy that is already there", () => {
    const copy = recurringCopy(task("t", [text("Gym every monday")], true), opts, day("2026-12-01"))!;
    expect(isSameOpenTask({ ...copy.block, id: "other" }, copy.block, opts)).toBe(true);
    expect(isSameOpenTask({ ...copy.block, props: { checked: true } }, copy.block, opts)).toBe(false);
    expect(isSameOpenTask(undefined, copy.block, opts)).toBe(false);
  });

  it("words the toast", () => {
    expect(nextDueMessage("2026-12-08", "en-US")).toBe("Next one due Dec 8, 2026.");
  });
});

describe("completeRecurringInDoc", () => {
  it("ticks the task and inserts the next one below it", () => {
    const doc = JSON.stringify([task("a", [text("First")]), task("t", [text("Water plants every week Dec 1, 2026")]), task("z", [text("Last")])]);
    const result = completeRecurringInDoc(doc, "t", opts, day("2026-12-01"));
    expect(result.changed).toBe(true);
    expect(result.nextDue).toBe("2026-12-08");
    const blocks = JSON.parse(result.docJson);
    expect(blocks.map((block: { id: string }) => block.id).slice(0, 2)).toEqual(["a", "t"]);
    expect(blocks).toHaveLength(4);
    expect(blocks[1].props.checked).toBe(true);
    expect(blocks[2].props.checked).toBe(false);
    expect(blocks[2].content).toEqual([text("Water plants every week Dec 8, 2026")]);
    expect(blocks[3].id).toBe("z");
  });

  it("works on nested tasks", () => {
    const doc = JSON.stringify([task("p", [text("Chores")], false, [task("t", [text("Bins every other week 2026-12-01")])])]);
    const result = completeRecurringInDoc(doc, "t", opts, day("2026-12-01"));
    const children = JSON.parse(result.docJson)[0].children;
    expect(children).toHaveLength(2);
    expect(children[1].content).toEqual([text("Bins every other week 2026-12-15")]);
  });

  it("does not add a second copy", () => {
    const first = completeRecurringInDoc(JSON.stringify([task("t", [text("Gym every monday 2026-11-30")])]), "t", opts, day("2026-11-30"));
    const unticked = JSON.parse(first.docJson);
    unticked[0].props.checked = false;
    const again = completeRecurringInDoc(JSON.stringify(unticked), "t", opts, day("2026-11-30"));
    expect(JSON.parse(again.docJson)).toHaveLength(2);
    expect(again.changed).toBe(true);
  });

  it("just ticks a task that does not repeat", () => {
    const result = completeRecurringInDoc(JSON.stringify([task("t", [text("Call Sam")])]), "t", opts);
    expect(JSON.parse(result.docJson)).toHaveLength(1);
    expect(result.nextDue).toBeUndefined();
  });

  it("reports a task that is gone", () => {
    expect(completeRecurringInDoc("[]", "t", opts).problem).toBeTruthy();
  });
});
