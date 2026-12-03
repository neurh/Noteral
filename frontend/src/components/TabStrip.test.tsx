// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PageMeta } from "../lib/api";
import { useAppStore } from "../store";
import { TabStrip, tabSaveDot } from "./TabStrip";

function meta(id: string, title: string): PageMeta {
  return { id, parentId: "", title, icon: "", cover: "", position: 0, updatedAt: "", createdAt: "", kind: "page", data: "" } as PageMeta;
}

function doc(id: string, title: string, saveState: string) {
  return { ...meta(id, title), docJson: "[]", revision: 1, wordCount: 0, blockCount: 0, saveState };
}

const pane = { type: "pane" as const, id: "pane_1", tabs: ["pg_a", "pg_b", "pg_c"], activeTabId: "pg_a" };

beforeEach(() => {
  useAppStore.setState({
    pages: [meta("pg_a", "Plans"), meta("pg_b", "Budget"), meta("pg_c", "Notes")],
    documents: { pg_a: doc("pg_a", "Plans", "dirty"), pg_b: doc("pg_b", "Budget", "error"), pg_c: doc("pg_c", "Notes", "saving") },
    layout: pane,
    activePageId: "pg_a",
  } as never);
});

afterEach(cleanup);

describe("tab save dots", () => {
  it("picks the dot from the save state", () => {
    expect(tabSaveDot("error", true)).toBe("error");
    expect(tabSaveDot("error", false)).toBe("error");
    expect(tabSaveDot("dirty", false)).toBe("pending");
    expect(tabSaveDot("saving", false)).toBe("pending");
    expect(tabSaveDot("dirty", true)).toBeNull();
    expect(tabSaveDot("saved", false)).toBeNull();
    expect(tabSaveDot(undefined, false)).toBeNull();
  });

  it("marks a failed save on a background tab and says so", () => {
    render(<TabStrip pane={pane} />);
    const tabs = screen.getAllByRole("tab");
    const budget = tabs.find((tab) => tab.textContent?.includes("Budget"))!;
    expect(budget.querySelector(".tab-state.is-error")).toBeTruthy();
    expect(budget.getAttribute("title")).toBe("Budget (not saved)");
    expect(screen.getByRole("button", { name: "Close Budget (not saved)" })).toBeTruthy();
  });

  it("shows nothing on the tab in front while it saves, and grey behind", () => {
    render(<TabStrip pane={pane} />);
    const tabs = screen.getAllByRole("tab");
    const plans = tabs.find((tab) => tab.textContent?.includes("Plans"))!;
    const notes = tabs.find((tab) => tab.textContent?.includes("Notes"))!;
    expect(plans.querySelector(".tab-state")).toBeNull();
    expect(notes.querySelector(".tab-state.is-pending")).toBeTruthy();
    expect(notes.getAttribute("title")).toBe("Notes");
  });
});
