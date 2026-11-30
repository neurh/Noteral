import type { MentionSnippet, PageMention } from "./api";
import { editorBridge } from "./editorBridge";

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
          handle.scrollToBlock(blockId);
          resolve(true);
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

/** Opens a page and, once its editor is up, scrolls to (and flashes) a block. */
export async function openPageAtBlock(selectPage: (pageId: string) => Promise<unknown> | unknown, pageId: string, blockId?: string): Promise<void> {
  await selectPage(pageId);
  if (blockId) void scrollToBlockWhenReady(pageId, blockId);
}
