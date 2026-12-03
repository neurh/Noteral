import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const savePage = vi.fn();
const resolveConflict = vi.fn();
const openPage = vi.fn();
const renamePageApi = vi.fn();

vi.mock("./lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/api")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      savePage: (...args: unknown[]) => savePage(...args),
      resolveConflict: (...args: unknown[]) => resolveConflict(...args),
      openPage: (...args: unknown[]) => openPage(...args),
      renamePage: (...args: unknown[]) => renamePageApi(...args),
      saveTabs: async () => undefined,
      saveSettings: async () => undefined,
      getBacklinks: async () => [],
    },
  };
});

import { editorBridge, type EditorHandle } from "./lib/editorBridge";
import { layoutFromTabs } from "./lib/panes";
import { confirmDiscard, hasUnsavedChanges, pageHasUnsavedChanges, pendingTitleDraft, registerTitleDraft, shouldHoldUnload, useAppStore, type LoadedDocument } from "./store";

const conflictMessage = "ERR_CONFLICT: note was changed by another writer (expected revision 3, found 5)";

function loaded(overrides: Partial<LoadedDocument> = {}): LoadedDocument {
  return {
    id: "pg_a",
    kind: "page",
    workspaceId: "ws_default",
    parentId: "",
    title: "Plans",
    icon: "",
    cover: "",
    docJson: "[]",
    loadVersion: 1,
    revision: 3,
    createdAt: "",
    updatedAt: "",
    saveState: "saved",
    wordCount: 0,
    blockCount: 0,
    ...overrides,
  } as LoadedDocument;
}

let unregister: (() => void) | undefined;
// Each test edits to a body no earlier test saved, so "unchanged" never skips a save.
let body = "";
let run = 0;
const toasts: string[] = [];

function stored(docJson: string, revision: number) {
  return {
    id: "pg_a", parentId: "", title: "Plans", icon: "", cover: "", position: 0, kind: "page", data: "",
    docJson, revision, createdAt: "", updatedAt: "", wordCount: 0, blockCount: 0,
  };
}

beforeEach(async () => {
  vi.useFakeTimers();
  savePage.mockReset();
  resolveConflict.mockReset();
  openPage.mockReset();
  renamePageApi.mockReset();
  toasts.length = 0;
  useAppStore.setState({
    workspace: { id: "ws_default", name: "Default" },
    pages: [{ id: "pg_a", parentId: "", title: "Plans", icon: "", cover: "", position: 0, updatedAt: "", createdAt: "", kind: "page", data: "" }],
    documents: { pg_a: loaded() },
    activePageId: "",
    notify: (message: string) => {
      toasts.push(message);
    },
  } as never);
  // Start every test from a clean load: no edit counters left from the last one.
  openPage.mockResolvedValueOnce(stored("[]", 3));
  await useAppStore.getState().reloadPage("pg_a");
  openPage.mockReset();
  run += 1;
  body = `[{"id":"b${run}"}]`;
  unregister = editorBridge.register("pg_a", { getJSON: () => body } as unknown as EditorHandle);
});

afterEach(() => {
  unregister?.();
  vi.useRealTimers();
});

const doc = () => useAppStore.getState().documents.pg_a;

describe("saving through conflicts and failures", () => {
  it("stops on a conflict and never retries it", async () => {
    savePage.mockRejectedValue(new Error(conflictMessage));
    useAppStore.getState().markDirty("pg_a");
    expect(await useAppStore.getState().saveNow("pg_a")).toBe(false);
    expect(doc().conflict).toEqual({ seenRevision: 5 });
    expect(doc().saveState).toBe("error");
    expect(toasts).toHaveLength(1);

    // More typing and time passing do not write over the other version.
    useAppStore.getState().markDirty("pg_a");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(savePage).toHaveBeenCalledTimes(1);
    expect(await useAppStore.getState().saveAll()).toBe(false);
    expect(savePage).toHaveBeenCalledTimes(1);
    expect(hasUnsavedChanges()).toBe(true);
  });

  it("keeps my version by writing over the revision it saw", async () => {
    savePage.mockRejectedValue(new Error(conflictMessage));
    useAppStore.getState().markDirty("pg_a");
    await useAppStore.getState().saveNow("pg_a");
    resolveConflict.mockResolvedValue({ revision: 6, updatedAt: "now", wordCount: 2, blockCount: 1 });

    expect(await useAppStore.getState().resolveConflict("pg_a", true)).toBe(true);
    expect(resolveConflict).toHaveBeenCalledWith("ws_default", "pg_a", body, 5, true);
    expect(doc()).toMatchObject({ revision: 6, saveState: "saved", error: undefined, conflict: undefined });
    expect(hasUnsavedChanges()).toBe(false);
  });

  it("uses the other version by reloading the page", async () => {
    savePage.mockRejectedValue(new Error(conflictMessage));
    useAppStore.getState().markDirty("pg_a");
    await useAppStore.getState().saveNow("pg_a");
    resolveConflict.mockResolvedValue({ revision: 5, updatedAt: "then", wordCount: 0, blockCount: 0 });
    openPage.mockResolvedValue(stored('[{"id":"theirs"}]', 5));

    expect(await useAppStore.getState().resolveConflict("pg_a", false)).toBe(true);
    expect(resolveConflict).toHaveBeenCalledWith("ws_default", "pg_a", body, 5, false);
    expect(doc().revision).toBe(5);
    expect(doc().conflict).toBeUndefined();
    expect(doc().docJson).toContain("theirs");
  });

  it("asks again when the page changed while choosing", async () => {
    savePage.mockRejectedValue(new Error(conflictMessage));
    useAppStore.getState().markDirty("pg_a");
    await useAppStore.getState().saveNow("pg_a");
    resolveConflict.mockRejectedValue(new Error("ERR_CONFLICT: note was changed by another writer (expected revision 5, found 7)"));
    expect(await useAppStore.getState().resolveConflict("pg_a", true)).toBe(false);
    expect(doc().conflict).toEqual({ seenRevision: 7 });
  });

  it("retries other failures with growing gaps and one toast", async () => {
    savePage.mockRejectedValue(new Error("disk is full"));
    useAppStore.getState().markDirty("pg_a");
    // The autosave fires after the usual pause and fails.
    await vi.advanceTimersByTimeAsync(useAppStore.getState().settings.autosaveDelay ?? 700);
    expect(savePage).toHaveBeenCalledTimes(1);
    expect(doc().saveState).toBe("error");
    expect(doc().conflict).toBeUndefined();

    await vi.advanceTimersByTimeAsync(1_999);
    expect(savePage).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(savePage).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(savePage).toHaveBeenCalledTimes(3);
    expect(toasts).toHaveLength(1);

    savePage.mockResolvedValue({ revision: 4, updatedAt: "now", wordCount: 1, blockCount: 1 });
    await vi.advanceTimersByTimeAsync(15_000);
    expect(savePage).toHaveBeenCalledTimes(4);
    expect(doc()).toMatchObject({ saveState: "saved", revision: 4, error: undefined });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(savePage).toHaveBeenCalledTimes(4);
  });
});

describe("leaving with unsaved edits", () => {
  it("only asks before discarding when something is unsaved", async () => {
    const ask = vi.fn(async () => false);
    expect(await confirmDiscard("pg_a", ask)).toBe(true);
    expect(ask).not.toHaveBeenCalled();
    useAppStore.setState({ documents: { pg_a: loaded({ saveState: "error", error: "disk is full" }) } } as never);
    expect(await confirmDiscard("pg_a", ask)).toBe(false);
    expect(ask).toHaveBeenCalledTimes(1);
    ask.mockResolvedValueOnce(true);
    expect(await confirmDiscard("pg_a", ask)).toBe(true);
    expect(await confirmDiscard("pg_missing", ask)).toBe(true);
  });

  it("asks in the app's own dialog by default", async () => {
    const { dialogs } = await import("./lib/dialogs");
    useAppStore.setState({ documents: { pg_a: loaded({ saveState: "error", error: "disk is full" }) } } as never);
    const seen: string[] = [];
    const stop = dialogs.subscribe(() => {
      const front = dialogs.current();
      if (front?.request.kind === "confirm") {
        seen.push(front.request.title);
        dialogs.settle(front.id, false);
      }
    });
    expect(await confirmDiscard("pg_a")).toBe(false);
    stop();
    expect(seen).toEqual(["Discard unsaved changes?"]);
  });

  it("reports unsaved pages and holds the window while they exist", () => {
    expect(hasUnsavedChanges()).toBe(false);
    expect(shouldHoldUnload()).toBe(false);
    useAppStore.getState().markDirty("pg_a");
    expect(hasUnsavedChanges()).toBe(true);
    expect(shouldHoldUnload()).toBe(true);
  });
});

describe("typed page titles", () => {
  const meta = (title: string) => ({ id: "pg_a", parentId: "", title, icon: "", cover: "", position: 0, updatedAt: "now", createdAt: "", kind: "page", data: "" });
  const draftFor = (title: string) => () => useAppStore.getState().renamePage("pg_a", title);
  const title = () => useAppStore.getState().pages.find((page) => page.id === "pg_a")?.title;

  it("saves a registered title draft with saveAll", async () => {
    renamePageApi.mockResolvedValue(meta("Trip plans"));
    const unregisterDraft = registerTitleDraft("pg_a", draftFor("Trip plans"));
    expect(await useAppStore.getState().saveAll()).toBe(true);
    unregisterDraft();
    expect(renamePageApi).toHaveBeenCalledWith("ws_default", "pg_a", "Trip plans");
    expect(title()).toBe("Trip plans");
    expect(useAppStore.getState().documents.pg_a.title).toBe("Trip plans");
  });

  it("counts a pending draft as unsaved", () => {
    expect(pageHasUnsavedChanges("pg_a")).toBe(false);
    const unregisterDraft = registerTitleDraft("pg_a", draftFor("Trip plans"));
    expect(pendingTitleDraft("pg_a")).toBe(true);
    expect(pageHasUnsavedChanges("pg_a")).toBe(true);
    expect(hasUnsavedChanges()).toBe(true);
    unregisterDraft();
    expect(pageHasUnsavedChanges("pg_a")).toBe(false);
  });

  it("closes a tab only after its title is saved, and stays open when that fails", async () => {
    useAppStore.setState({
      pages: [
        { id: "pg_a", parentId: "", title: "Plans", icon: "", cover: "", position: 0, updatedAt: "", createdAt: "", kind: "page", data: "" },
        { id: "pg_b", parentId: "", title: "Other", icon: "", cover: "", position: 1, updatedAt: "", createdAt: "", kind: "page", data: "" },
      ],
      layout: layoutFromTabs(["pg_a", "pg_b"], "pg_a"),
      activeTabId: "pg_b",
    } as never);
    // Nothing to save in the body: the edit counter matches the last save.
    body = "[]";
    renamePageApi.mockRejectedValueOnce(new Error("disk is full"));
    const unregisterDraft = registerTitleDraft("pg_a", draftFor("Trip plans"));
    await useAppStore.getState().closeTab("pg_a");
    const tabs = () => JSON.stringify(useAppStore.getState().layout);
    expect(renamePageApi).toHaveBeenCalledTimes(1);
    expect(tabs()).toContain("pg_a");
    // The failed rename puts the saved title back, so the typed one is still unsaved.
    expect(title()).toBe("Plans");
    expect(toasts).toContain("disk is full");

    renamePageApi.mockResolvedValueOnce(meta("Trip plans"));
    await useAppStore.getState().closeTab("pg_a");
    unregisterDraft();
    expect(renamePageApi).toHaveBeenCalledTimes(2);
    expect(title()).toBe("Trip plans");
    expect(tabs()).not.toContain("pg_a");
  });
});
