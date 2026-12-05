// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DatabaseApi } from "./useDatabase";
import { rowMenuItems } from "./rowMenu";
import { SELECTABLE_ROW_ATTR, hasSelectableRows, rowsForContextMenu, rowsInBox, sameRows } from "./rowSelection";
import { canStartRowMarquee } from "./useRowMarquee";

afterEach(() => {
  document.body.innerHTML = "";
});

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) } as DOMRect;
}

/** A database with three stacked rows, 30px tall, plus a nested database's row. */
function mountDatabase() {
  document.body.innerHTML = `
    <div class="db" id="root">
      <div class="db-toolbar"><button id="settings">Settings</button></div>
      <div class="db-body">
        <div class="db-tr db-thead" id="head"></div>
        <div class="db-tr" ${SELECTABLE_ROW_ATTR}="a"><div class="db-td" id="cell-a">A</div><button class="db-row-check" id="check-a"></button></div>
        <div class="db-tr" ${SELECTABLE_ROW_ATTR}="b"><div class="db-td">B</div></div>
        <div class="db-tr" ${SELECTABLE_ROW_ATTR}="c"><div class="db-td">C</div></div>
        <div class="db" id="nested"><div class="db-body"><div ${SELECTABLE_ROW_ATTR}="x" id="nested-row"></div></div></div>
        <div class="db-custom"><div id="custom-space"></div></div>
      </div>
    </div>`;
  const root = document.getElementById("root")!;
  const boxes: Record<string, DOMRect> = { a: rect(0, 0, 300, 30), b: rect(0, 30, 300, 30), c: rect(0, 60, 300, 30), x: rect(0, 0, 300, 30) };
  root.querySelectorAll<HTMLElement>(`[${SELECTABLE_ROW_ATTR}]`).forEach((element) => {
    vi.spyOn(element, "getBoundingClientRect").mockReturnValue(boxes[element.getAttribute(SELECTABLE_ROW_ATTR)!]);
  });
  return root;
}

describe("rowsInBox", () => {
  it("picks the rows the box touches, in order, and not a nested database's", () => {
    const root = mountDatabase();
    expect(rowsInBox(root, { left: 10, right: 40, top: 20, bottom: 40 })).toEqual(["a", "b"]);
    expect(rowsInBox(root, { left: 10, right: 40, top: 65, bottom: 70 })).toEqual(["c"]);
    expect(rowsInBox(root, { left: 400, right: 500, top: 0, bottom: 90 })).toEqual([]);
    expect(hasSelectableRows(root)).toBe(true);
  });
});

describe("canStartRowMarquee", () => {
  it("starts on the view's own space, not on controls, headers, custom views or nested databases", () => {
    const root = mountDatabase();
    const at = (id: string) => document.getElementById(id);
    expect(canStartRowMarquee(root, at("cell-a"))).toBe(true);
    expect(canStartRowMarquee(root, at("check-a"))).toBe(false);
    expect(canStartRowMarquee(root, at("settings"))).toBe(false);
    expect(canStartRowMarquee(root, at("head"))).toBe(false);
    expect(canStartRowMarquee(root, at("custom-space"))).toBe(false);
    expect(canStartRowMarquee(root, at("nested-row"))).toBe(false);
    expect(canStartRowMarquee(root, null)).toBe(false);
  });
});

describe("rowsForContextMenu", () => {
  const order = ["a", "b", "c", "d"];
  it("acts on the whole selection when the right-click lands in it", () => {
    expect(rowsForContextMenu(new Set(["c", "a"]), "c", order)).toEqual(["a", "c"]);
  });
  it("acts on just the row otherwise", () => {
    expect(rowsForContextMenu(new Set(["a", "b"]), "d", order)).toEqual(["d"]);
    expect(rowsForContextMenu(new Set(["a"]), "a", order)).toEqual(["a"]);
    expect(rowsForContextMenu(new Set(), "b", order)).toEqual(["b"]);
  });
  it("keeps selected rows the order doesn't list (another group's)", () => {
    expect(rowsForContextMenu(new Set(["z", "b"]), "b", order)).toEqual(["b", "z"]);
  });
});

describe("sameRows", () => {
  it("compares regardless of order", () => {
    expect(sameRows(new Set(["a", "b"]), ["b", "a"])).toBe(true);
    expect(sameRows(new Set(["a"]), ["a", "b"])).toBe(false);
  });
});

describe("rowMenuItems", () => {
  const db = { openRow: vi.fn(), duplicateRow: vi.fn(async () => null), deleteRows: vi.fn(async () => undefined) } as unknown as DatabaseApi;
  const labels = (items: ReturnType<typeof rowMenuItems>) => items.filter((item) => item.type !== "separator").map((item) => item.label);

  it("offers one row's actions, with the other two ways to open it", () => {
    const items = rowMenuItems({ db, rowIds: ["a"], openIn: "modal", siblings: ["a", "b"], onRename: () => {} });
    expect(labels(items)).toEqual(["Open", "Open in new tab", "Open in side peek", "Rename", "Duplicate", "Copy link", "Delete"]);
    expect(labels(rowMenuItems({ db, rowIds: ["a"], openIn: "side", siblings: ["a"] }))).toEqual(["Open", "Open in new tab", "Open in center peek", "Duplicate", "Copy link", "Delete"]);
  });

  it("acts on every selected row", () => {
    const onDeleted = vi.fn();
    const items = rowMenuItems({ db, rowIds: ["a", "b", "c"], openIn: "modal", siblings: ["a", "b", "c"], onDeleted });
    expect(labels(items)).toEqual(["3 pages selected", "Duplicate 3 pages", "Copy links", "Delete 3 pages"]);
    items.find((item) => item.id === "row-delete")!.run!();
    expect(db.deleteRows).toHaveBeenCalledWith(["a", "b", "c"]);
    expect(onDeleted).toHaveBeenCalled();
    items.find((item) => item.id === "row-duplicate")!.run!();
    expect(db.duplicateRow).toHaveBeenCalledTimes(3);
  });
});
