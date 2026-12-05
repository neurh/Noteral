/**
 * The page title field: one line of plain text that can hold page mentions.
 *
 * Typing "@" opens the same page and date list as the page body (without
 * plugin rows, which insert blocks); a chosen page becomes a chip that opens
 * it and follows its renames. The title is still saved as plain text, with
 * the chips' places kept beside it (lib/titleMentions), so everything else
 * that shows a title is unchanged.
 *
 * It is a tiny ProseMirror editor (a doc of text and mention atoms) rather
 * than a textarea, because a textarea cannot show a chip, and ProseMirror
 * gives the caret, IME composition, undo and atom deletion for free. Paste
 * and drop take plain text only; Enter never makes a second line.
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Schema, type Node as PMNode } from "prosemirror-model";
import { EditorState, TextSelection, type Transaction } from "prosemirror-state";
import { EditorView, type NodeView } from "prosemirror-view";
import { history, redo, undo } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import type { DefaultReactSuggestionItem } from "@blocknote/react";
import { useAppStore } from "../store";
import { pageFromState, trashedFromState } from "../lib/pageSelectors";
import { sameTitleMentions, titleParts, type TitleMention, type TitleValue } from "../lib/titleMentions";
import { mentionRows, type MentionTarget } from "./MentionMenu";
import { MENTION_TRIGGER } from "./PluginSuggesters";
import { PageLinkChip } from "./PageLink";
import "../styles/title-mentions.css";

export const titleSchema = new Schema({
  nodes: {
    doc: { content: "inline*" },
    text: { group: "inline" },
    mention: {
      group: "inline",
      inline: true,
      atom: true,
      selectable: true,
      draggable: false,
      attrs: { pageId: { default: "" }, text: { default: "" } },
      leafText: (node) => String(node.attrs.text),
      toDOM: (node) => ["span", { "data-title-mention": String(node.attrs.pageId) }, String(node.attrs.text)],
      parseDOM: [
        {
          tag: "span[data-title-mention]",
          getAttrs: (dom) => ({ pageId: (dom as HTMLElement).getAttribute("data-title-mention") ?? "", text: (dom as HTMLElement).textContent ?? "" }),
        },
      ],
    },
  },
});

/** What a chip reads as in the saved title: the mentioned page's title now. */
function liveTitle(pageId: string, fallback: string): string {
  const state = useAppStore.getState();
  const page = pageFromState(state, pageId);
  if (page) return page.title.trim() || "Untitled";
  const trashed = trashedFromState(state, pageId);
  if (trashed) return trashed.title.trim() || "Untitled";
  return fallback || "Untitled";
}

function docFrom(value: TitleValue): PMNode {
  const nodes = titleParts(value.text, value.mentions).flatMap((part) => {
    if ("pageId" in part) return [titleSchema.nodes.mention.create({ pageId: part.pageId, text: part.text })];
    return part.text ? [titleSchema.text(part.text.replace(/[\r\n]+/g, " "))] : [];
  });
  return titleSchema.nodes.doc.create(null, nodes);
}

/** The doc as the title's text and mentions (not yet trimmed: that is done on save). */
export function valueOf(doc: PMNode): TitleValue {
  let text = "";
  const mentions: TitleMention[] = [];
  doc.forEach((node) => {
    if (node.isText) {
      text += node.text ?? "";
    } else if (node.type === titleSchema.nodes.mention) {
      const name = liveTitle(String(node.attrs.pageId), String(node.attrs.text));
      mentions.push({ pageId: String(node.attrs.pageId), start: text.length, text: name });
      text += name;
    }
  });
  return { text, mentions };
}

function sameValue(a: TitleValue, b: TitleValue): boolean {
  return a.text === b.text && sameTitleMentions(a.mentions, b.mentions);
}

let chipKeys = 0;
/** The open title editors, for tests that drive one the way typing does. */
export const titleViews = new WeakMap<Element, EditorView>();

/** "@" opens the menu at the start of the title or after a space or an opening bracket. */
const TRIGGER_AFTER = /^$|[\s([{"'“‘]$/;

interface MenuState {
  /** Position of the "@". */
  from: number;
  query: string;
}

export interface TitleEditorHandle {
  readonly dom: HTMLElement | null;
  focus: () => void;
  selectAll: () => void;
  focusEnd: () => void;
  blur: () => void;
  hasFocus: () => boolean;
  scrollIntoView: (options?: ScrollIntoViewOptions) => void;
}

export interface TitleEditorProps {
  /** The page the title belongs to (left out of its own mention list; new pages go inside it). */
  pageId: string;
  value: TitleValue;
  onChange: (value: TitleValue) => void;
  onBlur: () => void;
  /** Enter, when the menu is closed. */
  onEnter: () => void;
  onEscape: () => void;
  /** ArrowDown at the end of the title: true when the caret left it. */
  onArrowDownAtEnd: () => boolean;
  /** Tab: true when the caret left it. */
  onTab: () => boolean;
  readOnly?: boolean;
  /** "@" opens the mention menu (pages only: other kinds keep their own data format). */
  allowMentions?: boolean;
  className?: string;
  ariaLabel: string;
  placeholder?: string;
  tooltip?: string;
}

class MentionNodeView implements NodeView {
  dom: HTMLElement;
  constructor(
    public node: PMNode,
    private chips: { add: (dom: HTMLElement, pageId: string) => void; remove: (dom: HTMLElement) => void },
  ) {
    this.dom = document.createElement("span");
    this.dom.className = "title-mention";
    this.dom.contentEditable = "false";
    this.dom.dataset.titleMention = String(node.attrs.pageId);
    chips.add(this.dom, String(node.attrs.pageId));
  }
  update(node: PMNode) {
    if (node.type !== this.node.type || node.attrs.pageId !== this.node.attrs.pageId) return false;
    this.node = node;
    return true;
  }
  // The chip is a button: let it take its own clicks and keys.
  stopEvent(event: Event) {
    return event.type !== "dragstart" && event.type !== "drop" && event.type !== "dragover";
  }
  ignoreMutation() {
    return true;
  }
  destroy() {
    this.chips.remove(this.dom);
  }
}

export const TitleEditor = forwardRef<TitleEditorHandle, TitleEditorProps>(function TitleEditor(props, ref) {
  const { pageId, value, readOnly = false, className, ariaLabel, placeholder = "Untitled", tooltip } = props;
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const latest = useRef(props);
  latest.current = props;
  const lastValue = useRef<TitleValue>(value);
  const [chips, setChips] = useState<Map<HTMLElement, { pageId: string; key: string }>>(() => new Map());
  const [menu, setMenu] = useState<MenuState | null>(null);
  const menuRef = useRef<MenuState | null>(null);
  menuRef.current = menu;
  const [active, setActive] = useState(0);
  const activeRef = useRef(0);
  activeRef.current = active;
  const [menuPos, setMenuPos] = useState<CSSProperties | null>(null);
  const menuElRef = useRef<HTMLDivElement>(null);
  /** Where a "@" was just typed, so the menu opens once it is in the doc. */
  const pendingTrigger = useRef<number | null>(null);
  const menuId = useMemo(() => `title-mentions-${Math.random().toString(36).slice(2, 9)}`, []);

  const chipRegistry = useMemo(
    () => ({
      add: (dom: HTMLElement, id: string) =>
        setChips((current) => {
          const next = new Map(current);
          next.set(dom, { pageId: id, key: `chip-${++chipKeys}` });
          return next;
        }),
      remove: (dom: HTMLElement) =>
        setChips((current) => {
          if (!current.has(dom)) return current;
          const next = new Map(current);
          next.delete(dom);
          return next;
        }),
    }),
    [],
  );

  const closeMenu = useCallback(() => {
    pendingTrigger.current = null;
    menuRef.current = null;
    setMenu(null);
  }, []);

  const target = useMemo<MentionTarget>(
    () => ({
      insertPage: (id) => {
        const view = viewRef.current;
        if (!view || view.isDestroyed) return;
        const { state } = view;
        const node = titleSchema.nodes.mention.create({ pageId: id, text: liveTitle(id, "Untitled") });
        const tr = state.tr.replaceSelectionWith(node, false);
        const after = tr.doc.resolve(tr.selection.from).nodeAfter;
        if (!after?.isText || !after.text?.startsWith(" ")) tr.insertText(" ");
        view.dispatch(tr.scrollIntoView());
      },
      insertText: (text) => {
        const view = viewRef.current;
        if (!view || view.isDestroyed) return;
        view.dispatch(view.state.tr.insertText(`${text} `).scrollIntoView());
      },
    }),
    [],
  );

  const items = useMemo<DefaultReactSuggestionItem[]>(() => (menu ? mentionRows(target, pageId, menu.query) : []), [menu?.query, menu !== null, pageId, target]);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  useEffect(() => setActive(0), [menu?.query]);

  const choose = useCallback(
    (item: DefaultReactSuggestionItem | undefined) => {
      const view = viewRef.current;
      const open = menuRef.current;
      if (!view || !open || !item) return;
      const to = Math.max(open.from, view.state.selection.from);
      closeMenu();
      // The "@query" goes, then the row puts its chip or text at the caret.
      view.dispatch(view.state.tr.delete(open.from, to));
      item.onItemClick();
      view.focus();
    },
    [closeMenu],
  );

  // Where the menu stands after a change: still open while the caret is in its "@query".
  const trackMenu = useCallback(
    (state: EditorState, tr?: Transaction) => {
      let open = menuRef.current;
      if (pendingTrigger.current !== null) {
        const at = pendingTrigger.current;
        pendingTrigger.current = null;
        if (state.doc.textBetween(at, Math.min(at + 1, state.doc.content.size)) === MENTION_TRIGGER) open = { from: at, query: "" };
      } else if (open && tr) {
        open = { ...open, from: tr.mapping.map(open.from, -1) };
      }
      if (!open) return;
      const { selection, doc } = state;
      const from = open.from;
      const valid =
        selection.empty &&
        from + 1 <= doc.content.size &&
        doc.textBetween(from, from + 1) === MENTION_TRIGGER &&
        selection.from > from;
      const query = valid ? doc.textBetween(from + 1, selection.from, "", "￼") : "";
      if (!valid || query.includes("￼") || /^\s/.test(query) || /\s{2}/.test(query) || query.length > 80) {
        if (menuRef.current) closeMenu();
        return;
      }
      if (menuRef.current?.from === from && menuRef.current.query === query) return;
      menuRef.current = { from, query };
      setMenu({ from, query });
    },
    [closeMenu],
  );

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const view: EditorView = new EditorView(host, {
      state: EditorState.create({
        doc: docFrom(lastValue.current),
        plugins: [history(), keymap({ "Mod-z": undo, "Shift-Mod-z": redo, "Mod-y": redo })],
      }),
      editable: () => !latest.current.readOnly,
      attributes: (state) => {
        const p = latest.current;
        const open = !!menuRef.current;
        return {
          class: `title-editor ${p.className ?? ""}${state.doc.content.size === 0 ? " is-empty" : ""}`.trim(),
          role: "textbox",
          "aria-label": p.ariaLabel,
          "aria-multiline": "false",
          "aria-autocomplete": "list",
          "aria-expanded": open ? "true" : "false",
          ...(open ? { "aria-controls": menuId } : {}),
          "data-placeholder": p.placeholder ?? "Untitled",
          spellcheck: "false",
          dir: "auto",
          ...(p.readOnly ? { "aria-readonly": "true" } : {}),
          ...(p.tooltip ? { title: p.tooltip } : {}),
        };
      },
      nodeViews: { mention: (node) => new MentionNodeView(node, chipRegistry) },
      clipboardTextSerializer: (slice) => slice.content.textBetween(0, slice.content.size, "", (leaf) => String(leaf.attrs.text ?? "")),
      handleTextInput: (v, from, _to, text) => {
        if (text !== MENTION_TRIGGER || latest.current.readOnly || latest.current.allowMentions === false) return false;
        const before = v.state.doc.textBetween(Math.max(0, from - 1), from, "", "￼");
        if (TRIGGER_AFTER.test(before)) pendingTrigger.current = from;
        return false;
      },
      handlePaste: (v, event) => {
        const text = (event.clipboardData?.getData("text/plain") ?? "").replace(/[\r\n\t]+/g, " ");
        if (text) v.dispatch(v.state.tr.insertText(text).scrollIntoView());
        return true;
      },
      handleDrop: (v, event, _slice, moved) => {
        if (moved) return false;
        const text = (event.dataTransfer?.getData("text/plain") ?? "").replace(/[\r\n\t]+/g, " ").trim();
        if (!text) return true;
        const at = v.posAtCoords({ left: event.clientX, top: event.clientY });
        const pos = at ? at.pos : v.state.selection.from;
        v.dispatch(v.state.tr.insertText(text, pos));
        return true;
      },
      handleKeyDown: (v, event) => {
        if (v.composing || event.isComposing || event.keyCode === 229) return false;
        const p = latest.current;
        const open = menuRef.current;
        if (open) {
          const list = itemsRef.current;
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            if (!list.length) return true;
            const step = event.key === "ArrowDown" ? 1 : -1;
            setActive((activeRef.current + step + list.length) % list.length);
            return true;
          }
          if ((event.key === "Enter" || event.key === "Tab") && list.length) {
            choose(list[Math.min(activeRef.current, list.length - 1)]);
            return true;
          }
          if (event.key === "Escape") {
            closeMenu();
            return true;
          }
          if (event.key === "Enter" || event.key === "Tab") closeMenu();
        }
        const { selection, doc } = v.state;
        if (event.key === "Enter") {
          p.onEnter();
          return true;
        }
        if (event.key === "Escape") {
          p.onEscape();
          return true;
        }
        if (event.key === "ArrowDown" && !event.shiftKey && !event.altKey) {
          // Leave the title only from its end, as a heading would.
          if (selection.empty && selection.from === doc.content.size) return p.onArrowDownAtEnd();
          return false;
        }
        if (event.key === "Tab" && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey) return p.onTab();
        // A chip goes whole.
        if ((event.key === "Backspace" || event.key === "Delete") && selection.empty && !event.altKey && !event.ctrlKey && !event.metaKey) {
          const $pos = selection.$from;
          const node = event.key === "Backspace" ? $pos.nodeBefore : $pos.nodeAfter;
          if (node?.type === titleSchema.nodes.mention) {
            const from = event.key === "Backspace" ? $pos.pos - node.nodeSize : $pos.pos;
            v.dispatch(v.state.tr.delete(from, from + node.nodeSize).scrollIntoView());
            return true;
          }
        }
        return false;
      },
      handleDOMEvents: {
        blur: () => {
          closeMenu();
          latest.current.onBlur();
          return false;
        },
      },
      dispatchTransaction(tr) {
        const next = view.state.apply(tr);
        view.updateState(next);
        trackMenu(next, tr);
        if (tr.docChanged) {
          const out = valueOf(next.doc);
          lastValue.current = out;
          latest.current.onChange(out);
        }
      },
    });
    viewRef.current = view;
    titleViews.set(view.dom, view);
    return () => {
      viewRef.current = null;
      titleViews.delete(view.dom);
      view.destroy();
    };
  }, [chipRegistry, choose, closeMenu, menuId, trackMenu]);

  // A value from outside (another rename, Escape, a switch of page) replaces the doc.
  useEffect(() => {
    const view = viewRef.current;
    if (!view || sameValue(value, lastValue.current)) return;
    if (sameValue(value, valueOf(view.state.doc))) {
      lastValue.current = value;
      return;
    }
    lastValue.current = value;
    const focused = view.hasFocus();
    const state = EditorState.create({ doc: docFrom(value), plugins: view.state.plugins });
    view.updateState(focused ? state.apply(state.tr.setSelection(TextSelection.atEnd(state.doc))) : state);
    closeMenu();
  }, [value, closeMenu]);

  // Read-only, label and tooltip changes reach the DOM; so does the menu's open state.
  useEffect(() => {
    viewRef.current?.setProps({});
  }, [readOnly, ariaLabel, placeholder, tooltip, className, menu !== null]);

  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!menu || !view) {
      setMenuPos(null);
      return;
    }
    let rect: { left: number; top: number; bottom: number };
    try {
      rect = view.coordsAtPos(menu.from);
    } catch {
      const box = view.dom.getBoundingClientRect();
      rect = { left: box.left, top: box.top, bottom: box.bottom };
    }
    const height = menuElRef.current?.offsetHeight ?? 0;
    const width = menuElRef.current?.offsetWidth ?? 320;
    const roomBelow = window.innerHeight - rect.bottom;
    const below = roomBelow >= Math.min(height, 360) + 12 || roomBelow >= rect.top;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    setMenuPos(below ? { left, top: rect.bottom + 6 } : { left, bottom: window.innerHeight - rect.top + 6 });
  }, [menu, items.length]);

  useEffect(() => {
    if (!menu) return;
    const list = menuElRef.current;
    list?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [active, menu]);

  useImperativeHandle(
    ref,
    () => ({
      get dom() {
        return viewRef.current?.dom ?? null;
      },
      focus: () => viewRef.current?.focus(),
      selectAll: () => {
        const view = viewRef.current;
        if (!view) return;
        view.focus();
        view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 0, view.state.doc.content.size)));
      },
      focusEnd: () => {
        const view = viewRef.current;
        if (!view) return;
        view.focus();
        view.dispatch(view.state.tr.setSelection(TextSelection.atEnd(view.state.doc)));
      },
      blur: () => (viewRef.current?.dom as HTMLElement | undefined)?.blur(),
      hasFocus: () => !!viewRef.current?.hasFocus(),
      scrollIntoView: (options) => viewRef.current?.dom.scrollIntoView(options),
    }),
    [],
  );

  let lastGroup: string | undefined;
  return (
    <>
      <div ref={hostRef} className="title-editor-host" />
      {[...chips].map(([dom, chip]) => createPortal(<PageLinkChip pageId={chip.pageId} />, dom, chip.key))}
      {menu && items.length
        ? createPortal(
            <div
              ref={menuElRef}
              id={menuId}
              className="title-mention-menu"
              role="listbox"
              aria-label="Mention"
              style={menuPos ?? { left: -9999, top: 0, visibility: "hidden" }}
              // The caret stays in the title while a row is picked.
              onMouseDown={(event) => event.preventDefault()}
            >
              {items.map((item, index) => {
                const label = item.group !== lastGroup ? item.group : undefined;
                lastGroup = item.group;
                return (
                  <div key={`${item.group}-${item.title}-${index}`} className="title-mention-group">
                    {label ? <div className="title-mention-label">{label}</div> : null}
                    <div
                      role="option"
                      data-index={index}
                      aria-selected={index === active}
                      className="title-mention-item"
                      onMouseEnter={() => setActive(index)}
                      onClick={() => choose(item)}
                    >
                      <span className="title-mention-item-icon">{item.icon}</span>
                      <span className="title-mention-item-body">
                        <span className="title-mention-item-title">{item.title}</span>
                        {item.subtext ? <span className="title-mention-item-subtitle">{item.subtext}</span> : null}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>,
            document.body,
          )
        : null}
    </>
  );
});
