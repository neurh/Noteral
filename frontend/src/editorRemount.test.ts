import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Typing, then switching tabs, splitting a pane or closing and reopening a tab
// must never show (or save) the page as it was when it was first opened.

const savePage = vi.fn();
const openPage = vi.fn();

vi.mock("./lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/api")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      savePage: (...args: unknown[]) => savePage(...args),
      openPage: (...args: unknown[]) => openPage(...args),
      saveTabs: async () => undefined,
      saveSettings: async () => undefined,
      getBacklinks: async () => [],
    },
  };
});

import { editorBridge, type EditorHandle } from "./lib/editorBridge";
import { useAppStore, type LoadedDocument } from "./store";

function stored(docJson: string, revision: number) {
  return {
    id: "pg_r", parentId: "", title: "Notes", icon: "", cover: "", position: 0, kind: "page", data: "",
    docJson, revision, createdAt: "", updatedAt: "", wordCount: 0, blockCount: 0,
  };
}

let run = 0;
let releases: Array<() => void> = [];

/** An editor showing `body`; the returned function unmounts it. */
function mountEditor(body: () => string, loadVersion = doc().loadVersion): () => void {
  const release = editorBridge.register("pg_r", { getJSON: body } as unknown as EditorHandle, { loadVersion });
  releases.push(release);
  return release;
}

const doc = (): LoadedDocument => useAppStore.getState().documents.pg_r;

beforeEach(async () => {
  vi.useFakeTimers();
  savePage.mockReset();
  openPage.mockReset();
  run += 1;
  useAppStore.setState({
    workspace: { id: "ws_default", name: "Default" },
    pages: [{ id: "pg_r", parentId: "", title: "Notes", icon: "", cover: "", position: 0, updatedAt: "", createdAt: "", kind: "page", data: "" }],
    documents: {},
    activePageId: "",
    notify: () => undefined,
  } as never);
  openPage.mockResolvedValue(stored(`[{"id":"start${run}"}]`, 3));
  await useAppStore.getState().ensurePageLoaded("pg_r");
  await useAppStore.getState().reloadPage("pg_r");
  openPage.mockReset();
});

afterEach(() => {
  for (const release of releases) release();
  releases = [];
  editorBridge.forget("pg_r");
  vi.useRealTimers();
});

describe("a page whose editor goes away and comes back", () => {
  it("keeps what was saved as the page's content", async () => {
    const typed = `[{"id":"typed${run}"}]`;
    mountEditor(() => typed);
    savePage.mockResolvedValue({ revision: 4, updatedAt: "now", wordCount: 1, blockCount: 1 });
    useAppStore.getState().markDirty("pg_r");
    expect(await useAppStore.getState().saveNow("pg_r")).toBe(true);
    // A tab that is reopened, or a pane that is split, builds its editor from this.
    expect(doc().docJson).toBe(typed);
    expect(doc().revision).toBe(4);
  });

  it("saves edits that were still waiting for autosave when the editor unmounted", async () => {
    const typed = `[{"id":"pending${run}"}]`;
    const unmount = mountEditor(() => typed);
    savePage.mockResolvedValue({ revision: 4, updatedAt: "now", wordCount: 1, blockCount: 1 });
    useAppStore.getState().markDirty("pg_r");
    // Split, maximise or a tab moving to another pane: the editor is torn down
    // before the 700 ms autosave runs.
    unmount();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(savePage).toHaveBeenCalledTimes(1);
    expect(savePage.mock.calls[0][2]).toBe(typed);
    expect(doc().docJson).toBe(typed);
    expect(doc().saveState).toBe("saved");
  });

  it("gives a new editor the unsaved text of the one it replaces", () => {
    const typed = `[{"id":"live${run}"}]`;
    const unmount = mountEditor(() => typed);
    // The new editor renders while the old one is still mounted...
    expect(editorBridge.latestJSON("pg_r", doc().loadVersion)).toBe(typed);
    unmount();
    // ...or after it is gone.
    expect(editorBridge.latestJSON("pg_r", doc().loadVersion)).toBe(typed);
    // A reload from disk starts from the stored text, never an older editor's.
    expect(editorBridge.latestJSON("pg_r", doc().loadVersion + 1)).toBeUndefined();
  });

  it("never saves an editor from before a reload over the reloaded page", async () => {
    const old = `[{"id":"old${run}"}]`;
    mountEditor(() => old);
    openPage.mockResolvedValueOnce(stored(`[{"id":"disk${run}"}]`, 7));
    await useAppStore.getState().reloadPage("pg_r");
    useAppStore.getState().markDirty("pg_r");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(savePage).not.toHaveBeenCalled();
    expect(editorBridge.latestJSON("pg_r", doc().loadVersion)).toBeUndefined();
  });

  it("does not save after the editor unmounts with nothing changed", async () => {
    const unmount = mountEditor(() => doc().docJson);
    unmount();
    useAppStore.getState().markDirty("pg_r");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(savePage).not.toHaveBeenCalled();
  });
});
