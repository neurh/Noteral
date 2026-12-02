/**
 * Reading other pages without opening them: the shared cached read that block
 * embeds and link hover cards use, and the trimmed preview a hover card shows.
 */
import { api } from "./api";
import { blocksToReadableMarkdown, parseDocJson, type JsonBlock } from "./markdownDoc";

/**
 * One read of a page per saved version, shared by every reader of it: a
 * dashboard with ten embeds from one page asks for it once, and hovering the
 * same link twice reads it once.
 */
const reads = new Map<string, Promise<string>>();

export function readPageDoc(workspaceId: string, pageId: string, updatedAt: string): Promise<string> {
  const key = `${workspaceId}:${pageId}@${updatedAt}`;
  let read = reads.get(key);
  if (!read) {
    read = api.openPage(workspaceId, pageId).then((doc) => doc.docJson);
    read.catch(() => reads.delete(key));
    reads.set(key, read);
    // Older versions of this page are not needed any more.
    for (const other of reads.keys()) if (other !== key && other.startsWith(`${workspaceId}:${pageId}@`)) reads.delete(other);
    if (reads.size > 200) reads.delete(reads.keys().next().value as string);
  }
  return read;
}

/** Every piece of text in a block and its children (tables included). */
function textLength(value: unknown): number {
  if (!value || typeof value !== "object") return 0;
  if (Array.isArray(value)) return value.reduce((sum: number, item) => sum + textLength(item), 0);
  const node = value as Record<string, unknown>;
  let total = typeof node.text === "string" ? node.text.length : 0;
  if (node.type === "math" && node.props && typeof (node.props as { latex?: unknown }).latex === "string") total += ((node.props as { latex: string }).latex).length;
  for (const key of ["content", "children", "rows", "cells"]) if (key in node) total += textLength(node[key]);
  return total;
}

function isEmptyParagraph(block: JsonBlock): boolean {
  return block.type === "paragraph" && textLength(block.content) === 0 && !(block.children ?? []).length;
}

export const PREVIEW_CHARS = 1200;

/**
 * The first top-level blocks of a page, for a preview: leading empty
 * paragraphs skipped, at most `maxBlocks`, and cut by whole blocks once about
 * `maxChars` of text is reached (the first block is always kept).
 */
export function previewBlocks(docJson: string, maxBlocks = 10, maxChars = PREVIEW_CHARS): JsonBlock[] {
  const blocks = parseDocJson(docJson);
  let start = 0;
  while (start < blocks.length && isEmptyParagraph(blocks[start])) start++;
  const picked: JsonBlock[] = [];
  let chars = 0;
  for (const block of blocks.slice(start)) {
    if (picked.length >= maxBlocks) break;
    const length = textLength(block);
    if (picked.length && chars + length > maxChars) break;
    picked.push(block);
    chars += length;
  }
  // Trailing empty paragraphs add nothing but space.
  while (picked.length && isEmptyParagraph(picked[picked.length - 1])) picked.pop();
  return picked;
}

/** The start of a page as readable Markdown, for a hover card. */
export function previewMarkdown(docJson: string, titleOf: (pageId: string) => string = () => ""): string {
  return blocksToReadableMarkdown(previewBlocks(docJson), titleOf);
}
