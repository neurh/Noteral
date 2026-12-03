// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const closeAnyway = vi.fn(async () => undefined);

vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return { ...actual, api: { ...actual.api, closeAnyway: () => closeAnyway() } };
});

import { shouldHoldUnload, useAppStore, type LoadedDocument } from "../store";
import { CloseBlockedDialog } from "./CloseBlockedDialog";

afterEach(cleanup);

function doc(id: string, title: string, overrides: Partial<LoadedDocument>): LoadedDocument {
  return {
    id, kind: "page", workspaceId: "ws_default", parentId: "", title, icon: "", cover: "", docJson: "[]",
    loadVersion: 1, revision: 1, createdAt: "", updatedAt: "", saveState: "saved", wordCount: 0, blockCount: 0,
    ...overrides,
  } as LoadedDocument;
}

const selectPage = vi.fn(async () => undefined);

beforeEach(() => {
  closeAnyway.mockClear();
  selectPage.mockClear();
  useAppStore.setState({
    closeBlocked: true,
    pages: [],
    documents: {
      pg_a: doc("pg_a", "Roadmap", { saveState: "error", error: "disk I/O error" }),
      pg_b: doc("pg_b", "Plans", { saveState: "error", error: "ERR_CONFLICT: x", conflict: { seenRevision: 4 } }),
      pg_c: doc("pg_c", "Fine", {}),
    },
    selectPage,
  } as never);
});

describe("CloseBlockedDialog", () => {
  it("lists each unsaved page with what went wrong", () => {
    render(<CloseBlockedDialog />);
    expect(screen.getByText("Some changes aren't saved")).toBeTruthy();
    expect(screen.getByText("Roadmap")).toBeTruthy();
    expect(screen.getByText("Disk I/O error.")).toBeTruthy();
    expect(screen.getByText("Plans")).toBeTruthy();
    expect(screen.getByText("Changed somewhere else while you were editing.")).toBeTruthy();
    expect(screen.queryByText("Fine")).toBeNull();
  });

  it("goes back to the page that was picked", () => {
    render(<CloseBlockedDialog />);
    fireEvent.click(screen.getByText("Plans"));
    expect(useAppStore.getState().closeBlocked).toBe(false);
    expect(selectPage).toHaveBeenCalledWith("pg_b");
  });

  it("closes without saving only when asked, and stops holding the window", () => {
    render(<CloseBlockedDialog />);
    expect(shouldHoldUnload()).toBe(true);
    fireEvent.click(screen.getByText("Close without saving"));
    expect(closeAnyway).toHaveBeenCalledTimes(1);
    expect(shouldHoldUnload()).toBe(false);
  });

  it("renders nothing when no close is pending", () => {
    useAppStore.setState({ closeBlocked: false } as never);
    const { container } = render(<CloseBlockedDialog />);
    expect(container.innerHTML).toBe("");
  });
});
