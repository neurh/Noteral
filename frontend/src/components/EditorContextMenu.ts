import type { Block, BlockNoteEditor } from "@blocknote/core";
import { blockTypeSelectItems } from "@blocknote/react";
import { Selection, TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { openPageLink } from "../browser/open";
import { useBrowserStore } from "../browser/store";
import {
  canMoveBlocks,
  containsBlockType,
  duplicateBlocks,
  existingBlocks,
  extractToPage,
  hasInlineContent,
  moveBlocks,
  removeBlocks,
  requestMoveBlocks,
  setBlocksColor,
  setDividerStyle,
  turnBlocksInto,
  type ColorKind,
} from "../lib/blockActions";
import { BLOCK_COLORS, MOD, SHIFT, blockTypeGlyph, colorName, isItemFor, typeName } from "../lib/blockMenu";
import { ISOLATED_EMBEDS, allBlocksRange, isBlockSelection, selectBlockRange, selectBlocks, selectedBlockIds } from "../lib/blockSelection";
import { dialogs } from "../lib/dialogs";
import { VIEW_IMAGE_EVENT } from "../lib/editorBridge";
import { cellIndexOf, editTable, linkRangeAt, readClipboardText, readClipboardTransfer, writeClipboardText, type TableData, type TableEdit } from "../lib/editorMenuActions";
import { parsePageHref, pageHref } from "../lib/pageHref";
import { popups, type PopupMenuItem } from "../lib/popups";
import { tagAt } from "../lib/tagDecorations";
import { useAppStore } from "../store";
import { contributedMenuEntries } from "./ContributedMenuItems";
import { DIVIDER_STYLES, allDividers, dividerStyleOf } from "./DividerBlock";
import { assistantSelectionItems, normalizeLinkInput } from "./EditorToolbars";

/**
 * The page editor's right-click menu, in place of the browser's.
 *
 * It follows what was clicked, the way a desktop editor's menu does: the link,
 * tag or page chip under the pointer; the clipboard; the selected text (format,
 * link, Ask AI); then the block (turn into, colour, duplicate, link, table
 * rows and columns, move, delete). A click inside the current selection keeps
 * it; a click anywhere else first moves the caret there, or selects the block
 * when it has no text (an image, a divider), so it is always clear what the
 * menu acts on. Shift+right-click still opens the browser's menu (spelling
 * suggestions, Inspect).
 */

type AnyEditor = BlockNoteEditor<any, any, any>;
type AnyBlock = Block<any, any, any>;

export interface EditorMenuOptions {
  editor: AnyEditor;
  pageId?: string;
  readOnly: boolean;
}

interface PointerLike {
  clientX: number;
  clientY: number;
  target: EventTarget | null;
  shiftKey: boolean;
  defaultPrevented: boolean;
  preventDefault: () => void;
}

export type Mode = "caret" | "text" | "blocks";

/** What the pointer is on, read from the DOM before anything moves. */
export interface PointerTarget {
  blockId: string | null;
  link: string | null;
  pageLinkId: string | null;
  tag: string | null;
  cell: Element | null;
  embedded: boolean;
}

function readTarget(view: EditorView, element: Element): PointerTarget {
  const blockElement = element.closest<HTMLElement>(".bn-block-outer[data-id], [data-node-type='blockOuter'][data-id]");
  const anchor = element.closest<HTMLAnchorElement>(".bn-inline-content a[href]");
  const href = anchor?.getAttribute("href") ?? "";
  const chip = element.closest<HTMLElement>(".page-link");
  let pageLinkId: string | null = null;
  if (chip && !chip.classList.contains("missing") && !chip.classList.contains("is-trashed")) {
    try {
      const pos = view.posAtDOM(chip, 0);
      for (const at of [pos, pos - 1]) {
        const node = at >= 0 ? view.state.doc.nodeAt(at) : null;
        if (node?.type.name === "pageLink" && node.attrs.pageId) {
          pageLinkId = String(node.attrs.pageId);
          break;
        }
      }
    } catch {
      // Not mapped to the document: no chip items.
    }
  }
  return {
    blockId: blockElement?.dataset.id ?? null,
    link: href && !href.startsWith("#") ? href : null,
    pageLinkId,
    tag: tagAt(element),
    cell: element.closest("td, th"),
    embedded: Boolean(element.closest(ISOLATED_EMBEDS)),
  };
}

/** The innermost block containing `pos`, by id. */
function blockIdAt(view: EditorView, pos: number): string | null {
  const $pos = view.state.doc.resolve(Math.max(0, Math.min(pos, view.state.doc.content.size)));
  for (let depth = $pos.depth; depth > 0; depth--) {
    const node = $pos.node(depth);
    if (node.type.name === "blockContainer" && node.attrs.id) return String(node.attrs.id);
  }
  return null;
}

/**
 * Decides what the menu acts on, moving the selection the way a right-click
 * does in a text editor. Returns the mode and the blocks it covers.
 */
function settleSelection(view: EditorView, target: PointerTarget, coords: { left: number; top: number }): { mode: Mode; ids: string[] } {
  const { state } = view;
  const { selection } = state;
  const at = view.posAtCoords(coords);
  const blockId = target.blockId ?? (at ? blockIdAt(view, at.pos) : null);

  // Inside a block selection: act on all of it.
  const selected = selectedBlockIds(selection);
  if (selected.length && blockId) {
    const inside = selected.includes(blockId) || (at ? at.pos >= selection.from && at.pos <= selection.to : false);
    if (inside) return { mode: "blocks", ids: selected };
  }

  // Inside selected text: keep it.
  if (!selection.empty && !isBlockSelection(selection) && at && at.pos >= selection.from && at.pos <= selection.to) {
    const ids = blocksOfRange(view, selection.from, selection.to);
    return { mode: "text", ids };
  }

  if (!blockId) return { mode: "caret", ids: [] };

  // A block without text (image, divider, embed): select it, like its handle does.
  const caret = target.embedded ? null : caretAt(view, target, at?.pos ?? null, blockId);
  if (caret !== null) {
    if (!(selection.empty && selection.from === caret)) {
      view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, caret)));
    }
    return { mode: "caret", ids: [blockId] };
  }
  selectBlocks(view, [blockId]);
  return { mode: "blocks", ids: selectedBlockIds(view.state.selection).length ? selectedBlockIds(view.state.selection) : [blockId] };
}

/**
 * Where a right-click puts the caret: the text position under the pointer, or
 * the start of the table cell it landed in (its padding maps outside the
 * cell's text). Null when the block has no text there.
 */
function caretAt(view: EditorView, target: PointerTarget, pos: number | null, blockId: string): number | null {
  const { doc } = view.state;
  if (pos !== null && doc.resolve(pos).parent.inlineContent && blockIdAt(view, pos) === blockId) return pos;
  if (!target.cell) return null;
  try {
    const inCell = view.posAtDOM(target.cell, 0);
    const found = Selection.findFrom(doc.resolve(Math.min(inCell, doc.content.size)), 1, true);
    return found && found.$from.parent.inlineContent && blockIdAt(view, found.from) === blockId ? found.from : null;
  } catch {
    return null;
  }
}

/** Blocks (innermost) a text range runs through, in order. */
function blocksOfRange(view: EditorView, from: number, to: number): string[] {
  const ids: string[] = [];
  const first = blockIdAt(view, from);
  if (first) ids.push(first);
  view.state.doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.name === "blockContainer" && node.attrs.id && pos >= from && !ids.includes(String(node.attrs.id))) ids.push(String(node.attrs.id));
    return true;
  });
  return ids;
}

/* ───────────────────────── Clipboard ───────────────────────── */

function notify(message: string, tone: "info" | "error" = "info") {
  useAppStore.getState().notify(message, tone);
}

/** The selection as text, for the clipboard when the browser won't run copy itself. */
async function selectionText(editor: AnyEditor, mode: Mode, ids: string[]): Promise<string> {
  if (mode === "blocks") {
    const blocks = existingBlocks(editor, ids);
    try {
      return await Promise.resolve(editor.blocksToMarkdownLossy(blocks as never));
    } catch {
      return "";
    }
  }
  return editor.getSelectedText();
}

/** Runs the editor's own copy or cut (so blocks keep their formatting), or copies the text. */
async function clipboardAction(editor: AnyEditor, kind: "copy" | "cut", mode: Mode, ids: string[]) {
  const view = editor.prosemirrorView;
  view.focus();
  let done = false;
  try {
    done = document.execCommand(kind);
  } catch {
    done = false;
  }
  if (done) return;
  const text = await selectionText(editor, mode, ids);
  if (!text || !(await writeClipboardText(text))) {
    notify("Couldn't reach the clipboard. Use the keyboard shortcut instead.", "error");
    return;
  }
  if (kind === "cut" && editor.isEditable) {
    if (mode === "blocks") removeBlocks(editor, ids);
    else view.dispatch(view.state.tr.deleteSelection().scrollIntoView());
  }
}

/** Pastes the clipboard as a real paste would (HTML, Markdown, images), or as plain text. */
async function pasteFromMenu(editor: AnyEditor, plain: boolean) {
  const view = editor.prosemirrorView;
  if (plain) {
    const text = await readClipboardText();
    if (!text) return notify("The clipboard has no text to paste.");
    view.focus();
    editor.pasteText(text);
    return;
  }
  const data = await readClipboardTransfer();
  if (!data) return notify("The clipboard is empty, or Noteral isn't allowed to read it.");
  view.focus();
  let event: ClipboardEvent | null = null;
  try {
    event = new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true });
  } catch {
    event = null;
  }
  if (event?.clipboardData) {
    view.dom.dispatchEvent(event);
    return;
  }
  // No synthetic clipboard events: paste what we read directly.
  const html = data.getData("text/html");
  if (html) editor.pasteHTML(html);
  else editor.pasteMarkdown(data.getData("text/plain"));
}

/* ───────────────────────── Menu sections ───────────────────────── */

function linkItems(editor: AnyEditor, target: PointerTarget, readOnly: boolean, pos: number | null): PopupMenuItem[] {
  const items: PopupMenuItem[] = [];
  if (target.pageLinkId) {
    const id = target.pageLinkId;
    items.push(
      { id: "page-open", label: "Open page", icon: "file-text", run: () => openPageLink(pageHref(id)) },
      { id: "page-copy-link", label: "Copy link to page", icon: "link", run: () => void copyText(pageHref(id), "Link copied") },
    );
  } else if (target.link) {
    const href = target.link;
    const page = parsePageHref(href);
    const web = /^https?:\/\//i.test(href);
    if (page) {
      items.push({ id: "link-open", label: page.blockId ? "Go to block" : "Open page", icon: "file-text", run: () => openPageLink(href) });
    } else {
      const inApp = web && useBrowserStore.getState().data.prefs.openLinksInApp;
      items.push({ id: "link-open", label: inApp ? "Open link" : "Open link in browser", icon: "square-arrow-out-up-right", run: () => openPageLink(href) });
      if (inApp) {
        items.push(
          { id: "link-background", label: "Open link in background tab", icon: "layers", run: () => openPageLink(href, { background: true }) },
          { id: "link-external", label: "Open link in system browser", icon: "external-link", run: () => openPageLink(href, { external: true }) },
        );
      }
    }
    items.push({ id: "link-copy", label: page ? "Copy link" : "Copy link address", icon: "link", run: () => void copyText(href, "Link copied") });
    const range = pos === null ? null : linkRangeAt(editor.prosemirrorState.doc, pos);
    if (!readOnly && range) {
      items.push(
        { id: "link-edit", label: "Edit link…", icon: "pencil", run: () => void editLink(editor, range) },
        { id: "link-remove", label: "Remove link", icon: "link-2-off", run: () => removeLink(editor, range) },
      );
    }
  }
  if (target.tag) {
    const tag = target.tag;
    items.push({ id: "tag-open", label: `Show pages tagged #${tag}`, icon: "hash", run: () => useAppStore.getState().openTags(tag) });
  }
  return items;
}

async function copyText(text: string, done: string) {
  if (await writeClipboardText(text)) notify(done);
  else notify("Couldn't reach the clipboard.", "error");
}

async function editLink(editor: AnyEditor, range: { from: number; to: number; href: string }) {
  const view = editor.prosemirrorView;
  const value = await dialogs.prompt({ title: "Edit link", value: range.href, placeholder: "Paste or type a link", confirmLabel: "Save" });
  if (value === null || view.isDestroyed) return;
  const url = normalizeLinkInput(value);
  const linkType = view.state.schema.marks.link;
  if (!linkType) return;
  let tr = view.state.tr.removeMark(range.from, range.to, linkType);
  if (url) tr = tr.addMark(range.from, range.to, linkType.create({ href: url }));
  view.dispatch(tr);
  view.focus();
}

function removeLink(editor: AnyEditor, range: { from: number; to: number }) {
  const view = editor.prosemirrorView;
  const linkType = view.state.schema.marks.link;
  if (linkType) view.dispatch(view.state.tr.removeMark(range.from, range.to, linkType));
  view.focus();
}

async function addLink(editor: AnyEditor) {
  const value = await dialogs.prompt({ title: "Add link", placeholder: "Paste or type a link", confirmLabel: "Add link" });
  const url = value ? normalizeLinkInput(value) : "";
  if (!url || editor.prosemirrorView.isDestroyed) return;
  editor.prosemirrorView.focus();
  editor.createLink(url);
}

const FORMATS: { style: "bold" | "italic" | "underline" | "strike" | "code"; label: string; icon: string; hint: string }[] = [
  { style: "bold", label: "Bold", icon: "bold", hint: `${MOD}B` },
  { style: "italic", label: "Italic", icon: "italic", hint: `${MOD}I` },
  { style: "underline", label: "Underline", icon: "underline", hint: `${MOD}U` },
  { style: "strike", label: "Strikethrough", icon: "strikethrough", hint: `${MOD}${SHIFT}S` },
  { style: "code", label: "Code", icon: "code-xml", hint: `${MOD}E` },
];

function formatItems(editor: AnyEditor): PopupMenuItem[] {
  const active = editor.getActiveStyles() as Record<string, unknown>;
  return FORMATS.filter((format) => format.style in editor.schema.styleSchema).map((format) => ({
    id: `format-${format.style}`,
    label: format.label,
    icon: format.icon,
    hint: format.hint,
    checked: Boolean(active[format.style]),
    run: () => {
      editor.toggleStyles({ [format.style]: true } as never);
      editor.prosemirrorView.focus();
    },
  }));
}

/** A colour swatch as an image, in the colours the editor paints right now (both themes). */
function swatch(kind: ColorKind, color: string, styles: CSSStyleDeclaration | null): string {
  const read = (name: string, fallback: string) => styles?.getPropertyValue(name).trim() || fallback;
  const bg = read("--bg", "#ffffff");
  const border = read("--border", "#e5e5e5");
  const text = read("--text", "#222222");
  const fill = color === "default" ? bg : read(`--bn-colors-highlights-${color}-background`, bg);
  const ink = color === "default" ? text : read(`--bn-colors-highlights-${color}-text`, text);
  const svg =
    kind === "textColor"
      ? `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 14 14"><rect x="0.5" y="0.5" width="13" height="13" rx="3" fill="${bg}" stroke="${border}"/><text x="7" y="10.5" text-anchor="middle" font-family="system-ui, sans-serif" font-size="9.5" font-weight="700" fill="${ink}">A</text></svg>`
      : `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 14 14"><rect x="0.5" y="0.5" width="13" height="13" rx="3" fill="${fill}" stroke="${border}"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** "Text color" and "Background" rows, each with its ten colours (two short menus rather than one tall one). */
function colorItems(editor: AnyEditor, blocks: AnyBlock[], ids: string[]): PopupMenuItem[] {
  const styles = editor.domElement ? getComputedStyle(editor.domElement) : null;
  const items: PopupMenuItem[] = [];
  for (const kind of ["textColor", "backgroundColor"] as const) {
    const colored = blocks.filter((block) => kind in (block.props as object));
    if (!colored.length) continue;
    const values = new Set(colored.map((b) => String((b.props as Record<string, unknown>)[kind] ?? "default")));
    const current = values.size === 1 ? [...values][0] : undefined;
    items.push({
      id: kind === "textColor" ? "text-color" : "background-color",
      label: kind === "textColor" ? (allDividers(colored) ? "Line color" : "Text color") : "Background",
      icon: kind === "textColor" ? "baseline" : "paint-bucket",
      children: BLOCK_COLORS.map((color) => ({
        id: `${kind}-${color}`,
        label: colorName(color),
        icon: swatch(kind, color, styles),
        checked: current === color,
        run: () => setBlocksColor(editor, ids, kind, color),
      })),
    });
  }
  return items;
}

function turnIntoItems(editor: AnyEditor, blocks: AnyBlock[], ids: string[]): PopupMenuItem[] {
  const types: { name: string; type: string; props?: Record<string, unknown> }[] = [
    ...blockTypeSelectItems(editor),
    { name: "Callout", type: "callout" },
  ].filter((item) => item.type in editor.schema.blockSchema);
  return types.map((item) => ({
    id: `turn-${item.type}-${JSON.stringify(item.props ?? {})}`,
    label: item.name,
    icon: blockTypeGlyph(item),
    checked: isItemFor(item, blocks),
    run: () => turnBlocksInto(editor, ids, { type: item.type, props: item.props } as never),
  }));
}

function tableItems(editor: AnyEditor, block: AnyBlock, cell: Element): PopupMenuItem[] {
  const index = cellIndexOf(cell);
  const content = block.content as unknown as TableData | undefined;
  if (!index || !content || content.type !== "tableContent") return [];
  const run = (edit: TableEdit) => () => {
    const live = editor.getBlock(block.id);
    const next = live ? editTable(live.content as unknown as TableData, edit, index.row, index.col) : null;
    if (next) editor.updateBlock(block.id, { content: next } as never);
  };
  const can = (edit: TableEdit) => editTable(content, edit, index.row, index.col) !== null;
  return [
    { id: "table-row-above", label: "Insert row above", icon: "between-horizontal-end", disabled: !can("rowAbove"), run: run("rowAbove") },
    { id: "table-row-below", label: "Insert row below", icon: "between-horizontal-start", disabled: !can("rowBelow"), run: run("rowBelow") },
    { id: "table-column-left", label: "Insert column left", icon: "between-vertical-end", disabled: !can("columnLeft"), run: run("columnLeft") },
    { id: "table-column-right", label: "Insert column right", icon: "between-vertical-start", disabled: !can("columnRight"), run: run("columnRight") },
    { type: "separator" },
    { id: "table-delete-row", label: "Delete row", icon: "trash-2", danger: true, disabled: !can("deleteRow"), run: run("deleteRow") },
    { id: "table-delete-column", label: "Delete column", icon: "trash-2", danger: true, disabled: !can("deleteColumn"), run: run("deleteColumn") },
  ];
}

function blockItems(editor: AnyEditor, ids: string[], options: EditorMenuOptions, mode: Mode, target: PointerTarget): PopupMenuItem[] {
  const blocks = existingBlocks(editor, ids);
  if (!blocks.length) return [];
  const { pageId, readOnly } = options;
  const single = blocks.length === 1 ? blocks[0] : null;
  const items: PopupMenuItem[] = [{ type: "header", label: single ? typeName(single) : `${blocks.length} blocks` }];
  const editable = !readOnly && editor.isEditable;
  // A block selection moves as a run and stays selected; a caret or text moves with its block.
  const move = (direction: -1 | 1) => {
    if (mode === "blocks") moveBlocks(editor, ids, direction);
    else if (direction < 0) editor.moveBlocksUp();
    else editor.moveBlocksDown();
  };

  if (single?.type === "image" && (single.props as { url?: string }).url) {
    items.push({
      id: "image-view",
      label: "View full size",
      icon: "maximize-2",
      run: () => editor.domElement?.dispatchEvent(new CustomEvent(VIEW_IMAGE_EVENT, { bubbles: true, detail: { blockId: single.id } })),
    });
  }
  if (single?.type === "codeBlock") {
    items.push({
      id: "code-copy",
      label: "Copy code",
      icon: "copy",
      run: () => {
        const text = ((single.content as { text?: string }[] | undefined) ?? []).map((part) => part.text ?? "").join("");
        void copyText(text, "Code copied");
      },
    });
  }
  if (editable && single?.type === "table" && target.cell) {
    const rows = tableItems(editor, single, target.cell);
    if (rows.length) items.push({ id: "table", label: "Rows and columns", icon: "table-2", children: rows });
  }

  if (editable) {
    const allText = blocks.every(hasInlineContent);
    const turnInto = allText ? turnIntoItems(editor, blocks, ids) : [];
    if (turnInto.length) items.push({ id: "turn-into", label: "Turn into", icon: "repeat-2", children: turnInto });
    items.push(...colorItems(editor, blocks, ids));
    if (allDividers(blocks)) {
      const styles = new Set(blocks.map((b) => dividerStyleOf((b.props as Record<string, unknown>).lineStyle)));
      const current = styles.size === 1 ? [...styles][0] : undefined;
      items.push({
        id: "line-style",
        label: "Line style",
        icon: "shapes",
        children: DIVIDER_STYLES.map((style) => ({
          id: `line-style-${style.value}`,
          label: style.label,
          checked: current === style.value,
          run: () => setDividerStyle(editor, ids, style.value),
        })),
      });
    }
    items.push({ id: "duplicate", label: "Duplicate", icon: "copy-plus", hint: mode === "blocks" ? `${MOD}D` : undefined, run: () => duplicateBlocks(editor, ids) });
  }
  if (single && pageId) {
    items.push({ id: "block-link", label: "Copy link to block", icon: "link", run: () => void copyText(pageHref(pageId, single.id), "Link copied") });
  }
  if (editable) {
    // Moving is one row with its own menu, so the block section stays short.
    const moves: PopupMenuItem[] = [
      { id: "move-up", label: "Move up", icon: "arrow-up", hint: `${MOD}${SHIFT}↑`, disabled: !canMoveBlocks(editor, ids, -1), run: () => move(-1) },
      { id: "move-down", label: "Move down", icon: "arrow-down", hint: `${MOD}${SHIFT}↓`, disabled: !canMoveBlocks(editor, ids, 1), run: () => move(1) },
    ];
    if (pageId && !containsBlockType(blocks, ["database"])) {
      moves.push(
        { type: "separator" },
        { id: "move-to", label: "Move to page…", icon: "file-input", run: () => requestMoveBlocks(editor, pageId, ids) },
        {
          id: "turn-into-page",
          label: blocks.length > 1 ? "Turn into a new page" : "Turn into page",
          icon: "file-plus-2",
          run: () => {
            const state = useAppStore.getState();
            void extractToPage(editor, ids, pageId, { extract: state.extractBlocksToPage, notify: state.notify });
          },
        },
      );
    }
    items.push({ id: "move", label: "Move", icon: "move", children: moves });
  }
  if (single) {
    const contributed = contributedMenuEntries({
      menu: "block",
      pageId,
      blockId: single.id,
      blockType: single.type === "custom" ? String((single.props as { kind?: string }).kind ?? "") : single.type,
    });
    if (contributed.length) items.push({ type: "separator" }, ...contributed);
  }
  if (editable) {
    items.push(
      { type: "separator" },
      { id: "delete", label: blocks.length > 1 ? `Delete ${blocks.length} blocks` : "Delete block", icon: "trash-2", danger: true, hint: mode === "blocks" ? "Del" : undefined, run: () => removeBlocks(editor, ids) },
    );
  }
  return items;
}

/** Joins sections with one separator between non-empty ones. */
function joinSections(sections: PopupMenuItem[][]): PopupMenuItem[] {
  const out: PopupMenuItem[] = [];
  for (const section of sections) {
    if (!section.length) continue;
    if (out.length) out.push({ type: "separator" });
    out.push(...section);
  }
  return out;
}

/** Items for the menu, from what was clicked and the (settled) selection. Exported for tests. */
export function buildEditorMenu(options: EditorMenuOptions, target: PointerTarget, mode: Mode, ids: string[], pos: number | null): PopupMenuItem[] {
  const { editor, readOnly, pageId } = options;
  const editable = !readOnly && editor.isEditable;
  const view = editor.prosemirrorView;
  const hasSelection = mode === "blocks" || !view.state.selection.empty;

  const clipboard: PopupMenuItem[] = [
    ...(editable ? [{ id: "cut", label: "Cut", icon: "scissors", hint: `${MOD}X`, disabled: !hasSelection, run: () => void clipboardAction(editor, "cut", mode, ids) }] : []),
    { id: "copy", label: "Copy", icon: "copy", hint: `${MOD}C`, disabled: !hasSelection, run: () => void clipboardAction(editor, "copy", mode, ids) },
    ...(editable
      ? [
          { id: "paste", label: "Paste", icon: "clipboard-paste", hint: `${MOD}V`, run: () => void pasteFromMenu(editor, false) },
          { id: "paste-plain", label: "Paste as plain text", icon: "clipboard-type", hint: `${MOD}${SHIFT}V`, run: () => void pasteFromMenu(editor, true) },
        ]
      : []),
    {
      id: "select-all",
      label: "Select all",
      icon: "text-select",
      hint: `${MOD}A`,
      run: () => {
        view.focus();
        selectBlockRange(view, allBlocksRange(view.state.doc));
      },
    },
  ];

  const text: PopupMenuItem[] = [];
  if (mode === "text" && editable) {
    const formats = formatItems(editor);
    if (formats.length) text.push({ id: "format", label: "Format", icon: "bold", children: formats });
    if (!target.link && "link" in view.state.schema.marks) text.push({ id: "link-add", label: "Add link…", icon: "link", hint: `${MOD}K`, run: () => void addLink(editor) });
    const selected = editor.getSelectedText();
    if (selected.trim()) text.push({ id: "ask-ai", label: "Ask AI", icon: "sparkles", children: assistantSelectionItems(selected, pageId) });
  }


  return joinSections([linkItems(editor, target, readOnly, pos), clipboard, text, blockItems(editor, ids, options, mode, target)]);
}

/**
 * Opens the editor's menu for a right-click. Returns false (and leaves the
 * event alone) when the click belongs to someone else: a field inside the
 * page, an embed with its own menu, or Shift held for the browser's menu.
 */
const DATABASE_EMBED = ".db-block, .bn-block-content[data-content-type=\"database\"]";

export function openEditorContextMenu(event: PointerLike, options: EditorMenuOptions): boolean {
  const { editor } = options;
  const view = editor.prosemirrorView;
  const element = event.target instanceof Element ? event.target : null;
  if (!view || view.isDestroyed || !element || event.defaultPrevented || event.shiftKey) return false;
  if (!view.dom.contains(element)) return false;
  // Fields inside the page (a caption, a collection's cells) keep their own menu.
  const field = element.closest("input, textarea, select, [contenteditable='true']");
  if (field && field !== view.dom) return false;
  // An inline database owns its right-clicks (rows, cards and view tabs have their
  // own menus); the click must not select and highlight the whole block.
  if (element.closest(DATABASE_EMBED)) return false;

  const target = readTarget(view, element);
  const coords = { left: event.clientX, top: event.clientY };
  const { mode, ids } = settleSelection(view, target, coords);
  const pos = view.posAtCoords(coords)?.pos ?? null;
  const items = buildEditorMenu(options, target, mode, ids, pos);
  if (!items.length) return false;

  void popups.contextMenu(event, items, { width: 248, className: "editor-context-menu" }).then(() => {
    // The menu held focus; give it back unless the choice moved it on (a dialog, the assistant).
    requestAnimationFrame(() => {
      if (view.isDestroyed) return;
      const active = document.activeElement;
      if (!active || active === document.body || active.closest("[role='menu']")) view.focus();
    });
  });
  return true;
}
