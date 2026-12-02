/**
 * Recently closed tabs, for "Reopen closed tab" (Ctrl/⌘+Shift+T). Kept in
 * memory only, newest last, and per workspace (entries for pages the open
 * workspace doesn't have are dropped).
 */

export interface ClosedTab {
  pageId: string;
  /** The pane the tab was in, so it can come back there if the pane still exists. */
  paneId: string;
}

export const CLOSED_TABS_CAP = 20;

/** The list with `entry` as the newest; an older entry for the same page is dropped. */
export function pushClosed(list: readonly ClosedTab[], entry: ClosedTab, cap = CLOSED_TABS_CAP): ClosedTab[] {
  const next = list.filter((item) => item.pageId !== entry.pageId);
  next.push(entry);
  return next.length > cap ? next.slice(next.length - cap) : next;
}

/**
 * The newest entry worth reopening — its page still exists, isn't in the
 * trash and isn't open in a tab already — and the list without it and
 * without the stale entries passed over on the way.
 */
export function popReopenable(
  list: readonly ClosedTab[],
  pages: readonly { id: string; deletedAt?: string | null }[],
  openIds: ReadonlySet<string>,
): { entry: ClosedTab | null; rest: ClosedTab[] } {
  const live = new Set(pages.filter((page) => !page.deletedAt).map((page) => page.id));
  const rest = [...list];
  while (rest.length) {
    const entry = rest.pop()!;
    if (live.has(entry.pageId) && !openIds.has(entry.pageId)) return { entry, rest };
  }
  return { entry: null, rest };
}

/** Whether anything in the list could be reopened now. */
export function hasReopenable(
  list: readonly ClosedTab[],
  pages: readonly { id: string; deletedAt?: string | null }[],
  openIds: ReadonlySet<string>,
): boolean {
  return popReopenable(list, pages, openIds).entry !== null;
}
