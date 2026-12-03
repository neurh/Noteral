// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@wailsio/runtime", () => ({ Window: {}, Events: { On: () => () => undefined }, Browser: {} }));
// A long command list, like a workspace with plugins installed.
vi.mock("../lib/commands", () => ({
  useCommands: () =>
    Array.from({ length: 32 }, (_, index) => ({ id: `cmd-${index}`, title: `Command ${index}`, category: "Test", run: () => undefined })),
}));

import { api } from "../lib/api";
import { useAppStore } from "../store";
import { CommandPalette, usefulSnippet } from "./CommandPalette";

function meta(id: string, title: string, extra: Record<string, unknown> = {}) {
  return { id, parentId: "", title, icon: "", cover: "", position: 0, updatedAt: "", kind: "page", data: "", createdAt: "", ...extra };
}

const pages = [
  meta("projects", "Projects", { kind: "folder" }),
  meta("q3", "Q3", { parentId: "projects" }),
  meta("launch", "Launch plan", { parentId: "q3" }),
  meta("notes", "Notes"),
  meta("ideas", "Ideas"),
  meta("reading", "Reading list"),
];

const scrollIntoView = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  Element.prototype.scrollIntoView = scrollIntoView;
  scrollIntoView.mockClear();
  useAppStore.setState({
    workspace: { id: "ws" } as never,
    overlay: "palette",
    pages: pages as never,
    activePageId: "notes",
    // Newest first, as the store keeps it; "notes" is the open page.
    recent: [pages[3], pages[2], pages[5], pages[1]] as never,
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});


function input() {
  return screen.getByLabelText("Find a page or run a command") as HTMLInputElement;
}

async function type(text: string) {
  fireEvent.change(input(), { target: { value: text } });
  await act(async () => {
    vi.advanceTimersByTime(200);
  });
}

describe("CommandPalette", () => {
  it("lists recent pages in recency order, without the open page", () => {
    render(<CommandPalette />);
    const options = screen.getAllByRole("option");
    const recentTitles = options
      .filter((option) => option.id && option.querySelector(".palette-item-title"))
      .slice(0, 3)
      .map((option) => option.querySelector(".palette-item-title")!.textContent);
    expect(screen.getByText("Recent")).toBeTruthy();
    expect(recentTitles).toEqual(["Launch plan", "Reading list", "Q3"]);
    expect(screen.queryByText("Notes")).toBeNull();
    // Each recent page says where it lives.
    expect(options[0].querySelector(".palette-item-path")?.textContent).toBe("Projects / Q3");
  });

  it("renders search matches with <mark> and the page path", async () => {
    vi.spyOn(api, "search").mockResolvedValue([{ pageId: "launch", title: "Launch plan", snippet: "ship the beta in May", blockId: "b1" }] as never);
    render(<CommandPalette />);
    await type("beta");
    const row = screen.getByText("Launch plan").closest("button")!;
    expect(row.classList.contains("has-snippet")).toBe(true);
    expect(row.querySelector("mark")?.textContent).toBe("beta");
    expect(row.querySelector(".palette-item-snippet")?.textContent).toBe("ship the beta in May");
    expect(row.querySelector(".palette-item-path")?.textContent).toBe("Projects / Q3");
  });

  it("scrolls the highlighted row into view as the arrows move", async () => {
    render(<CommandPalette />);
    const count = screen.getAllByRole("option").length;
    expect(count).toBeGreaterThan(30);
    scrollIntoView.mockClear();
    for (let step = 0; step < 12; step++) fireEvent.keyDown(input(), { key: "ArrowDown" });
    expect(scrollIntoView).toHaveBeenCalled();
    const contexts = scrollIntoView.mock.contexts;
    const last = contexts[contexts.length - 1] as HTMLElement;
    expect(last.id).toBe("palette-item-12");
    expect(scrollIntoView).toHaveBeenLastCalledWith({ block: "nearest" });
  });

  it("offers to create a page only when no title matches exactly", async () => {
    vi.spyOn(api, "search").mockResolvedValue([] as never);
    const createItem = vi.fn().mockResolvedValue(null);
    useAppStore.setState({ createItem } as never);
    render(<CommandPalette />);

    await type("Ideas");
    expect(screen.queryByText(/Create page/)).toBeNull();

    await type("  ideas  ");
    expect(screen.queryByText(/Create page/)).toBeNull();

    await type("Garden log");
    const create = screen.getByText("Create page “Garden log”").closest("button")!;
    // Nothing else matches, so it is the first row and Enter runs it.
    expect(create.id).toBe("palette-item-0");
    fireEvent.keyDown(input(), { key: "Enter" });
    await act(async () => {
      vi.advanceTimersByTime(20);
    });
    expect(createItem).toHaveBeenCalledWith("page", "", { title: "Garden log" });
  });
});

describe("usefulSnippet", () => {
  it("drops empty snippets and ones that only repeat the title", () => {
    expect(usefulSnippet("  ", "Budget")).toBeUndefined();
    expect(usefulSnippet("Budget", "Budget")).toBeUndefined();
    expect(usefulSnippet("the budget for May", "Budget")).toBe("the budget for May");
  });
});
