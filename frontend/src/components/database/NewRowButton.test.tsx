// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { DatabaseRow, DatabaseSchema, DatabaseView } from "../../lib/database";
import { NewRowButton, type NewRowButtonProps } from "./NewRowButton";
import type { DatabaseApi } from "./useDatabase";

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(cleanup);

function template(id: string, title: string): DatabaseRow {
  return { id, meta: { id, parentId: "db", title, icon: "", cover: "", position: 0, updatedAt: "", kind: "page", data: "", createdAt: "" }, values: {} };
}

const view = { id: "v1", name: "Board", type: "board", filters: [], sorts: [] } as unknown as DatabaseView;

function setup(overrides: Partial<NewRowButtonProps> = {}, schemaExtra: Partial<DatabaseSchema> = {}) {
  let schema = { version: 1, titleName: "Name", properties: [], views: [structuredClone(view)], templates: ["bug", "meet"], ...schemaExtra } as DatabaseSchema;
  const updateSchema = vi.fn((change: (draft: DatabaseSchema) => DatabaseSchema | void) => {
    const draft = structuredClone(schema);
    schema = change(draft) ?? draft;
  });
  const db = {
    meta: { id: "db", title: "Tasks" },
    schema,
    templates: [template("bug", "Bug report"), template("meet", "Meeting")],
    updateSchema,
    renameRow: vi.fn(),
  } as unknown as DatabaseApi;
  const props: NewRowButtonProps = {
    db,
    view,
    defaultId: "",
    ownView: true,
    onNew: vi.fn(),
    onNewTemplate: vi.fn(),
    onEditTemplate: vi.fn(),
    onDuplicateTemplate: vi.fn(),
    onDeleteTemplate: vi.fn(),
    ...overrides,
  };
  render(<NewRowButton {...props} />);
  return { props, updateSchema, schema: () => schema, db };
}

describe("NewRowButton", () => {
  it("adds a row from the default template with the main button", () => {
    const { props } = setup({ defaultId: "meet" });
    fireEvent.click(screen.getByRole("button", { name: "New Meeting" }));
    expect(props.onNew).toHaveBeenCalledWith("meet");
  });

  it("lists templates and an empty page, marks the default, and picks one", () => {
    const { props } = setup({ defaultId: "bug" });
    fireEvent.click(screen.getByRole("button", { name: "Templates" }));
    const items = screen.getAllByRole("menuitem").map((item) => item.textContent?.trim());
    expect(items).toEqual(["Bug reportDefault", "Meeting", "Empty page", "New template"]);
    fireEvent.click(screen.getByRole("menuitem", { name: /Meeting/ }));
    expect(props.onNew).toHaveBeenCalledWith("meet");
    // Picking a template adds a row from it; it never opens the template for editing.
    expect(props.onEditTemplate).not.toHaveBeenCalled();
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("edits a template from its hover pencil without adding a row", () => {
    const { props } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Templates" }));
    // The empty page is not a template, so it has nothing to edit.
    expect(screen.queryByRole("button", { name: "Edit template Empty page" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Edit template Meeting" }));
    expect(props.onEditTemplate).toHaveBeenCalledWith("meet");
    expect(props.onNew).not.toHaveBeenCalled();
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("creates a new template from the menu", () => {
    const { props } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Templates" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /New template/ }));
    expect(props.onNewTemplate).toHaveBeenCalled();
  });

  it("opens with the keyboard and moves through items with the arrows", () => {
    setup();
    const chevron = screen.getByRole("button", { name: "Templates" });
    fireEvent.keyDown(chevron, { key: "ArrowDown" });
    const menu = screen.getByRole("menu");
    expect(document.activeElement?.textContent).toBe("Bug report");
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(document.activeElement?.textContent).toBe("Meeting");
    fireEvent.keyDown(menu, { key: "End" });
    expect(document.activeElement?.textContent).toContain("New template");
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(document.activeElement?.textContent).toBe("Bug report");
  });

  it("Alt+↓ on the main button opens the menu", () => {
    setup();
    fireEvent.keyDown(screen.getByRole("button", { name: "New" }), { key: "ArrowDown", altKey: true });
    expect(screen.getByRole("menu", { name: "Templates for Tasks" })).toBeTruthy();
  });

  it("sets a database-wide default from a template's options", () => {
    const { updateSchema, schema } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Templates" }));
    fireEvent.click(screen.getByRole("button", { name: "Options for Meeting" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /For all views/ }));
    expect(updateSchema).toHaveBeenCalled();
    expect(schema().defaultTemplate).toBe("meet");
  });

  it("sets a view-only default, and the empty page can be the default too", () => {
    const { schema } = setup({}, { defaultTemplate: "bug" });
    fireEvent.click(screen.getByRole("button", { name: "Templates" }));
    fireEvent.click(screen.getByRole("button", { name: "Options for Empty page" }));
    // The empty page has no edit/duplicate/delete options.
    expect(screen.queryByRole("menuitem", { name: /Delete/ })).toBeNull();
    fireEvent.click(screen.getByRole("menuitemradio", { name: /For “Board” only/ }));
    expect(schema().views[0].defaultTemplate).toBe("");
    expect(schema().defaultTemplate).toBe("bug");
  });

  it("offers edit, rename, duplicate and delete for a template", () => {
    const { props, db } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Templates" }));
    fireEvent.click(screen.getByRole("button", { name: "Options for Bug report" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Duplicate/ }));
    expect(props.onDuplicateTemplate).toHaveBeenCalledWith("bug");

    fireEvent.click(screen.getByRole("button", { name: "Options for Bug report" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Rename/ }));
    const input = screen.getByRole("textbox", { name: "Template name" });
    fireEvent.change(input, { target: { value: "Bug" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(db.renameRow).toHaveBeenCalledWith("bug", "Bug");
    expect(db.renameRow).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Options for Bug report" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Delete/ }));
    expect(props.onDeleteTemplate).toHaveBeenCalledWith("bug");

    fireEvent.click(screen.getByRole("button", { name: "Options for Bug report" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Edit/ }));
    expect(props.onEditTemplate).toHaveBeenCalledWith("bug");
  });
});
