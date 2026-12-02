import { beforeEach, describe, expect, it } from "vitest";
import { newView, parseSchema, serializeSchema, type DatabaseSchema } from "../../lib/database";
import type { PageMeta } from "../../lib/api";
import { useAppStore } from "../../store";
import { partnerOf, setTwoWay } from "./relationOps";
import type { DatabaseApi } from "./useDatabase";

function page(id: string, kind: "database" | "page", data: string, parentId = ""): PageMeta {
  return { id, parentId, title: id === "tasks" ? "Tasks" : id === "projects" ? "Projects" : id, icon: "", cover: "", position: 0, updatedAt: "", createdAt: "", kind, data } as PageMeta;
}

const schemaOf = (id: string) => parseSchema(useAppStore.getState().pages.find((p) => p.id === id)?.data);

/** A database api that reads and writes the store, like useDatabase does. */
function api(id: string): DatabaseApi {
  return {
    get meta() {
      return useAppStore.getState().pages.find((p) => p.id === id);
    },
    get schema() {
      return schemaOf(id);
    },
    updateSchema: (change: (schema: DatabaseSchema) => DatabaseSchema | void) => {
      const draft = structuredClone(schemaOf(id));
      void useAppStore.getState().setPageData(id, serializeSchema(change(draft) ?? draft));
    },
  } as unknown as DatabaseApi;
}

function seed(relationTo: string) {
  const schema: DatabaseSchema = { version: 1, titleName: "Name", properties: [{ id: "rel", name: "Link", type: "relation", relation: { databaseId: relationTo } }], views: [] };
  schema.views = [newView("table", schema, "All")];
  const empty: DatabaseSchema = { version: 1, titleName: "Name", properties: [], views: [] };
  empty.views = [newView("table", empty, "All")];
  useAppStore.setState({
    pages: [
      page("tasks", "database", serializeSchema(schema)),
      page("projects", "database", serializeSchema(empty)),
      page("t1", "page", JSON.stringify({ rel: relationTo === "tasks" ? ["t2"] : ["p1"] }), "tasks"),
      page("t2", "page", "", "tasks"),
      page("p1", "page", "", "projects"),
    ],
    setPageData: async (pageId: string, data: string) => {
      useAppStore.setState((state) => ({ pages: state.pages.map((p) => (p.id === pageId ? { ...p, data } : p)) }));
    },
  } as never);
}

describe("two-way relations", () => {
  beforeEach(() => seed("projects"));

  it("adds the partner on the other database and removes it again when turned off", () => {
    const db = api("tasks");
    setTwoWay(db, "rel", true);
    const partner = schemaOf("projects").properties.filter((p) => p.type === "relation");
    expect(partner).toHaveLength(1);
    expect(partner[0].relation).toEqual({ databaseId: "tasks", syncedPropertyId: "rel" });
    expect(partnerOf(db.schema.properties[0])?.property.id).toBe(partner[0].id);
    setTwoWay(db, "rel", false);
    expect(schemaOf("projects").properties).toHaveLength(0);
    expect(db.schema.properties[0].relation?.syncedPropertyId).toBeUndefined();
  });

  it("never piles up partner properties when toggled again and again", () => {
    const db = api("tasks");
    for (let i = 0; i < 4; i++) {
      setTwoWay(db, "rel", true);
      setTwoWay(db, "rel", false);
    }
    setTwoWay(db, "rel", true);
    expect(schemaOf("projects").properties.filter((p) => p.type === "relation")).toHaveLength(1);
  });

  it("does the same for a relation to its own database", () => {
    seed("tasks");
    const db = api("tasks");
    for (let i = 0; i < 3; i++) {
      setTwoWay(db, "rel", true);
      expect(schemaOf("tasks").properties.filter((p) => p.type === "relation")).toHaveLength(2);
      setTwoWay(db, "rel", false);
      expect(schemaOf("tasks").properties.map((p) => p.id)).toEqual(["rel"]);
    }
  });

  it("reuses a leftover one-way partner instead of adding another", () => {
    const db = api("tasks");
    setTwoWay(db, "rel", true);
    const partnerId = schemaOf("projects").properties[0].id;
    // An old version left the partner behind, unlinked.
    useAppStore.getState().setPageData("tasks", serializeSchema({ ...schemaOf("tasks"), properties: [{ id: "rel", name: "Link", type: "relation", relation: { databaseId: "projects" } }] }));
    setTwoWay(db, "rel", true);
    const relations = schemaOf("projects").properties.filter((p) => p.type === "relation");
    expect(relations.map((p) => p.id)).toEqual([partnerId]);
    expect(relations[0].relation?.syncedPropertyId).toBe("rel");
  });
});
