import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PageMeta } from "../../lib/api";
import { newView, parseRowValues, parseSchema, rowsOf, serializeRowValues, serializeSchema, type DatabaseSchema, type Property } from "../../lib/database";
import { useAppStore } from "../../store";
import { addRowFromTemplate, createDatabaseTemplate, databaseTemplates, deleteDatabaseTemplate, duplicateDatabaseTemplate } from "./templateActions";

function page(id: string, kind: "database" | "page", data = "", parentId = "", title = id): PageMeta {
  return { id, parentId, title, icon: "", cover: "", position: 0, updatedAt: "", createdAt: "", kind, data } as PageMeta;
}

function schema(extra: Partial<DatabaseSchema> = {}): string {
  const value: DatabaseSchema = {
    version: 1,
    titleName: "Name",
    properties: [
      { id: "status", name: "Status", type: "select", options: [{ id: "triage", name: "Triage", color: "gray" }, { id: "done", name: "Done", color: "green" }] },
      { id: "due", name: "Due", type: "date" },
    ] as Property[],
    views: [],
  };
  value.views = [newView("table", value, "All")];
  return serializeSchema({ ...value, ...extra });
}

const state = () => useAppStore.getState();
const meta = (id: string) => state().pages.find((item) => item.id === id);
const schemaNow = () => parseSchema(meta("db")?.data);

let created: { templateId: string; options: Record<string, unknown> }[] = [];

beforeEach(() => {
  created = [];
  let next = 0;
  const add = (parentId: string, title: string, data: string) => {
    next += 1;
    const item = page(`new${next}`, "page", data, parentId, title);
    useAppStore.setState((s) => ({ pages: [...s.pages, item] }));
    return item;
  };
  useAppStore.setState({
    pages: [
      page("db", "database", schema({ templates: ["bug"] })),
      page("row", "page", serializeRowValues({ status: "done" }), "db", "A row"),
      { ...page("bug", "page", serializeRowValues({ status: "triage", due: { start: "2026-01-01" } }), "db", "Bug report"), icon: "🐞" },
    ],
    setPageData: async (pageId: string, data: string) => {
      useAppStore.setState((s) => ({ pages: s.pages.map((p) => (p.id === pageId ? { ...p, data } : p)) }));
    },
    createItem: async (_kind: string, parentId = "", options: { title?: string; data?: string } = {}) => add(parentId, options.title ?? "", options.data ?? ""),
    createFromTemplate: async (templateId: string, options: { parentId?: string; title?: string; data?: string } = {}) => {
      created.push({ templateId, options });
      return add(options.parentId ?? "", options.title ?? "", options.data ?? "");
    },
    duplicatePage: async (pageId: string) => {
      const source = meta(pageId)!;
      const copy = add(source.parentId, `Copy of ${source.title}`, source.data);
      return copy.id;
    },
    trashPage: async (pageId: string) => {
      useAppStore.setState((s) => ({ pages: s.pages.map((p) => (p.id === pageId ? { ...p, deletedAt: "now" } : p)) }));
      return true;
    },
    restorePage: vi.fn(async () => true),
    notify: vi.fn(),
  } as never);
});

describe("database template actions", () => {
  it("creates a template that is listed but never a row", async () => {
    const made = await createDatabaseTemplate("db", { title: "Meeting" });
    expect(made).toBeTruthy();
    expect(schemaNow().templates).toEqual(["bug", made!.id]);
    expect(databaseTemplates("db").map((item) => item.title)).toEqual(["Bug report", "Meeting"]);
    expect(rowsOf(state().pages, "db").map((row) => row.id)).toEqual(["row"]);
  });

  it("makes a row from a template: values copied, seed on top, body copied via createFromTemplate", async () => {
    const row = await addRowFromTemplate("db", "bug", { status: "done" });
    expect(row).toBeTruthy();
    expect(created).toHaveLength(1);
    expect(created[0].templateId).toBe("bug");
    expect(created[0].options).toMatchObject({ parentId: "db", open: false, title: "Bug report" });
    expect(parseRowValues(meta(row!.id)!.data)).toEqual({ status: "done", due: { start: "2026-01-01" } });
    // The new row is a row; the template is still a template.
    expect(rowsOf(state().pages, "db").map((item) => item.id).sort()).toEqual([row!.id, "row"].sort());
    expect(schemaNow().templates).toEqual(["bug"]);
  });

  it("refuses a page that is not under the database", async () => {
    useAppStore.setState((s) => ({ pages: [...s.pages, page("elsewhere", "page")] }));
    expect(await addRowFromTemplate("db", "elsewhere")).toBeNull();
    expect(created).toHaveLength(0);
  });

  it("duplicates a template right after the original", async () => {
    await createDatabaseTemplate("db", { title: "Second" });
    const copy = await duplicateDatabaseTemplate("db", "bug");
    expect(schemaNow().templates?.[1]).toBe(copy);
    expect(meta(copy!)?.title).toBe("Copy of Bug report");
  });

  it("deletes into the trash, keeps the id so Undo brings it back, and offers Undo", async () => {
    expect(await deleteDatabaseTemplate("db", "bug")).toBe(true);
    expect(meta("bug")?.deletedAt).toBeTruthy();
    expect(schemaNow().templates).toEqual(["bug"]);
    expect(databaseTemplates("db")).toEqual([]);
    expect(rowsOf(state().pages, "db").map((item) => item.id)).toEqual(["row"]);
    const notify = state().notify as unknown as ReturnType<typeof vi.fn>;
    expect(notify).toHaveBeenCalledWith('Template "Bug report" moved to trash.', "info", expect.objectContaining({ label: "Undo" }));
    notify.mock.calls[0][2].run();
    expect(state().restorePage).toHaveBeenCalledWith("bug", { activate: false, quiet: true });
  });
});
