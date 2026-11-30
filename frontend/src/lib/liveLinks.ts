// The pages the open editor links to, published as the user types (the saved document lags
// behind autosave). The backlinks tab reads it to show "Links to" next to "Linked from".
import { useSyncExternalStore } from "react";

const links = new Map<string, readonly string[]>();
const listeners = new Set<() => void>();
const EMPTY: readonly string[] = [];

function same(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

export const liveLinks = {
  set(pageId: string, ids: readonly string[]) {
    if (same(links.get(pageId) ?? EMPTY, ids)) return;
    links.set(pageId, ids);
    listeners.forEach((listener) => listener());
  },
  get(pageId: string): readonly string[] {
    return links.get(pageId) ?? EMPTY;
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

export function useLiveLinks(pageId: string): readonly string[] {
  return useSyncExternalStore(liveLinks.subscribe, () => liveLinks.get(pageId), () => EMPTY);
}
