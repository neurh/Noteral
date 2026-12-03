import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PageMeta } from "./lib/api";

const trashPage = vi.fn();
const restorePage = vi.fn();
const listTrash = vi.fn();

vi.mock("./lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/api")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      trashPage: (...args: unknown[]) => trashPage(...args),
      restorePage: (...args: unknown[]) => restorePage(...args),
      listTrash: (...args: unknown[]) => listTrash(...args),
      openPage: async (_ws: string, id: string) => ({ ...meta(id), docJson: "[]", revision: 1, wordCount: 0, blockCount: 0 }),
      saveTabs: async () => undefined,
      getBacklinks: async () => [],
    },
  };
});

import { useAppStore, type ToastAction } from "./store";

function meta(id: string, parentId = ""): PageMeta {
  return { id, parentId, title: id === "pg_a" ? "Plans" : id, icon: "", cover: "", position: 0, updatedAt: "", createdAt: "", kind: "page", data: "" } as PageMeta;
}

/** The backend's answer: these pages live, those are in the trash. */
function snapshot(live: string[], trashed: string[]) {
  return { pages: live.map((id) => meta(id)), trash: trashed.map((id) => meta(id)), tabs: [], activePageId: "", favorites: [], recent: [] };
}

const toasts: { message: string; kind?: string; action?: ToastAction }[] = [];

beforeEach(() => {
  trashPage.mockReset();
  restorePage.mockReset();
  listTrash.mockReset();
  toasts.length = 0;
  useAppStore.setState({
    workspace: { id: "ws_default", name: "Default" },
    pages: [meta("pg_a"), meta("pg_b")],
    trash: [],
    documents: {},
    activePageId: "",
    notify: (message: string, kind?: string, action?: ToastAction) => {
      toasts.push({ message, kind, action });
    },
  } as never);
});

describe("moving to the trash", () => {
  it("offers Undo, which puts the page back without a second toast", async () => {
    trashPage.mockResolvedValue(snapshot(["pg_b"], ["pg_a"]));
    restorePage.mockResolvedValue(snapshot(["pg_a", "pg_b"], []));

    expect(await useAppStore.getState().trashPage("pg_a")).toBe(true);
    expect(toasts).toHaveLength(1);
    expect(toasts[0].message).toBe("“Plans” moved to trash.");
    expect(toasts[0].action?.label).toBe("Undo");
    expect(useAppStore.getState().pages.map((p) => p.id)).toEqual(["pg_b"]);

    toasts[0].action!.run();
    await vi.waitFor(() => expect(restorePage).toHaveBeenCalledWith("ws_default", "pg_a"));
    await vi.waitFor(() => expect(useAppStore.getState().pages.map((p) => p.id)).toEqual(["pg_a", "pg_b"]));
    expect(toasts).toHaveLength(1);
    // It was not the open page, so undoing does not open it.
    expect(useAppStore.getState().activePageId).toBe("");
  });

  it("keeps quiet callers quiet and reports failures", async () => {
    trashPage.mockResolvedValueOnce(snapshot(["pg_b"], ["pg_a"]));
    expect(await useAppStore.getState().trashPage("pg_a", { quiet: true })).toBe(true);
    expect(toasts).toHaveLength(0);

    trashPage.mockRejectedValueOnce(new Error("disk is full"));
    expect(await useAppStore.getState().trashPage("pg_b")).toBe(false);
    expect(toasts).toEqual([{ message: "disk is full", kind: "error", action: undefined }]);
  });

  it("restores several pages in order with one toast", async () => {
    restorePage.mockResolvedValueOnce(snapshot(["pg_a"], ["pg_b"]));
    restorePage.mockRejectedValueOnce(new Error("gone"));
    listTrash.mockResolvedValueOnce([meta("pg_b")]);
    useAppStore.setState({ pages: [], trash: [meta("pg_a"), meta("pg_b")] } as never);

    expect(await useAppStore.getState().restorePages(["pg_a", "pg_b"])).toBe(1);
    expect(restorePage.mock.calls.map((call) => call[1])).toEqual(["pg_a", "pg_b"]);
    expect(toasts.map((t) => t.message)).toEqual(["gone", "Page restored."]);
    expect(useAppStore.getState().activePageId).toBe("");
  });
});

describe("restoring a page trash retention already deleted", () => {
  it("refreshes the trash and says the page is gone", async () => {
    useAppStore.setState({ trash: [meta("pg_x"), meta("pg_y")] } as never);
    restorePage.mockRejectedValueOnce(new Error("page not found"));
    listTrash.mockResolvedValueOnce([meta("pg_y")]);
    expect(await useAppStore.getState().restorePage("pg_x")).toBe(false);
    expect(listTrash).toHaveBeenCalledWith("ws_default");
    expect(useAppStore.getState().trash.map((p) => p.id)).toEqual(["pg_y"]);
    expect(toasts).toEqual([{ message: "That page was already deleted from the trash.", kind: "error", action: undefined }]);
  });

  it("reports other failures as they are", async () => {
    useAppStore.setState({ trash: [meta("pg_x")] } as never);
    restorePage.mockRejectedValueOnce(new Error("disk is full"));
    listTrash.mockResolvedValueOnce([meta("pg_x")]);
    expect(await useAppStore.getState().restorePage("pg_x")).toBe(false);
    expect(toasts[0].message).toBe("disk is full");
  });
});
