// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DatabaseRow, DatabaseSchema, DatabaseView, RowValues } from "../../lib/database";
import { RowCard, ListView } from "./Cards";
import { cardLines } from "./CardProperty";
import { groupRowsHeld, heldRows, RowHoldContext, type RowHoldApi } from "./rowHold";
import type { DatabaseApi } from "./useDatabase";

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(cleanup);
// "An editor just closed" is timed: each test starts well after the last one's editor closed.
let clock = 0;
beforeEach(() => {
  clock += 10_000;
  vi.spyOn(performance, "now").mockImplementation(() => clock);
});

const schema: DatabaseSchema = {
  version: 1,
  titleName: "Name",
  properties: [
    { id: "status", name: "Status", type: "status", options: [{ id: "todo", name: "To do", color: "gray" }, { id: "done", name: "Done", color: "green" }] },
    { id: "notes", name: "Notes", type: "text" },
    { id: "site", name: "Site", type: "url" },
    { id: "score", name: "Score", type: "formula", formula: "1 + 1" },
    { id: "owner", name: "Owner", type: "text" },
    { id: "done", name: "Done", type: "checkbox" },
  ],
  views: [],
} as DatabaseSchema;

const view = { id: "v1", name: "Board", type: "board", filters: [], sorts: [], order: [], hidden: [] } as unknown as DatabaseView;

function row(id: string, values: RowValues, title = "Write the brief"): DatabaseRow {
  return { id, meta: { id, parentId: "db", title, icon: "", cover: "", position: 0, updatedAt: "", kind: "page", data: "", createdAt: "" }, values } as DatabaseRow;
}

function makeDb(rows: DatabaseRow[]) {
  const db = {
    meta: { id: "db", title: "Tasks" },
    schema,
    rows,
    templates: [],
    locked: false,
    updateSchema: vi.fn(),
    setValue: vi.fn(),
    renameRow: vi.fn(),
    openRow: vi.fn(),
  } as unknown as DatabaseApi;
  return db;
}

const hold: RowHoldApi = { held: null, begin: vi.fn(), end: vi.fn() };

function renderCard(values: RowValues) {
  const target = row("r1", values);
  const db = makeDb([target]);
  render(
    <RowHoldContext.Provider value={hold}>
      <RowCard db={db} view={view} row={target} />
    </RowHoldContext.Provider>,
  );
  return { db, target };
}

describe("card properties", () => {
  it("opens the option picker for a status instead of the page", () => {
    const { db } = renderCard({ status: "todo" });
    fireEvent.click(screen.getByRole("button", { name: "Status: To do" }));
    expect(db.openRow).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Edit Status" })).toBeTruthy();
    expect(hold.begin).toHaveBeenCalledWith("r1");
  });

  it("still opens the page from the rest of the card", () => {
    const { db } = renderCard({ status: "todo" });
    fireEvent.click(screen.getByText("Write the brief"));
    expect(db.openRow).toHaveBeenCalledWith("r1");
  });

  it("edits text in place and saves on Enter, giving focus back to the value", async () => {
    const { db } = renderCard({ notes: "Draft" });
    const line = screen.getByRole("button", { name: "Notes: Draft" });
    fireEvent.click(line);
    const input = screen.getByRole("textbox", { name: "Notes" });
    fireEvent.change(input, { target: { value: "Draft two" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(db.setValue).toHaveBeenCalledWith("r1", "notes", "Draft two");
    expect(db.openRow).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox", { name: "Notes" })).toBeNull();
    await act(() => new Promise((resolve) => requestAnimationFrame(() => resolve(null))));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Notes: Draft" }));
  });

  it("opens with Enter or Space and closes with Escape, keeping the text like the table does", async () => {
    const { db } = renderCard({ notes: "Draft" });
    const line = screen.getByRole("button", { name: "Notes: Draft" });
    line.focus();
    fireEvent.keyDown(line, { key: "Enter" });
    const input = screen.getByRole("textbox", { name: "Notes" });
    fireEvent.change(input, { target: { value: "Nope" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(db.setValue).toHaveBeenCalledWith("r1", "notes", "Nope");
    expect(screen.queryByRole("textbox", { name: "Notes" })).toBeNull();
    expect(db.openRow).not.toHaveBeenCalled();
    await act(() => new Promise((resolve) => requestAnimationFrame(() => resolve(null))));
    expect(document.activeElement).toBe(line);
    fireEvent.keyDown(line, { key: " " });
    expect(screen.getByRole("textbox", { name: "Notes" })).toBeTruthy();
  });

  it("edits a link instead of following it", () => {
    renderCard({ site: "https://example.com" });
    const link = screen.getByRole("link", { name: "example.com" });
    // fireEvent returns false when the default (following the link) was prevented.
    expect(fireEvent.click(link)).toBe(false);
    expect(screen.getByRole("textbox", { name: "Site" })).toBeTruthy();
  });

  it("lets clicks on computed values open the page", () => {
    const { db } = renderCard({ score: 2 });
    fireEvent.click(screen.getByText("2"));
    expect(db.openRow).toHaveBeenCalledWith("r1");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("toggles checkboxes without opening the page", () => {
    const { db } = renderCard({ done: false });
    fireEvent.click(screen.getByRole("checkbox", { name: "Done" }));
    expect(db.setValue).toHaveBeenCalledWith("r1", "done", true);
    expect(db.openRow).not.toHaveBeenCalled();
  });

  it("shows empty editable properties in place, ready to fill", () => {
    const { db } = renderCard({ status: "todo" });
    const empty = screen.getByRole("button", { name: "Owner: empty" });
    expect(empty.textContent).toContain("Owner");
    // Empty computed values are left out.
    expect(screen.queryByRole("button", { name: /Days|Score/ })).toBeNull();
    fireEvent.click(empty);
    const input = screen.getByRole("textbox", { name: "Owner" });
    fireEvent.change(input, { target: { value: "Sam" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(db.setValue).toHaveBeenCalledWith("r1", "owner", "Sam");
    expect(db.openRow).not.toHaveBeenCalled();
  });

  it("splits lines into filled values and fillable empties, laid out by the held values", () => {
    const db = makeDb([]);
    const target = row("r1", { owner: "Sam", status: "todo" });
    const ids = (props: { id: string }[]) => props.map((p) => p.id);
    const lines = cardLines(db, view, target);
    expect(ids(lines.filled)).toEqual(["status", "owner", "done"]);
    expect(ids(lines.empty)).toEqual(["notes", "site"]);
    // Shown lines keep the view's order, empty or not.
    expect(ids(lines.shown)).toEqual(["status", "notes", "site", "owner", "done"]);
    const moved = cardLines(db, { ...view, order: ["title", "site", "owner"] } as DatabaseView, target);
    expect(ids(moved.shown)).toEqual(["site", "owner", "status", "notes", "done"]);
    // While an editor is open, "owner" keeps its slot even though it now has a value.
    const held = cardLines(db, view, target, undefined, { status: "todo" });
    expect(ids(held.filled)).toEqual(["status", "done"]);
    expect(ids(held.empty)).toEqual(["notes", "site", "owner"]);
  });

  it("closing an editor by clicking the card does not open the page", () => {
    const { db } = renderCard({ notes: "Draft" });
    fireEvent.click(screen.getByRole("button", { name: "Notes: Draft" }));
    const title = screen.getByText("Write the brief");
    fireEvent.pointerDown(title);
    expect(screen.queryByRole("textbox", { name: "Notes" })).toBeNull();
    fireEvent.click(title);
    expect(db.openRow).not.toHaveBeenCalled();
  });

  it("a card click right after closing with Escape still opens the page", () => {
    const { db } = renderCard({ notes: "Draft" });
    fireEvent.click(screen.getByRole("button", { name: "Notes: Draft" }));
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Notes" }), { key: "Escape" });
    fireEvent.click(screen.getByText("Write the brief"));
    expect(db.openRow).toHaveBeenCalledWith("r1");
  });

  it("edits list row values in place", () => {
    const target = row("r1", { status: "done" });
    const db = makeDb([target]);
    render(<ListView db={db} view={{ ...view, type: "list" }} rows={[target]} onAddRow={() => {}} editTitleFor={null} clearEditTitle={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Status: Done" }));
    expect(screen.getByRole("dialog", { name: "Edit Status" })).toBeTruthy();
    expect(db.openRow).not.toHaveBeenCalled();
  });
});

describe("row hold", () => {
  const a = row("a", { status: "todo" }, "A");
  const b = row("b", { status: "todo" }, "B");
  const c = row("c", { status: "done" }, "C");

  it("keeps the held order and drops deleted rows, appending new ones", () => {
    const held = { rowId: "a", ids: ["a", "b"], values: a.values };
    const moved = { ...a, values: { status: "done" } };
    expect(heldRows([b], [moved, b, c], held).map((r) => r.id)).toEqual(["a", "b"]);
    expect(heldRows([b, c], [b, c], held).map((r) => r.id)).toEqual(["b", "c"]);
  });

  it("groups the held row by its values from when the editor opened", () => {
    const status = schema.properties[0];
    const moved = { ...a, values: { status: "done" } };
    const held = { rowId: "a", ids: ["a", "b", "c"], values: { status: "todo" } };
    const groups = groupRowsHeld([moved, b, c], status, held);
    const todo = groups.find((group) => group.id === "todo")!;
    expect(todo.rows.map((r) => r.id)).toEqual(["a", "b"]);
    // The card shows the live value.
    expect(todo.rows[0].values.status).toBe("done");
    expect(groupRowsHeld([moved, b, c], status, null).find((group) => group.id === "done")!.rows.map((r) => r.id)).toEqual(["a", "c"]);
  });
});
