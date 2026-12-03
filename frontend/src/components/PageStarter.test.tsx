// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PageMeta } from "../lib/api";
import { useAppStore } from "../store";
import { PageStarter, resetPageStarterForTests } from "./PageStarter";

function meta(id: string, title: string, parentId = "", kind = "page"): PageMeta {
  return { id, parentId, title, icon: "", cover: "", position: 0, updatedAt: "", createdAt: "", kind, data: "" } as PageMeta;
}

const folder = meta("fd_t", "Templates", "", "folder");
const templates = ["Meeting", "Journal", "Project", "Reading", "Trip"].map((title, i) => meta(`tp_${i}`, title, folder.id));
const applyTemplate = vi.fn();

function setup(withTemplates = true) {
  useAppStore.setState({ pages: [meta("pg_a", ""), ...(withTemplates ? [folder, ...templates] : [])], applyTemplate } as never);
}

beforeEach(() => {
  resetPageStarterForTests();
  applyTemplate.mockReset().mockResolvedValue(true);
  setup();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("PageStarter", () => {
  it("offers four templates and More… on a blank page", () => {
    render(<PageStarter pageId="pg_a" blank readOnly={false} />);
    expect(screen.getByRole("group", { name: "Start with a template" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Meeting" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reading" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Trip" })).toBeNull();
    expect(screen.getByRole("button", { name: "More…" })).toBeTruthy();
  });

  it("is hidden without templates, on a locked page, with text and on a template", () => {
    setup(false);
    const { rerender } = render(<PageStarter pageId="pg_a" blank readOnly={false} />);
    expect(screen.queryByRole("group")).toBeNull();
    setup();
    rerender(<PageStarter pageId="pg_a" blank readOnly />);
    expect(screen.queryByRole("group")).toBeNull();
    rerender(<PageStarter pageId="pg_a" blank={false} readOnly={false} />);
    expect(screen.queryByRole("group")).toBeNull();
    rerender(<PageStarter pageId="tp_0" blank readOnly={false} />);
    expect(screen.queryByRole("group")).toBeNull();
  });

  it("fills the page from the chosen template", async () => {
    render(<PageStarter pageId="pg_a" blank readOnly={false} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Journal" }));
    });
    expect(applyTemplate).toHaveBeenCalledWith("tp_1", "pg_a");
  });

  it("fades out once the page has text", () => {
    vi.useFakeTimers();
    const { rerender } = render(<PageStarter pageId="pg_a" blank readOnly={false} />);
    rerender(<PageStarter pageId="pg_a" blank={false} readOnly={false} />);
    expect(screen.getByRole("group").className).toContain("is-leaving");
    act(() => vi.advanceTimersByTime(130));
    expect(screen.queryByRole("group")).toBeNull();
  });

  it("stays dismissed for that page", () => {
    vi.useFakeTimers();
    render(<PageStarter pageId="pg_a" blank readOnly={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Hide templates for this page" }));
    act(() => vi.advanceTimersByTime(130));
    expect(screen.queryByRole("group")).toBeNull();
    cleanup();
    render(<PageStarter pageId="pg_a" blank readOnly={false} />);
    expect(screen.queryByRole("group")).toBeNull();
  });
});
