// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PageMeta } from "../lib/api";
import { editorBridge } from "../lib/editorBridge";
import { useAppStore } from "../store";
import { BuiltinPanel } from "./RightSidebar";

function meta(id: string): PageMeta {
  return { id, parentId: "", title: "Plans", icon: "", cover: "", position: 0, updatedAt: "", createdAt: "", kind: "page", data: "" } as PageMeta;
}

const outline = [
  { id: "h1", text: "Goals", level: 1 },
  { id: "h2", text: "Budget", level: 2 },
  { id: "h3", text: "Timeline", level: 2 },
];

beforeEach(() => {
  useAppStore.setState({
    workspace: { id: "ws", name: "W" },
    pages: [meta("pg_a")],
    activePageId: "pg_a",
    documents: { pg_a: { ...meta("pg_a"), docJson: "[]", revision: 1, wordCount: 0, blockCount: 0 } },
    outline,
    activeHeading: null,
    backlinks: [],
  } as never);
});

afterEach(cleanup);

describe("outline follows reading", () => {
  it("marks the heading being read", () => {
    render(<BuiltinPanel tab="outline" />);
    expect(screen.queryByRole("button", { current: "location" })).toBeNull();
    act(() => useAppStore.getState().setActiveHeading("pg_a", "h2"));
    const current = screen.getByRole("button", { current: "location" });
    expect(current.textContent).toContain("Budget");
    expect(current.className).toContain("is-current");
  });

  it("ignores a heading from another page", () => {
    useAppStore.setState({ activeHeading: { pageId: "pg_other", id: "h2" } } as never);
    render(<BuiltinPanel tab="outline" />);
    expect(screen.queryByRole("button", { current: "location" })).toBeNull();
    useAppStore.getState().setActiveHeading("pg_other", "h3");
    expect(useAppStore.getState().activeHeading).toEqual({ pageId: "pg_other", id: "h2" });
  });

  it("marks a clicked heading at once and scrolls the editor to it", () => {
    const scrollToBlock = vi.fn();
    const off = editorBridge.register("pg_a", { getJSON: () => "[]", scrollToBlock } as never);
    render(<BuiltinPanel tab="outline" />);
    fireEvent.click(screen.getByRole("button", { name: /Timeline/ }));
    expect(scrollToBlock).toHaveBeenCalledWith("h3");
    expect(screen.getByRole("button", { current: "location" }).textContent).toContain("Timeline");
    off();
  });

  it("shows one marker under the heading being read", () => {
    const { container } = render(<BuiltinPanel tab="outline" />);
    const marker = container.querySelector(".outline-marker")!;
    expect(marker.classList.contains("is-shown")).toBe(false);
    act(() => useAppStore.getState().setActiveHeading("pg_a", "h2"));
    expect(marker.classList.contains("is-shown")).toBe(true);
    act(() => useAppStore.getState().setActiveHeading("pg_a", ""));
    expect(marker.classList.contains("is-shown")).toBe(false);
  });
});
