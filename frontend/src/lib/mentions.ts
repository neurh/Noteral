import type { MentionSnippet, PageMention } from "./api";
import { editorBridge } from "./editorBridge";
import { useAppStore } from "../store";
import { pageFromState, trashedFromState } from "./pageSelectors";

/** "2 mentions" — shown when a page mentions more often than the snippets listed. */
export function moreMentionsLabel(mention: Pick<PageMention, "count" | "snippets">): string {
  const more = mention.count - (mention.snippets ?? []).length;
  return more > 0 ? `${more} more mention${more === 1 ? "" : "s"}` : "";
}

/** Total mentions across pages, for the section count. */
export function mentionTotal(mentions: Pick<PageMention, "count">[]): number {
  return mentions.reduce((sum, item) => sum + Math.max(1, item.count), 0);
}

/** A stable React key for one snippet. */
export function snippetKey(pageId: string, snippet: MentionSnippet, index: number): string {
  return `${pageId}:${snippet.blockId}:${index}`;
}

/**
 * Scrolls to a block once the page's editor has mounted. Opening a page is
 * async (load, then mount), so this waits a little for the editor to register.
 * Resolves false when the editor never showed up or the block is gone.
 */
export function scrollToBlockWhenReady(pageId: string, blockId: string, timeoutMs = 2500): Promise<boolean> {
  const started = Date.now();
  return new Promise((resolve) => {
    const attempt = () => {
      const handle = editorBridge.get(pageId);
      if (handle) {
        // One more frame so the document content is in the DOM.
        const frame = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (fn: () => void) => setTimeout(fn, 0);
        frame(() => {
          resolve(handle.scrollToBlock(blockId) !== false);
        });
        return;
      }
      if (Date.now() - started > timeoutMs) {
        resolve(false);
        return;
      }
      setTimeout(attempt, 60);
    };
    attempt();
  });
}

/**
 * Opens a page and, once its editor is up, scrolls to (and flashes) a block.
 * When the page opened but the block is no longer on it, says so instead of
 * leaving the reader at the top wondering.
 */
export async function openPageAtBlock(selectPage: (pageId: string) => Promise<unknown> | unknown, pageId: string, blockId?: string): Promise<void> {
  await selectPage(pageId);
  if (!blockId) return;
  const found = await scrollToBlockWhenReady(pageId, blockId);
  // No editor at all (a database, or the open failed) is not a missing block.
  if (found || !editorBridge.get(pageId)) return;
  const state = useAppStore.getState();
  const title = pageFromState(state, pageId)?.title.trim() || "Untitled";
  state.notify(`That block is no longer on “${title}”.`, "info");
}

/** Why a linked page cannot be opened, for tooltips and messages. */
export function missingPageReason(pageId: string): { trashed: true; title: string } | { trashed: false } {
  const trashed = trashedFromState(useAppStore.getState(), pageId);
  return trashed ? { trashed: true, title: trashed.title.trim() || "Untitled" } : { trashed: false };
}

/** Offers to bring a page back from the trash, opening it once restored. */
export function explainTrashedPage(pageId: string, title: string) {
  const state = useAppStore.getState();
  state.notify(`“${title}” is in the trash.`, "info", { label: "Restore", run: () => void useAppStore.getState().restorePage(pageId) });
}

/**
 * Follows a link to a page (and maybe a block on it). A page in the trash
 * offers Restore; one that is gone for good says so.
 */
export function openPageOrExplain(pageId: string, blockId?: string) {
  const state = useAppStore.getState();
  if (state.pages.some((page) => page.id === pageId)) {
    void openPageAtBlock(state.selectPage, pageId, blockId);
    return;
  }
  const reason = missingPageReason(pageId);
  if (reason.trashed) explainTrashedPage(pageId, reason.title);
  else state.notify("That page no longer exists. It was deleted, or it is inside a page in the trash.", "error");
}
