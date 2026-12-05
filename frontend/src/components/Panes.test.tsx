// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LayoutNode, PaneNode } from "../lib/panes";
import { useAppStore } from "../store";

// Count mounts of each pane's editor stack: a remount is what showed as the pane flashing.
const mounts = new Map<string, number>();
vi.mock("./EditorStack", () => ({
  EditorStack: ({ pane }: { pane: PaneNode }) => {
    useEffect(() => {
      mounts.set(pane.id, (mounts.get(pane.id) ?? 0) + 1);
    }, [pane.id]);
    return <div data-testid={`stack-${pane.id}`} />;
  },
}));
vi.mock("./TabStrip", () => ({ TabStrip: () => null }));
vi.mock("./PageHeader", () => ({ PageHeader: () => null }));

const { Panes } = await import("./Panes");

const first: PaneNode = { type: "pane", id: "p1", tabs: ["home:a"], activeTabId: "home:a" };
const second: PaneNode = { type: "pane", id: "p2", tabs: ["home:b"], activeTabId: "home:b" };
const split: LayoutNode = { type: "split", id: "s1", dir: "row", sizes: [0.5, 0.5], children: [first, second] };

function setLayout(layout: LayoutNode, extra: Record<string, unknown> = {}) {
  act(() => useAppStore.setState({ layout, focusedPaneId: "p1", maximizedPaneId: "", focusMode: false, ...extra } as never));
}

beforeEach(() => {
  mounts.clear();
  useAppStore.setState({ layout: first, focusedPaneId: "p1", maximizedPaneId: "", focusMode: false } as never);
});

afterEach(cleanup);

describe("Panes", () => {
  it("keeps a pane mounted when it is split and when the other half closes", () => {
    const view = render(<Panes />);
    expect(mounts.get("p1")).toBe(1);
    setLayout(split);
    expect(mounts.get("p1")).toBe(1);
    expect(mounts.get("p2")).toBe(1);
    expect(view.container.querySelectorAll(".pane-splitter")).toHaveLength(1);
    setLayout(first);
    expect(mounts.get("p1")).toBe(1);
    expect(view.queryByTestId("stack-p2")).toBeNull();
    expect(view.container.querySelectorAll(".pane-splitter")).toHaveLength(0);
  });

  it("keeps every pane mounted while one is maximized, and hides the others", () => {
    const view = render(<Panes />);
    setLayout(split);
    setLayout(split, { maximizedPaneId: "p2" });
    const slot = (id: string) => view.getByTestId(`stack-${id}`).closest(".pane-slot") as HTMLElement;
    expect(slot("p1").style.display).toBe("none");
    expect(slot("p2").style.display).toBe("flex");
    expect(slot("p2").style.width).toBe("100%");
    expect(view.container.querySelectorAll(".pane-splitter")).toHaveLength(0);
    setLayout(split);
    expect(mounts.get("p1")).toBe(1);
    expect(mounts.get("p2")).toBe(1);
    expect(slot("p2").style.left).toBe("calc(50% + 1px)");
  });
});
