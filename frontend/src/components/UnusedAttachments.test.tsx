// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const scanUnusedAssets = vi.fn();
const deleteUnusedAssets = vi.fn();

vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      scanUnusedAssets: (...args: unknown[]) => scanUnusedAssets(...args),
      deleteUnusedAssets: (...args: unknown[]) => deleteUnusedAssets(...args),
    },
  };
});

import { dialogs } from "../lib/dialogs";
import { useAppStore } from "../store";
import { UnusedAttachments, fileCountLabel } from "./UnusedAttachments";

const asset = (name: string, size: number) => ({
  path: `assets/2026/10/0123456789abcdef-${name}`,
  name,
  size,
  modTime: "2026-10-01T10:00:00Z",
});

const saveAll = vi.fn(async () => true);
const toasts: string[] = [];

function answerNextConfirm(answer: boolean) {
  return new Promise<{ title: string; message?: string; danger?: boolean }>((resolve) => {
    const stop = dialogs.subscribe(() => {
      const front = dialogs.current();
      if (front?.request.kind !== "confirm") return;
      stop();
      const request = front.request;
      dialogs.settle(front.id, answer);
      resolve(request);
    });
  });
}

beforeEach(() => {
  scanUnusedAssets.mockReset();
  deleteUnusedAssets.mockReset();
  saveAll.mockClear();
  toasts.length = 0;
  useAppStore.setState({
    workspace: { id: "ws_default", name: "Notes", createdAt: "", updatedAt: "", lastOpenedAt: "", pageCount: 1 },
    saveAll,
    notify: (message: string) => {
      toasts.push(message);
    },
  } as never);
});

afterEach(() => {
  cleanup();
  dialogs.cancelAll();
});

describe("UnusedAttachments", () => {
  it("scans only when asked, after saving open edits", async () => {
    scanUnusedAssets.mockResolvedValue({ assets: [], totalSize: 0, checked: 4 });
    render(<UnusedAttachments />);
    expect(scanUnusedAssets).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Find unused attachments/ }));
    expect(await screen.findByText(/No unused attachments/)).toBeTruthy();
    expect(screen.getByText(/All 4 files are in use/)).toBeTruthy();
    expect(saveAll).toHaveBeenCalled();
    expect(scanUnusedAssets).toHaveBeenCalledWith("ws_default");
    expect(screen.queryByRole("button", { name: /Delete/ })).toBeNull();
  });

  it("shows the count and size, with a list that opens", async () => {
    scanUnusedAssets.mockResolvedValue({ assets: [asset("old.png", 2048), asset("draft.pdf", 4096)], totalSize: 6144, checked: 9 });
    render(<UnusedAttachments />);
    fireEvent.click(screen.getByRole("button", { name: /Find unused attachments/ }));
    const toggle = await screen.findByRole("button", { name: /2 files unused/ });
    expect(toggle.textContent).toContain("6 KB");
    expect(screen.queryByText("old.png")).toBeNull();
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("old.png")).toBeTruthy();
    expect(screen.getByText("draft.pdf")).toBeTruthy();
  });

  it("does not delete when the confirmation is cancelled", async () => {
    scanUnusedAssets.mockResolvedValue({ assets: [asset("old.png", 2048)], totalSize: 2048, checked: 3 });
    render(<UnusedAttachments />);
    fireEvent.click(screen.getByRole("button", { name: /Find unused attachments/ }));
    const asked = answerNextConfirm(false);
    fireEvent.click(await screen.findByRole("button", { name: "Delete 1 file" }));
    const request = await asked;
    expect(request.title).toBe("Delete 1 file?");
    expect(request.danger).toBe(true);
    expect(request.message).toContain("Older backups still hold copies");
    await Promise.resolve();
    expect(deleteUnusedAssets).not.toHaveBeenCalled();
  });

  it("deletes the listed files once confirmed, reports skips and scans again", async () => {
    scanUnusedAssets
      .mockResolvedValueOnce({ assets: [asset("old.png", 2048), asset("draft.pdf", 4096)], totalSize: 6144, checked: 9 })
      .mockResolvedValueOnce({ assets: [], totalSize: 0, checked: 8 });
    deleteUnusedAssets.mockResolvedValue({ deleted: 1, freed: 2048, skipped: 1 });
    render(<UnusedAttachments />);
    fireEvent.click(screen.getByRole("button", { name: /Find unused attachments/ }));
    const asked = answerNextConfirm(true);
    fireEvent.click(await screen.findByRole("button", { name: "Delete 2 files" }));
    await asked;
    await waitFor(() =>
      expect(deleteUnusedAssets).toHaveBeenCalledWith("ws_default", [
        "assets/2026/10/0123456789abcdef-old.png",
        "assets/2026/10/0123456789abcdef-draft.pdf",
      ]),
    );
    expect(await screen.findByText(/No unused attachments/)).toBeTruthy();
    expect(toasts[0]).toBe("Deleted 1 file, freeing 2 KB. 1 file kept because it is in use or gone.");
    expect(scanUnusedAssets).toHaveBeenCalledTimes(2);
  });

  it("shows a scan failure without offering to delete", async () => {
    scanUnusedAssets.mockRejectedValue(new Error("permission denied"));
    render(<UnusedAttachments />);
    fireEvent.click(screen.getByRole("button", { name: /Find unused attachments/ }));
    expect((await screen.findByRole("alert")).textContent).toContain("permission denied");
    expect(screen.queryByRole("button", { name: /Delete/ })).toBeNull();
  });

  it("labels counts", () => {
    expect(fileCountLabel(1)).toBe("1 file");
    expect(fileCountLabel(0)).toBe("0 files");
  });
});
