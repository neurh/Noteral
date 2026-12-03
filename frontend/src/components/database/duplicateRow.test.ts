import { describe, expect, it } from "vitest";
import { newView, parseRowValues, parseSchema, serializeRowValues, serializeSchema, type DatabaseSchema, type Property } from "../../lib/database";
import type { PageMeta } from "../../lib/api";
import { useAppStore } from "../../store";
import { relationValuesForCopy } from "./relationData";
import { duplicateDatabaseRow } from "./useDatabase";

function page(id: string, kind: "database" | "page", data: string, parentId = ""): PageMeta {
  return { id, parentId, title: id, icon: "", cover: "", position: 0, updatedAt: "", createdAt: "", kind, data } as PageMeta;
}

function schema(properties: Property[]): string {
  const value: DatabaseSchema = { version: 1, titleName: "Name", properties, views: [] };
  value.views = [newView("table", value, "All")];
  return serializeSchema(value);
}

const valuesOf = (id: string) => parseRowValues(useAppStore.getState().pages.find((p) => p.id === id)?.data);

/**
 * Tasks ↔ Projects, two-way. With `projectHoldsOne`, a project links to a
 * single task. The copy made by duplicatePage carries the original's data,
 * as the backend does.
 */
function seed(projectHoldsOne: boolean) {
  let copies = 0;
  useAppStore.setState({
    pages: [
      page("tasks", "database", schema([{ id: "proj", name: "Project", type: "relation", relation: { databaseId: "projects", syncedPropertyId: "back" } } as Property])),
      page(
        "projects",
        "database",
        schema([
          { id: "back", name: "Tasks", type: "relation", relation: { databaseId: "tasks", syncedPropertyId: "proj", ...(projectHoldsOne ? { limit: "one" as const } : {}) } } as Property,
        ]),
      ),
      page("t1", "page", serializeRowValues({ proj: ["p1"], note: "keep me" }), "tasks"),
      page("p1", "page", serializeRowValues({ back: ["t1"] }), "projects"),
    ],
    setPageData: async (pageId: string, data: string) => {
      useAppStore.setState((state) => ({ pages: state.pages.map((p) => (p.id === pageId ? { ...p, data } : p)) }));
    },
    duplicatePage: async (pageId: string) => {
      const source = useAppStore.getState().pages.find((p) => p.id === pageId);
      if (!source) return null;
      copies += 1;
      const id = `${pageId}_copy${copies}`;
      useAppStore.setState((state) => ({ pages: [...state.pages, { ...source, id, title: `Copy of ${source.title}` }] }));
      return id;
    },
  } as never);
}

describe("duplicating a row", () => {
  it("links the pages it points to back to the copy", async () => {
    seed(false);
    const copy = await duplicateDatabaseRow("tasks", "t1");
    expect(copy).toBe("t1_copy1");
    expect(valuesOf("t1_copy1")).toEqual({ proj: ["p1"], note: "keep me" });
    expect(valuesOf("p1").back).toEqual(["t1", "t1_copy1"]);
    expect(valuesOf("t1").proj).toEqual(["p1"]);
  });

  it("does not take a single-link partner away from the original", async () => {
    seed(true);
    const copy = await duplicateDatabaseRow("tasks", "t1");
    expect(valuesOf(copy!)).toEqual({ note: "keep me" });
    expect(valuesOf("p1").back).toEqual(["t1"]);
    expect(valuesOf("t1").proj).toEqual(["p1"]);
  });

  it("does nothing more when the copy failed", async () => {
    seed(false);
    useAppStore.setState({ duplicatePage: async () => null } as never);
    expect(await duplicateDatabaseRow("tasks", "t1")).toBeNull();
    expect(valuesOf("p1").back).toEqual(["t1"]);
  });
});

describe("relationValuesForCopy", () => {
  it("returns the same values when nothing has to go", () => {
    seed(false);
    const values = { proj: ["p1"] };
    const db = parseSchema(useAppStore.getState().pages[0].data);
    expect(relationValuesForCopy("tasks", db, values)).toBe(values);
  });

  it("drops only the links to single-link partners", () => {
    seed(true);
    const values = { proj: ["p1"], note: "x" };
    const db = parseSchema(useAppStore.getState().pages[0].data);
    const kept = relationValuesForCopy("tasks", db, values);
    expect(kept).toEqual({ note: "x" });
    expect(values).toEqual({ proj: ["p1"], note: "x" });
  });
});
