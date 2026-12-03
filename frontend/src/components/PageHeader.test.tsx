// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@wailsio/runtime", () => ({ Window: {}, Events: { On: () => () => undefined }, Browser: {} }));

const menuAt = vi.fn();
vi.mock("../lib/popups", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/popups")>();
  return { ...actual, popups: { ...actual.popups, menuAt: (...args: unknown[]) => menuAt(...args) } };
});

import { useAppStore } from "../store";
import { foldTrail, PageHeader } from "./PageHeader";

function meta(id: string, title: string, parentId = "", extra: Record<string, unknown> = {}) {
  return { id, parentId, title, icon: "", cover: "", position: 0, updatedAt: "", kind: "page", data: "", createdAt: "", ...extra };
}

const selectPage = vi.fn();
const movePage = vi.fn().mockResolvedValue(undefined);
const notify = vi.fn();

function setPages(pages: ReturnType<typeof meta>[], active: string) {
  useAppStore.setState({ workspace: { id: "ws" } as never, pages: pages as never, activePageId: active, history: [active], historyIndex: 0, favorites: [] });
}

beforeEach(() => {
  selectPage.mockClear();
  movePage.mockClear();
  notify.mockClear();
  menuAt.mockClear();
  useAppStore.setState({ selectPage, movePage, notify } as never);
});

afterEach(() => {
  cleanup();
});

function crumbTitles() {
  const nav = screen.getByRole("navigation", { name: "Breadcrumb" });
  return within(nav)
    .getAllByRole("button")
    .map((button) => button.textContent);
}

describe("foldTrail", () => {
  it("keeps short trails whole and folds the middle of long ones", () => {
    expect(foldTrail([1, 2, 3])).toEqual({ head: [], hidden: [], tail: [1, 2, 3] });
    expect(foldTrail([1, 2, 3, 4, 5])).toEqual({ head: [1], hidden: [2, 3], tail: [4, 5] });
  });
});

describe("PageHeader breadcrumb", () => {
  it("lists ancestors outermost first, ending at the current page", () => {
    setPages([meta("a", "Projects", "", { kind: "folder" }), meta("b", "Q3", "a"), meta("c", "Launch plan", "b")], "c");
    render(<PageHeader />);
    expect(crumbTitles()).toEqual(["Projects", "Q3", "Launch plan"]);
    const current = screen.getByRole("button", { name: "Launch plan" });
    expect(current.getAttribute("aria-current")).toBe("page");
  });

  it("opens an ancestor when its crumb is clicked", () => {
    setPages([meta("a", "Projects", "", { kind: "folder" }), meta("b", "Q3", "a")], "b");
    render(<PageHeader />);
    fireEvent.click(screen.getByRole("button", { name: "Projects" }));
    expect(selectPage).toHaveBeenCalledWith("a");
  });

  it("folds five ancestors into first, …, and the last two", () => {
    setPages(
      [meta("p1", "One"), meta("p2", "Two", "p1"), meta("p3", "Three", "p2"), meta("p4", "Four", "p3"), meta("p5", "Five", "p4"), meta("here", "Here", "p5")],
      "here",
    );
    render(<PageHeader />);
    expect(crumbTitles()).toEqual(["One", "…", "Four", "Five", "Here"]);
    fireEvent.click(screen.getByRole("button", { name: "Show 2 more pages in the path" }));
    expect(menuAt).toHaveBeenCalledTimes(1);
    const items = menuAt.mock.calls[0][1] as Array<{ label: string; run: () => void }>;
    expect(items.map((item) => item.label)).toEqual(["Two", "Three"]);
    items[1].run();
    expect(selectPage).toHaveBeenCalledWith("p3");
  });

  it("marks the parent crumb so a narrow header can keep only it", () => {
    setPages([meta("a", "Projects"), meta("b", "Q3", "a"), meta("c", "Launch", "b")], "c");
    const { container } = render(<PageHeader />);
    const parents = container.querySelectorAll(".page-crumb-item.is-parent");
    expect(parents).toHaveLength(1);
    expect(parents[0].textContent).toBe("Q3");
  });

  it("does not redraw the trail on an autosave", () => {
    setPages([meta("a", "Projects"), meta("b", "Q3", "a")], "b");
    render(<PageHeader />);
    const before = screen.getByRole("button", { name: "Projects" });
    act(() => {
      useAppStore.setState((state) => ({ pages: state.pages.map((page) => ({ ...page, updatedAt: "later" })) }));
    });
    expect(screen.getByRole("button", { name: "Projects" })).toBe(before);
  });
});

describe("PageHeader menu", () => {
  it("copies the page link", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    setPages([meta("a", "Projects")], "a");
    render(<PageHeader />);
    fireEvent.click(screen.getByRole("button", { name: "Page actions" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Copy link" }));
    });
    expect(writeText).toHaveBeenCalledWith("noteral://page/a");
    expect(notify).toHaveBeenCalledWith("Link copied.", "success");
  });

  it("moves the page into the page picked", async () => {
    setPages([meta("a", "Inbox"), meta("b", "Projects", "", { kind: "folder" }), meta("c", "Draft", "a")], "c");
    render(<PageHeader />);
    fireEvent.click(screen.getByRole("button", { name: "Page actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Move to…" }));
    const dialog = screen.getByRole("dialog");
    // Its current parent and the page itself are not offered.
    expect(within(dialog).queryByText("Inbox")).toBeNull();
    expect(within(dialog).queryByText("Draft")).toBeNull();
    await act(async () => {
      fireEvent.click(within(dialog).getByText("Projects"));
    });
    expect(movePage).toHaveBeenCalledWith("c", "b", "");
    expect(notify).toHaveBeenCalledWith("Moved “Draft” to “Projects”.", "success");
  });

  it("disables Move to… on a locked page", () => {
    setPages([meta("a", "Projects", "", { data: JSON.stringify({ readOnly: true }) })], "a");
    render(<PageHeader />);
    fireEvent.click(screen.getByRole("button", { name: "Page actions" }));
    expect((screen.getByRole("menuitem", { name: "Move to…" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
