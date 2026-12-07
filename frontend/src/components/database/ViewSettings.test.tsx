// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultSchema, newView, type DatabaseSchema, type DatabaseView } from "../../lib/database";
import type { DatabaseApi } from "./useDatabase";
import { ViewSettings, switchLayout } from "./ViewSettings";

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

afterEach(cleanup);

function setup(type: DatabaseView["type"]) {
  const schema = defaultSchema();
  const view = { ...newView(type, schema), hidden: [] };
  schema.views = [view];
  const db = { schema, rows: [], locked: false, updateSchema: vi.fn() } as unknown as DatabaseApi;
  render(<ViewSettings db={db} view={view} anchor={document.body} onClose={() => {}} onDuplicate={() => {}} initialPage="properties" />);
  return { schema, view };
}

const row = (name: string) => screen.getByText(name, { selector: ".db-settings-prop-name" }).closest(".db-settings-prop")!;

describe("view settings: properties", () => {
  it("lets a table move its title", () => {
    setup("table");
    expect(row("Name").getAttribute("data-reorder-id")).toBe("title");
    expect(row("Status").getAttribute("data-reorder-id")).toBeTruthy();
  });

  it.each(["board", "list", "gallery", "calendar"] as const)("pins the title at the top of a %s", (type) => {
    const { schema } = setup(type);
    const title = row("Name");
    expect(title.getAttribute("data-reorder-id")).toBeNull();
    expect(title.classList.contains("is-movable")).toBe(false);
    expect(title.parentElement!.firstElementChild).toBe(title);
    for (const property of schema.properties) expect(row(property.name).getAttribute("data-reorder-id")).toBe(property.id);
  });
});

describe("switchLayout", () => {
  it("starts a view that becomes a calendar as titles only", () => {
    const schema: DatabaseSchema = defaultSchema();
    const view = schema.views[0];
    const db = { updateSchema: (change: (target: DatabaseSchema) => void) => change(schema) } as unknown as DatabaseApi;
    switchLayout(db, view.id, "calendar");
    expect(view.type).toBe("calendar");
    expect(view.hidden).toEqual(schema.properties.map((p) => p.id));
  });
});
