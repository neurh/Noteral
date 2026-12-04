import { useEffect, useMemo } from "react";
import { create } from "zustand";
import { api, list, type LibraryItem, type PageTasks, type TagInfo } from "../../lib/api";
import { useAppStore } from "../../store";

// What the collections show beyond the page list: every task, tag and
// scanned block (images, files, links, code…). Loaded once per workspace and
// refreshed a moment after pages change, while something shows it.

interface CollectionsData {
  workspaceId: string;
  /** The pages' state the data was loaded for. */
  stamp: string;
  tasks: PageTasks[] | null;
  tags: TagInfo[] | null;
  items: LibraryItem[] | null;
  truncated: boolean;
  loading: boolean;
  error: string;
}

export const useCollectionsData = create<CollectionsData>(() => ({
  workspaceId: "",
  stamp: "",
  tasks: null,
  tags: null,
  items: null,
  truncated: false,
  loading: false,
  error: "",
}));

let inflight: Promise<void> | null = null;
let queued = false;

/** Loads tasks, tags and the block scan for the open workspace. */
export function refreshCollections(): Promise<void> {
  if (inflight) {
    queued = true;
    return inflight;
  }
  const run = async () => {
    const workspaceId = useAppStore.getState().workspace?.id ?? "";
    if (!workspaceId) return;
    const stamp = pagesStamp();
    if (useCollectionsData.getState().workspaceId !== workspaceId) {
      useCollectionsData.setState({ workspaceId, stamp: "", tasks: null, tags: null, items: null, truncated: false, error: "" });
    }
    useCollectionsData.setState({ loading: true });
    try {
      const [tasks, tags, index] = await Promise.all([api.listTasks(workspaceId), api.listTags(workspaceId), api.listLibrary(workspaceId)]);
      if (useAppStore.getState().workspace?.id !== workspaceId) return;
      useCollectionsData.setState({
        workspaceId,
        stamp,
        tasks: list(tasks),
        tags: list(tags),
        items: list(index?.items),
        truncated: !!index?.truncated,
        loading: false,
        error: "",
      });
    } catch (error) {
      useCollectionsData.setState({ loading: false, error: error instanceof Error ? error.message : String(error) });
    }
  };
  inflight = run().finally(() => {
    inflight = null;
    if (queued) {
      queued = false;
      void refreshCollections();
    }
  });
  return inflight;
}

/** Changes whenever a page is added, removed or saved. */
function pagesStamp(): string {
  const state = useAppStore.getState();
  let latest = "";
  for (const page of state.pages) if (page.updatedAt > latest) latest = page.updatedAt;
  return `${state.workspace?.id ?? ""}|${state.pages.length}|${latest}`;
}

function usePagesStamp(): string {
  // The page list only changes on saves and moves, so the walk runs then.
  const pages = useAppStore((state) => state.pages);
  const workspaceId = useAppStore((state) => state.workspace?.id ?? "");
  return useMemo(() => {
    let latest = "";
    for (const page of pages) if (page.updatedAt > latest) latest = page.updatedAt;
    return `${workspaceId}|${pages.length}|${latest}`;
  }, [pages, workspaceId]);
}

/**
 * Keeps the collections data fresh while the caller is shown: loads it the
 * first time, then again shortly after the pages change (a save, a new page).
 */
export function useCollectionsRefresh(active = true) {
  const stamp = usePagesStamp();
  useEffect(() => {
    if (!active) return;
    const data = useCollectionsData.getState();
    if (data.stamp === stamp && data.items) return;
    // The first load runs at once; later ones wait for typing to settle.
    const delay = data.items && data.workspaceId === useAppStore.getState().workspace?.id ? 1200 : 0;
    const timer = window.setTimeout(() => void refreshCollections(), delay);
    return () => window.clearTimeout(timer);
  }, [stamp, active]);
}
