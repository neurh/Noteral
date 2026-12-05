import type { Block, BlockNoteEditor, ExtensionFactoryInstance, PartialBlock } from "@blocknote/core";
import { blockSelectionPlugin, moveBlockRange, rangeForBlocks, selectBlocks, selectedBlockIds } from "./blockSelection";

// The page schema carries custom blocks; these helpers only touch the shared shape.
type AnyEditor = BlockNoteEditor<any, any, any>;
type AnyBlock = Block<any, any, any>;

/**
 * The blocks an action on `blockId` applies to: the whole block selection when
 * the block is part of it, otherwise just that block.
 */
export function targetBlockIds(editor: AnyEditor, blockId: string): string[] {
  const selected = selectedBlockIds(editor.prosemirrorView.state.selection);
  return selected.includes(blockId) ? selected : [blockId];
}

export function existingBlocks(editor: AnyEditor, ids: readonly string[]): AnyBlock[] {
  return ids.flatMap((id) => {
    const block = editor.getBlock(id);
    return block ? [block] : [];
  });
}

function placeCaret(editor: AnyEditor, block: AnyBlock | undefined, side: "start" | "end") {
  if (!block) return;
  try {
    editor.setTextCursorPosition(block, side);
  } catch {
    // Blocks without text (images, databases) can't hold a caret; leave the selection be.
  }
}

export function removeBlocks(editor: AnyEditor, ids: readonly string[]): void {
  const blocks = existingBlocks(editor, ids);
  if (!blocks.length) return;
  const removed = new Set(blocks.map((block) => block.id));
  const previous = editor.getPrevBlock(blocks[0]);
  const next = editor.getNextBlock(blocks[blocks.length - 1]);
  const parent = editor.getParentBlock(blocks[0]);
  const removesEverything = editor.document.every((block) => removed.has(block.id));
  let fallback: AnyBlock | undefined;
  editor.transact(() => {
    if (removesEverything) {
      // A page always keeps one empty line to type into.
      fallback = editor.replaceBlocks(blocks, [{ type: "paragraph" }]).insertedBlocks[0];
    } else {
      editor.removeBlocks(blocks);
    }
  });
  if (fallback) placeCaret(editor, fallback, "start");
  else if (previous) placeCaret(editor, editor.getBlock(previous.id), "end");
  else if (next) placeCaret(editor, editor.getBlock(next.id), "start");
  else if (parent) placeCaret(editor, editor.getBlock(parent.id), "end");
  editor.focus();
}

/** A block as a fresh insert: same content, new ids all the way down. */
function copyOf(block: AnyBlock): PartialBlock<any, any, any> {
  const { id: _id, children, ...rest } = block;
  return { ...rest, children: children.map(copyOf) } as PartialBlock<any, any, any>;
}

/** Duplicates the blocks below the last of them and selects the copies. */
export function duplicateBlocks(editor: AnyEditor, ids: readonly string[]): void {
  const blocks = existingBlocks(editor, ids);
  if (!blocks.length) return;
  const inserted = editor.insertBlocks(blocks.map(copyOf), blocks[blocks.length - 1], "after");
  selectBlocks(editor.prosemirrorView, inserted.map((block) => block.id));
}

/** Moves the blocks past their previous (-1) or next (1) sibling, keeping them selected. */
export function moveBlocks(editor: AnyEditor, ids: readonly string[], direction: -1 | 1): boolean {
  const view = editor.prosemirrorView;
  const range = rangeForBlocks(view.state.doc, ids);
  if (!range) return false;
  const tr = moveBlockRange(view.state, range, direction);
  if (!tr) return false;
  view.dispatch(tr);
  return true;
}

export function canMoveBlocks(editor: AnyEditor, ids: readonly string[], direction: -1 | 1): boolean {
  const blocks = existingBlocks(editor, ids);
  if (!blocks.length) return false;
  return direction < 0 ? Boolean(editor.getPrevBlock(blocks[0])) : Boolean(editor.getNextBlock(blocks[blocks.length - 1]));
}

export function hasInlineContent(block: AnyBlock): boolean {
  return Array.isArray(block.content);
}

export type BlockTypeChoice = { type: string; props?: Record<string, boolean | number | string> };

/** Turns every text block among `ids` into the given type, as one undo step. */
export function turnBlocksInto(editor: AnyEditor, ids: readonly string[], choice: BlockTypeChoice): void {
  const blocks = existingBlocks(editor, ids).filter(hasInlineContent);
  if (!blocks.length) return;
  editor.transact(() => {
    for (const block of blocks) editor.updateBlock(block, { type: choice.type, props: choice.props ?? {} } as never);
  });
  reselect(editor, ids);
}

export type ColorKind = "textColor" | "backgroundColor";

export function setBlocksColor(editor: AnyEditor, ids: readonly string[], kind: ColorKind, color: string): void {
  const blocks = existingBlocks(editor, ids).filter((block) => kind in (block.props as object));
  if (!blocks.length) return;
  editor.transact(() => {
    for (const block of blocks) editor.updateBlock(block, { props: { [kind]: color } } as never);
  });
  reselect(editor, ids);
}

/** Gives the dividers among `ids` a line style (see DIVIDER_STYLES in components/DividerBlock.ts). */
export function setDividerStyle(editor: AnyEditor, ids: readonly string[], lineStyle: string): void {
  const blocks = existingBlocks(editor, ids).filter((block) => block.type === "divider");
  if (!blocks.length) return;
  editor.transact(() => {
    for (const block of blocks) editor.updateBlock(block, { props: { lineStyle } } as never);
  });
  reselect(editor, ids);
}

const TITLE_LIMIT = 80;

/** The plain text of a block's own inline content (links, chips and all). */
function inlinePlainText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map(inlinePlainText).join("");
  if (content && typeof content === "object") {
    const item = content as { text?: unknown; content?: unknown };
    if (typeof item.text === "string") return item.text;
    if (item.content !== undefined) return inlinePlainText(item.content);
  }
  return "";
}

/** Shortens `text` to the limit at a word break, with an ellipsis. */
function clip(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > limit / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

type TitleSource = { type: string; content?: unknown; children?: readonly unknown[] };

/**
 * The title for a page made from `blocks`, and whether the first block is that
 * title: a heading becomes the page title (and leaves the body), any other
 * first block lends its first line. "Untitled" when the first block has no text.
 */
export function titleFromBlocks(blocks: readonly TitleSource[]): { title: string; usesFirstBlock: boolean } {
  const first = blocks[0];
  const text = first ? inlinePlainText(first.content).replace(/\s+/g, " ").trim() : "";
  if (!text) return { title: "Untitled", usesFirstBlock: false };
  return { title: clip(text, TITLE_LIMIT), usesFirstBlock: first.type === "heading" && text.length <= TITLE_LIMIT };
}

/** True when any of the blocks (or their children) is of one of the given types. */
export function containsBlockType(blocks: readonly TitleSource[], types: readonly string[]): boolean {
  return blocks.some((block) => types.includes(block.type) || containsBlockType((block.children ?? []) as TitleSource[], types));
}

export interface ExtractToPageDeps {
  /** Creates the sub-page holding the blocks; null when that failed (already reported). */
  extract: (sourcePageId: string, blocksJson: string, title: string) => Promise<{ id: string; title: string } | null>;
  notify: (message: string, kind: "info" | "success" | "error") => void;
}

/**
 * Moves the blocks among `ids` into a new sub-page of `pageId` and leaves a
 * link to it in their place. The page is created first, so a failure leaves the
 * blocks where they were. A leading heading becomes the page's title.
 */
export async function extractToPage(editor: AnyEditor, ids: readonly string[], pageId: string, deps: ExtractToPageDeps): Promise<boolean> {
  const blocks = existingBlocks(editor, ids);
  if (!blocks.length) return false;
  const { title, usesFirstBlock } = titleFromBlocks(blocks);
  const body = usesFirstBlock ? [...blocks[0].children, ...blocks.slice(1)] : blocks;
  const created = await deps.extract(pageId, JSON.stringify(body.length ? body : [{ type: "paragraph" }]), title);
  if (!created) return false;
  const view = editor.prosemirrorView;
  const remaining = existingBlocks(editor, blocks.map((block) => block.id));
  if (!view || view.isDestroyed || !remaining.length) {
    // The page closed (or the blocks went) while the page was being made.
    deps.notify(`Copied to “${created.title || title}”.`, "info");
    return true;
  }
  editor.transact(() => {
    editor.replaceBlocks(remaining, [{ type: "paragraph", content: [{ type: "pageLink", props: { pageId: created.id } }] } as never]);
  });
  deps.notify(`Moved to “${created.title || title}”.`, "success");
  return true;
}

type DocBlock = { id?: unknown; type?: unknown; content?: unknown; children?: unknown };

function parseBlockArray(json: string, what: string): DocBlock[] {
  const parsed: unknown = JSON.parse(json || "[]");
  if (!Array.isArray(parsed)) throw new Error(`${what} is not a list of blocks.`);
  return parsed as DocBlock[];
}

function isEmptyParagraph(block: DocBlock): boolean {
  if (block.type !== "paragraph") return false;
  if (Array.isArray(block.children) && block.children.length) return false;
  const content = block.content;
  if (content === undefined || content === null || content === "") return true;
  if (!Array.isArray(content)) return false;
  return content.every((item) => {
    const node = item as { type?: unknown; text?: unknown };
    return node && node.type === "text" && typeof node.text === "string" && node.text === "";
  });
}

/**
 * A page's document with `blocksJson` added at the end. A page that is only
 * its one empty starting line is replaced rather than kept above the blocks.
 * Throws on JSON that is not a list of blocks.
 */
export function appendBlocksToDoc(docJson: string, blocksJson: string): string {
  const doc = parseBlockArray(docJson, "The page");
  const blocks = parseBlockArray(blocksJson, "The moved content");
  const base = doc.length === 1 && isEmptyParagraph(doc[0]) ? [] : doc;
  return JSON.stringify([...base, ...blocks]);
}

/**
 * The blocks among `blocks` that are not inside another of them: a selection
 * holding a parent and its child moves the parent once, with the child in it.
 */
export function outermostBlocks<T extends { id: string; children?: readonly unknown[] }>(blocks: readonly T[]): T[] {
  const inside = new Set<string>();
  const collect = (children: readonly unknown[] | undefined) => {
    for (const child of children ?? []) {
      const node = child as { id?: string; children?: readonly unknown[] };
      if (typeof node.id === "string") inside.add(node.id);
      collect(node.children);
    }
  };
  for (const block of blocks) collect(block.children);
  const seen = new Set<string>();
  return blocks.filter((block) => {
    if (inside.has(block.id) || seen.has(block.id)) return false;
    seen.add(block.id);
    return true;
  });
}

export interface MoveBlocksDeps {
  /** Adds the blocks to the end of the target page; null when that failed (already reported). */
  append: (pageId: string, blocksJson: string) => Promise<{ title: string } | null>;
  notify: (message: string, kind: "info" | "success" | "error") => void;
}

function countLabel(count: number): string {
  return count === 1 ? "1 block" : `${count} blocks`;
}

/**
 * Moves the blocks among `ids` (with their children) to the end of an existing
 * page. The target is written first, so a failure leaves the source as it was;
 * the removal is one editor step, so Undo brings the blocks back here.
 */
export async function moveBlocksToPage(editor: AnyEditor, ids: readonly string[], targetPageId: string, deps: MoveBlocksDeps): Promise<boolean> {
  const blocks = outermostBlocks(existingBlocks(editor, ids));
  if (!blocks.length) return false;
  const target = await deps.append(targetPageId, JSON.stringify(blocks));
  if (!target) return false;
  const name = target.title || "Untitled";
  const view = editor.prosemirrorView;
  const remaining = existingBlocks(editor, blocks.map((block) => block.id));
  if (!view || view.isDestroyed || !remaining.length) {
    // The page closed (or the blocks went) while the target was being written.
    deps.notify(`Copied to “${name}”.`, "info");
    return true;
  }
  removeBlocks(editor, remaining.map((block) => block.id));
  deps.notify(`Moved ${countLabel(blocks.length)} to “${name}”.`, "success");
  return true;
}

export interface MoveBlocksRequest {
  /** The editor the blocks are in: a page open in two panes has two. */
  editor: AnyEditor;
  pageId: string;
  ids: string[];
}
type MoveRequestListener = (request: MoveBlocksRequest) => void;
const moveRequestListeners = new Set<MoveRequestListener>();

/**
 * The block handle menu lives in BlockNote's portal and can't host a dialog, so
 * it asks the page (PageView) to show the page picker for these blocks.
 */
export function requestMoveBlocks(editor: AnyEditor, pageId: string, ids: readonly string[]): void {
  for (const listener of moveRequestListeners) listener({ editor, pageId, ids: [...ids] });
}

export function onMoveBlocksRequest(listener: MoveRequestListener): () => void {
  moveRequestListeners.add(listener);
  return () => {
    moveRequestListeners.delete(listener);
  };
}

/** Updates can rebuild nodes; keep a multi-block selection on the same blocks. */
function reselect(editor: AnyEditor, ids: readonly string[]) {
  if (ids.length > 1 || selectedBlockIds(editor.prosemirrorView.state.selection).length) {
    selectBlocks(editor.prosemirrorView, ids);
  }
}

/** Block selection (highlight + keys) for an editor, as a BlockNote extension. */
export const blockSelectionExtension: ExtensionFactoryInstance = ({ editor }) => ({
  key: "noteralBlockSelection",
  prosemirrorPlugins: [
    blockSelectionPlugin({
      remove: (ids) => removeBlocks(editor, ids),
      duplicate: (ids) => duplicateBlocks(editor, ids),
    }),
  ],
});
