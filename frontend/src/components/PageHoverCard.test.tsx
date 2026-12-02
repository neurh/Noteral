// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@wailsio/runtime", () => ({ Window: {} }));

import { editorBridge, type EditorHandle } from "../lib/editorBridge";
import { useAppStore } from "../store";
import { HOVER_OPEN_MS, PageHoverCard } from "./PageHoverCard";

function meta(id: string, title: string, extra: Record<string, unknown> = {}) {
  return { id, parentId: "", title, icon: "", cover: "", position: 0, updatedAt: new Date().toISOString(), kind: "page", data: "", createdAt: "", ...extra };
}

const doc = JSON.stringify([
  { id: "b1", type: "paragraph", props: {}, content: [{ type: "text", text: "Hello from the target", styles: {} }], children: [] },
]);

let unregister: (() => void) | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  useAppStore.setState({
    workspace: { id: "ws" } as never,
    pages: [meta("folder", "Projects", { kind: "folder" }), meta("target", "Roadmap", { parentId: "folder" })] as never,
  });
  unregister = editorBridge.register("target", { getJSON: () => doc } as unknown as EditorHandle);
});

afterEach(() => {
  unregister?.();
  cleanup();
  vi.useRealTimers();
});

function renderChip(pageId = "target") {
  render(
    <PageHoverCard pageId={pageId}>
      <button type="button">chip</button>
    </PageHoverCard>,
  );
  return screen.getByRole("button", { name: "chip" });
}

describe("PageHoverCard", () => {
  it("opens only after resting on the link", async () => {
    const chip = renderChip();
    fireEvent.mouseEnter(chip);
    act(() => vi.advanceTimersByTime(HOVER_OPEN_MS - 50));
    expect(screen.queryByText("Roadmap")).toBeNull();
    act(() => vi.advanceTimersByTime(60));
    expect(screen.getByText("Roadmap")).toBeTruthy();
    expect(screen.getByText("Projects")).toBeTruthy();
    await act(async () => {});
    expect(screen.getByText("Hello from the target")).toBeTruthy();
  });

  it("does not open while a mouse button is held (drag-select)", () => {
    const chip = renderChip();
    fireEvent.mouseDown(window, { buttons: 1 });
    fireEvent.mouseEnter(chip);
    act(() => vi.advanceTimersByTime(HOVER_OPEN_MS + 50));
    expect(screen.queryByText("Roadmap")).toBeNull();
    fireEvent.mouseUp(window, { buttons: 0 });
  });

  it("closes on Escape", () => {
    const chip = renderChip();
    fireEvent.mouseEnter(chip);
    act(() => vi.advanceTimersByTime(HOVER_OPEN_MS + 10));
    expect(screen.getByText("Roadmap")).toBeTruthy();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByText("Roadmap")).toBeNull();
  });

  it("lists a folder's pages instead of reading it", () => {
    const chip = renderChip("folder");
    fireEvent.mouseEnter(chip);
    act(() => vi.advanceTimersByTime(HOVER_OPEN_MS + 10));
    expect(screen.getByText("Projects")).toBeTruthy();
    expect(screen.getByText("Roadmap")).toBeTruthy();
  });
});
