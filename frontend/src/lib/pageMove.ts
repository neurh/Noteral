import type { PageMeta } from "./api";
import { kindOf, useAppStore } from "../store";

/** True when `pageId` sits somewhere under `ancestorId`. */
function isUnder(pages: ReadonlyMap<string, PageMeta>, pageId: string, ancestorId: string): boolean {
  const seen = new Set<string>();
  let at = pages.get(pageId)?.parentId ?? "";
  while (at && !seen.has(at)) {
    if (at === ancestorId) return true;
    seen.add(at);
    at = pages.get(at)?.parentId ?? "";
  }
  return false;
}

/**
 * Whether a "Move to…" pick may put the `moving` pages inside `page`: not a
 * trashed page, not a database or one of its rows, and not one of the moving
 * pages or anything under them.
 */
export function canHostMove(page: PageMeta, moving: readonly string[], pages: ReadonlyMap<string, PageMeta>): boolean {
  if (page.deletedAt || kindOf(page) === "database") return false;
  if (page.parentId && kindOf(pages.get(page.parentId)) === "database") return false;
  return !moving.some((id) => id === page.id || isUnder(pages, page.id, id));
}

function plural(count: number) {
  return count === 1 ? "1 page" : `${count} pages`;
}

/** Moves pages to the end of `parentId` ("" for the top level) and says where they went. */
export async function movePagesTo(ids: readonly string[], parentId: string): Promise<void> {
  const { movePage, notify } = useAppStore.getState();
  for (const id of ids) await movePage(id, parentId, "");
  const pages = useAppStore.getState().pages;
  const titleOf = (id: string) => pages.find((page) => page.id === id)?.title || "Untitled";
  const where = parentId ? `“${titleOf(parentId)}”` : "the top level";
  notify(`Moved ${ids.length === 1 ? `“${titleOf(ids[0])}”` : plural(ids.length)} to ${where}.`, "success");
}
