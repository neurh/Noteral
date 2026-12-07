// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { DatabaseRow, DatabaseSchema, DatabaseView } from "../../lib/database";
import { DbGraphView } from "./DbGraphView";
import { GraphSettings } from "./GraphSettings";
import type { DatabaseApi } from "./useDatabase";

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  window.matchMedia ??= ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as unknown as typeof window.matchMedia;
  // jsdom has no canvas: the graph draws nothing, but everything around it renders.
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement["getContext"];
});
afterEach(cleanup);

const schema = {
  version: 1,
  titleName: "Name",
  views: [],
  properties: [
    {
      id: "status",
      name: "Status",
      type: "status",
      options: [
        { id: "todo", name: "Not started", color: "default", group: "todo" },
        { id: "doing", name: "In progress", color: "blue", group: "inProgress" },
      ],
    },
    { id: "deps", name: "Depends on", type: "relation", relation: { databaseId: "db" } },
  ],
} as DatabaseSchema;

function row(id: string, title: string, values: DatabaseRow["values"] = {}): DatabaseRow {
  return { id, meta: { id, parentId: "db", title, icon: "", cover: "", position: 0, updatedAt: "", kind: "page", data: "", createdAt: "" }, values };
}

const rows = [row("a", "Write spec", { status: "doing", deps: ["b"] }), row("b", "Research", { status: "todo" }), row("c", "Ship it")];
const view = { id: "v", name: "Graph", type: "graph", filters: [], sorts: [], graph: { pageLinks: false } } as unknown as DatabaseView;

function api(overrides: Partial<DatabaseApi> = {}): DatabaseApi {
  return { schema, rows, openRow: vi.fn(), updateSchema: vi.fn(), ...overrides } as unknown as DatabaseApi;
}

describe("DbGraphView", () => {
  it("summarises rows, connections and legend colours", () => {
    const { container } = render(<DbGraphView db={api()} view={view} rows={rows} inline />);
    expect(container.querySelector(".db-graph-counts")?.textContent).toBe("3 rows1 connection");
    expect(screen.getByText("In progress")).toBeTruthy();
    expect(screen.getByText("No Status")).toBeTruthy();
    expect(container.querySelector(".db-graph-stage")?.getAttribute("style")).toContain("height: 420px");
  });

  it("uses a chosen height on a page database instead of filling the pane", () => {
    const sized = { ...view, graph: { pageLinks: false, height: 640 } } as DatabaseView;
    const { container } = render(<DbGraphView db={api()} view={sized} rows={rows} />);
    expect(container.querySelector(".db-graph-stage")?.getAttribute("style")).toContain("height: 640px");
  });

  it("finds rows and reports the match count", () => {
    render(<DbGraphView db={api()} view={view} rows={rows} inline />);
    const find = screen.getByLabelText("Find in graph");
    fireEvent.change(find, { target: { value: "re" } });
    expect(screen.getByText("1/1")).toBeTruthy();
    fireEvent.change(find, { target: { value: "zzz" } });
    expect(screen.getByText("None")).toBeTruthy();
  });

  it("draws rows with nothing joining them quietly, with no note", () => {
    const loose = [row("a", "One"), row("b", "Two")];
    const { container } = render(<DbGraphView db={api({ rows: loose })} view={view} rows={loose} inline onOpenSettings={vi.fn()} />);
    expect(screen.queryByRole("note")).toBeNull();
    expect(container.textContent).not.toContain("Nothing joins");
    expect(container.querySelector(".db-graph-counts")?.textContent).toBe("2 rows0 connections");
  });

  it("opens a row from the keyboard instead of showing a card", () => {
    const openRow = vi.fn();
    const { container } = render(<DbGraphView db={api({ openRow })} view={view} rows={rows} inline />);
    const stage = container.querySelector(".db-graph-stage")!;
    // From nothing, an arrow picks the best-connected row.
    fireEvent.keyDown(stage, { key: "ArrowRight" });
    fireEvent.keyDown(stage, { key: "Enter" });
    expect(openRow).toHaveBeenCalledWith("a");
    expect(container.querySelector("aside, [class*='card']")).toBeNull();
  });

  it("focuses on a row's neighbourhood and steps back with Escape", () => {
    const { container } = render(<DbGraphView db={api()} view={view} rows={rows} inline />);
    const stage = container.querySelector(".db-graph-stage")!;
    fireEvent.keyDown(stage, { key: "ArrowRight" });
    fireEvent.keyDown(stage, { key: "Enter", shiftKey: true });
    expect(screen.getByRole("group", { name: "Focus" }).textContent).toContain("Around Write spec");
    // Write spec + Research, one hop: Ship it is out of the local graph.
    expect(container.querySelector(".db-graph-counts")?.textContent).toBe("2 rows1 connection");
    fireEvent.click(screen.getByRole("button", { name: "2" }));
    expect(screen.getByRole("button", { name: "2" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.keyDown(stage, { key: "Escape" });
    expect(screen.queryByRole("group", { name: "Focus" })).toBeNull();
    expect(container.querySelector(".db-graph-counts")?.textContent).toBe("3 rows1 connection");
  });

  it("hides a node and brings it back", () => {
    const { container } = render(<DbGraphView db={api()} view={view} rows={rows} inline />);
    const stage = container.querySelector(".db-graph-stage")!;
    fireEvent.keyDown(stage, { key: "ArrowRight" });
    fireEvent.keyDown(stage, { key: "h" });
    expect(container.querySelector(".db-graph-counts")?.textContent).toContain("2 rows0 connections");
    fireEvent.click(screen.getByText("Show 1 hidden"));
    expect(container.querySelector(".db-graph-counts")?.textContent).toBe("3 rows1 connection");
  });

  it("says when every row is hidden as unconnected", () => {
    const loose = [row("a", "One")];
    const hiding = { ...view, graph: { pageLinks: false, orphans: false } } as DatabaseView;
    render(<DbGraphView db={api({ rows: loose })} view={hiding} rows={loose} />);
    expect(screen.getByText(/unconnected rows are hidden/)).toBeTruthy();
  });

  it("offers a new row in an empty database and explains filtered ones", () => {
    const onAddRow = vi.fn();
    const { unmount } = render(<DbGraphView db={api({ rows: [] })} view={view} rows={[]} onAddRow={onAddRow} />);
    fireEvent.click(screen.getByText("New row"));
    expect(onAddRow).toHaveBeenCalled();
    unmount();
    render(<DbGraphView db={api()} view={view} rows={[]} onAddRow={onAddRow} />);
    expect(screen.getByText("No rows match this view’s filters.")).toBeTruthy();
    expect(screen.queryByText("New row")).toBeNull();
  });
});

describe("GraphSettings", () => {
  it("saves only the changed settings", () => {
    let stored: DatabaseSchema = { ...schema, views: [view] };
    const updateSchema = vi.fn((change: (draft: DatabaseSchema) => DatabaseSchema | void) => {
      const draft = structuredClone(stored);
      stored = change(draft) ?? draft;
    });
    render(<GraphSettings db={api({ updateSchema })} view={view} />);
    fireEvent.click(screen.getByRole("switch", { name: "Depends on" }));
    expect(stored.views[0].graph).toEqual({ relations: [], pageLinks: false });
    fireEvent.change(screen.getByLabelText("Colour by"), { target: { value: "" } });
    expect(stored.views[0].graph).toMatchObject({ colorBy: "" });
  });
});
