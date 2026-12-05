import type { PageMeta } from "./api";

/**
 * Selectors over the workspace's page list that ignore save timestamps.
 *
 * Every autosave replaces the saved page's entry only to bump `updatedAt`,
 * which hands every `state.pages` subscriber a new array. Views that draw
 * structure (the page tree, tab titles, link lists) don't show that
 * timestamp, so they read pages through `selectPageStructure` and keep their
 * previous array across saves.
 *
 * Consumers must not read `updatedAt` from the result: it is the value from
 * the last structural change, not the latest save.
 */

function sameStructure(a: PageMeta, b: PageMeta): boolean {
  return (
    a === b ||
    (a.id === b.id &&
      a.parentId === b.parentId &&
      a.title === b.title &&
      a.icon === b.icon &&
      a.cover === b.cover &&
      a.position === b.position &&
      a.kind === b.kind &&
      a.data === b.data &&
      (a.deletedAt ?? "") === (b.deletedAt ?? "") &&
      a.createdAt === b.createdAt)
  );
}

/** True when two page lists differ in nothing but `updatedAt`. */
export function sameStructureList(previous: readonly PageMeta[], next: readonly PageMeta[]): boolean {
  if (previous === next) return true;
  if (previous.length !== next.length) return false;
  for (let index = 0; index < next.length; index++) {
    if (!sameStructure(previous[index], next[index])) return false;
  }
  return true;
}

/** A memoised selector: returns its previous array while only timestamps changed. */
export function createPageStructureSelector(): (state: { pages: PageMeta[] }) => PageMeta[] {
  let last: PageMeta[] | null = null;
  return (state) => {
    if (last && sameStructureList(last, state.pages)) return last;
    last = state.pages;
    return last;
  };
}

/** Shared selector for `useAppStore(selectPageStructure)`. Do not read `updatedAt` from it. */
export const selectPageStructure = createPageStructureSelector();

/**
 * A `Map` from id to entry over one page list, rebuilt only when the list's
 * reference changes. Selectors run on every store update (including the live
 * word counts while typing), so a lookup by id must not scan the list.
 */
function createIndex(): (list: readonly PageMeta[]) => Map<string, PageMeta> {
  let lastList: readonly PageMeta[] | null = null;
  let lastMap = new Map<string, PageMeta>();
  return (list) => {
    if (list === lastList) return lastMap;
    const map = new Map<string, PageMeta>();
    for (const page of list) map.set(page.id, page);
    lastList = list;
    lastMap = map;
    return map;
  };
}

const pageIndex = createIndex();
const trashIndex = createIndex();

/** Pages by id, shared by every subscriber; the same Map while `state.pages` is unchanged. */
export function selectPageIndex(state: { pages: readonly PageMeta[] }): Map<string, PageMeta> {
  return pageIndex(state.pages);
}

/** Trashed pages by id, the same way. */
export function selectTrashIndex(state: { trash: readonly PageMeta[] }): Map<string, PageMeta> {
  return trashIndex(state.trash);
}

/** The page with this id, or undefined. Use inside selectors in place of `pages.find`. */
export function pageFromState(state: { pages: readonly PageMeta[] }, id: string | null | undefined): PageMeta | undefined {
  return id ? pageIndex(state.pages).get(id) : undefined;
}

/** The trashed page with this id, or undefined. */
export function trashedFromState(state: { trash: readonly PageMeta[] }, id: string | null | undefined): PageMeta | undefined {
  return id ? trashIndex(state.trash).get(id) : undefined;
}

/**
 * The kind of the active page ("page", "canvas", "database", …), or "" while no page is the
 * active tab. Read from the loaded document when there is one, and otherwise from the page
 * list, so it is already right while the page is still loading. Going by the loaded document
 * alone made the kind read "" for that moment (opening a page, or the tab picked after a
 * close), and the inspector tabs that depend on it dropped out and came back.
 */
export function selectActiveKind(state: {
  activePageId: string;
  pages: readonly PageMeta[];
  documents: Readonly<Record<string, { kind?: string } | undefined>>;
}): string {
  const id = state.activePageId;
  if (!id) return "";
  const known = state.documents[id] ?? pageFromState(state, id);
  return known ? known.kind || "page" : "";
}
