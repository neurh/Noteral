// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getTrashRetention = vi.fn(async () => 0);
const setTrashRetention = vi.fn(async (days: number) => days);

vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return {
    ...actual,
    api: { ...actual.api, getTrashRetention: () => getTrashRetention(), setTrashRetention: (days: number) => setTrashRetention(days) },
  };
});

import { dialogs } from "../lib/dialogs";
import { useAppStore } from "../store";
import { TrashView } from "./TrashView";

const deletePagePermanently = vi.fn(async () => undefined);
const emptyTrash = vi.fn(async () => undefined);

function trashed(id: string, title: string, daysAgo = 0) {
  const deletedAt = new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000).toISOString();
  return { id, parentId: "", title, icon: "", cover: "", position: 0, updatedAt: "", createdAt: "", deletedAt, kind: "page", data: "" };
}

/** Answers the next confirm dialog and returns its request. */
function answerNextConfirm(answer: boolean) {
  return new Promise<{ title: string; message?: string; danger?: boolean; confirmLabel?: string }>((resolve) => {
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
  deletePagePermanently.mockClear();
  emptyTrash.mockClear();
  getTrashRetention.mockReset();
  getTrashRetention.mockResolvedValue(0);
  setTrashRetention.mockReset();
  setTrashRetention.mockImplementation(async (days: number) => days);
  useAppStore.setState({
    trash: [trashed("pg_a", "Old plans"), trashed("pg_b", "Drafts")],
    deletePagePermanently,
    emptyTrash,
    restorePage: vi.fn(async () => undefined),
  } as never);
});

afterEach(() => {
  cleanup();
  dialogs.cancelAll();
});

describe("TrashView", () => {
  it("does not delete a page when the dialog is cancelled", async () => {
    render(<TrashView />);
    const asked = answerNextConfirm(false);
    fireEvent.click(screen.getByRole("button", { name: "Delete Old plans permanently" }));
    const request = await asked;
    expect(request).toMatchObject({ title: "Delete “Old plans” forever?", confirmLabel: "Delete forever", danger: true });
    await Promise.resolve();
    expect(deletePagePermanently).not.toHaveBeenCalled();
  });

  it("deletes a page once confirmed", async () => {
    render(<TrashView />);
    const asked = answerNextConfirm(true);
    fireEvent.click(screen.getByRole("button", { name: "Delete Old plans permanently" }));
    await asked;
    await waitFor(() => expect(deletePagePermanently).toHaveBeenCalledWith("pg_a"));
  });

  it("names the page count when emptying, and respects cancel", async () => {
    render(<TrashView />);
    let asked = answerNextConfirm(false);
    fireEvent.click(screen.getByRole("button", { name: "Empty trash" }));
    expect((await asked).message).toContain("All 2 pages");
    await Promise.resolve();
    expect(emptyTrash).not.toHaveBeenCalled();

    asked = answerNextConfirm(true);
    fireEvent.click(screen.getByRole("button", { name: "Empty trash" }));
    await asked;
    await waitFor(() => expect(emptyTrash).toHaveBeenCalledTimes(1));
  });

  it("defaults to never and shows no removal date", async () => {
    render(<TrashView />);
    const select = screen.getByLabelText("Empty automatically") as HTMLSelectElement;
    await waitFor(() => expect(select.disabled).toBe(false));
    expect(select.value).toBe("0");
    expect(screen.queryByText(/removed in/)).toBeNull();
  });

  it("shows when each page goes once a policy is set", async () => {
    getTrashRetention.mockResolvedValue(30);
    useAppStore.setState({ trash: [trashed("pg_a", "Old plans", 3)] } as never);
    render(<TrashView />);
    expect(await screen.findByText(/removed in 27 days/)).toBeTruthy();
  });

  it("saves a new policy and shows the hint", async () => {
    render(<TrashView />);
    const select = screen.getByLabelText("Empty automatically") as HTMLSelectElement;
    await waitFor(() => expect(select.disabled).toBe(false));
    fireEvent.change(select, { target: { value: "90" } });
    await waitFor(() => expect(setTrashRetention).toHaveBeenCalledWith(90));
    expect(await screen.findAllByText(/removed in 90 days/)).toHaveLength(2);
  });

  it("puts the old policy back when saving fails", async () => {
    setTrashRetention.mockRejectedValueOnce(new Error("disk is full"));
    render(<TrashView />);
    const select = screen.getByLabelText("Empty automatically") as HTMLSelectElement;
    await waitFor(() => expect(select.disabled).toBe(false));
    fireEvent.change(select, { target: { value: "30" } });
    await waitFor(() => expect(select.value).toBe("0"));
    expect(screen.queryByText(/removed in/)).toBeNull();
  });

  it("offers the policy while the trash is empty", async () => {
    useAppStore.setState({ trash: [] } as never);
    render(<TrashView />);
    expect(screen.getByText("Trash is empty.")).toBeTruthy();
    expect(screen.getByLabelText("Empty automatically")).toBeTruthy();
  });
});
