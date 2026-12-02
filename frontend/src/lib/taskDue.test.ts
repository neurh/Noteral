import { describe, expect, it } from "vitest";
import { EDIT_ON_PAGE, TASK_GONE, setTaskDueInDoc, setTaskDuesInDoc, type TaskDueOptions } from "./taskDue";

const titles: Record<string, string> = { "note-1203": "2026-12-03", "note-1204": "2026-12-04", plan: "Launch plan" };
const notes: Record<string, string> = { "2026-12-04": "note-1204" };
const opts: TaskDueOptions = {
  locale: "en-US",
  titleOf: (id) => titles[id],
  dailyNoteFor: (iso) => notes[iso],
};

const text = (value: string, styles: Record<string, unknown> = {}) => ({ type: "text", text: value, styles });
const task = (id: string, content: unknown[], children: unknown[] = []) => ({ id, type: "checkListItem", props: { checked: false }, content, children });
const doc = (...blocks: unknown[]) => JSON.stringify(blocks);
const contentOf = (json: string, path: number[]) => {
  let blocks = JSON.parse(json) as { content: unknown[]; children: unknown[] }[];
  let block = blocks[path[0]];
  for (const index of path.slice(1)) {
    blocks = block.children as typeof blocks;
    block = blocks[index];
  }
  return block.content;
};

describe("setTaskDueInDoc", () => {
  it("moves an ISO date written in the text, keeping it ISO", () => {
    const result = setTaskDueInDoc(doc(task("t", [text("Send invoice 2026-12-03 to Sam")])), "t", "2026-12-10", opts);
    expect(result.changed).toBe(true);
    expect(contentOf(result.docJson, [0])).toEqual([text("Send invoice 2026-12-10 to Sam")]);
  });

  it("moves a date the @ menu wrote", () => {
    const result = setTaskDueInDoc(doc(task("t", [text("Call the bank "), text("Dec 3, 2026", { bold: false }), text(" ")])), "t", "2026-12-07", opts);
    expect(contentOf(result.docJson, [0])).toEqual([text("Call the bank "), text("Dec 7, 2026", { bold: false }), text(" ")]);
  });

  it("only replaces the date part of a date with a time", () => {
    const result = setTaskDueInDoc(doc(task("t", [text("Standup Dec 3, 2026, 2:05 PM")])), "t", "2026-12-04", opts);
    expect(contentOf(result.docJson, [0])).toEqual([text("Standup Dec 4, 2026, 2:05 PM")]);
  });

  it("points a daily-note mention at the new day's note", () => {
    const linked = doc(task("t", [text("Plan "), { type: "pageLink", props: { pageId: "note-1203" } }]));
    const result = setTaskDueInDoc(linked, "t", "2026-12-04", opts);
    expect(contentOf(result.docJson, [0])).toEqual([text("Plan "), { type: "pageLink", props: { pageId: "note-1204" } }]);
  });

  it("writes a plain date when the new day has no note", () => {
    const linked = doc(task("t", [text("Plan "), { type: "pageLink", props: { pageId: "note-1203" } }]));
    const result = setTaskDueInDoc(linked, "t", "2026-12-09", opts);
    expect(contentOf(result.docJson, [0])).toEqual([text("Plan "), text("Dec 9, 2026")]);
  });

  it("appends a date to a task without one", () => {
    const result = setTaskDueInDoc(doc(task("t", [text("Water plants")])), "t", "2026-12-05", opts);
    expect(contentOf(result.docJson, [0])).toEqual([text("Water plants"), text(" Dec 5, 2026")]);
    const trailing = setTaskDueInDoc(doc(task("t", [text("Water plants ")])), "t", "2026-12-05", opts);
    expect(contentOf(trailing.docJson, [0])).toEqual([text("Water plants Dec 5, 2026")]);
    const empty = setTaskDueInDoc(doc(task("t", [])), "t", "2026-12-05", opts);
    expect(contentOf(empty.docJson, [0])).toEqual([text("Dec 5, 2026")]);
  });

  it("clears a date and closes up the spacing", () => {
    const middle = setTaskDueInDoc(doc(task("t", [text("Send invoice 2026-12-03 to Sam")])), "t", null, opts);
    expect(contentOf(middle.docJson, [0])).toEqual([text("Send invoice to Sam")]);
    const mention = setTaskDueInDoc(doc(task("t", [text("Call the bank "), text("Dec 3, 2026", { bold: false }), text(" ")])), "t", null, opts);
    expect(contentOf(mention.docJson, [0])).toEqual([text("Call the bank")]);
    const linked = setTaskDueInDoc(doc(task("t", [text("Plan "), { type: "pageLink", props: { pageId: "note-1203" } }, text(" ")])), "t", null, opts);
    expect(contentOf(linked.docJson, [0])).toEqual([text("Plan")]);
  });

  it("leaves a task without a date alone when clearing", () => {
    const source = doc(task("t", [text("Water plants")]));
    expect(setTaskDueInDoc(source, "t", null, opts)).toEqual({ docJson: source, changed: false, problem: undefined });
  });

  it("finds a checklist nested under another block", () => {
    const source = doc({ id: "p", type: "paragraph", props: {}, content: [text("Groceries")], children: [task("parent", [text("Shop")], [task("child", [text("Milk 2026-12-03")])])] });
    const result = setTaskDueInDoc(source, "child", "2026-12-04", opts);
    expect(contentOf(result.docJson, [0, 0, 0])).toEqual([text("Milk 2026-12-04")]);
    expect(contentOf(result.docJson, [0, 0])).toEqual([text("Shop")]);
  });

  it("refuses a date whose formatting changes partway", () => {
    const source = doc(task("t", [text("Due Dec 3, "), text("2026", { bold: true })]));
    expect(setTaskDueInDoc(source, "t", "2026-12-04", opts)).toEqual({ docJson: source, changed: false, problem: EDIT_ON_PAGE });
  });

  it("refuses a date that is part of a page link's title", () => {
    const source = doc(task("t", [text("Read "), { type: "pageLink", props: { pageId: "x" } }]));
    const result = setTaskDueInDoc(source, "t", "2026-12-04", { ...opts, titleOf: () => "Report 2026-12-03" });
    expect(result).toEqual({ docJson: source, changed: false, problem: EDIT_ON_PAGE });
  });

  it("does not touch blocks that are not checklist items, or missing ones", () => {
    const source = doc({ id: "p", type: "paragraph", props: {}, content: [text("Note 2026-12-03")], children: [] });
    expect(setTaskDueInDoc(source, "p", "2026-12-04", opts)).toEqual({ docJson: source, changed: false, problem: TASK_GONE });
    expect(setTaskDueInDoc(source, "gone", "2026-12-04", opts).problem).toBe(TASK_GONE);
  });

  it("applies several edits to one doc", () => {
    const source = doc(task("a", [text("One 2026-11-20")]), task("b", [text("Two Nov 21, 2026")]), task("c", [text("Three")]));
    const result = setTaskDuesInDoc(
      source,
      [
        { blockId: "a", due: "2026-12-01" },
        { blockId: "b", due: "2026-12-01" },
        { blockId: "c", due: "2026-12-01" },
        { blockId: "gone", due: "2026-12-01" },
      ],
      opts,
    );
    expect(result.changed).toBe(true);
    expect(result.problems).toEqual([TASK_GONE]);
    expect(contentOf(result.docJson, [0])).toEqual([text("One 2026-12-01")]);
    expect(contentOf(result.docJson, [1])).toEqual([text("Two Dec 1, 2026")]);
    expect(contentOf(result.docJson, [2])).toEqual([text("Three"), text(" Dec 1, 2026")]);
  });
});
