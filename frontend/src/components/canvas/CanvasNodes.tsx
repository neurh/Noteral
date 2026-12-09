import { Check, Code2, Ellipsis, ExternalLink, FileText, ImageOff, Link2, Lock, Play, Square } from "lucide-react";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent as ReactClipboardEvent, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Favicon } from "../../browser/WebTabIcon";
import { openMarkdownLink } from "../../lib/links";
import { playerFrameUrl, playerHostBase } from "../../lib/playerHost";
import { Markdown } from "../../lib/markdownView";
import { openPageOrExplain } from "../../lib/mentions";
import { previewMarkdown, readPageDoc } from "../../lib/pagePreview";
import { useAppStore } from "../../store";
import { KindIcon } from "../KindIcon";
import { PageIcon } from "../PageIcon";
import { DatabaseCard, FolderCard, PageBlocks } from "./CanvasPageContent";
import { CustomCardBody } from "./CustomCardBody";
import { shapePath } from "./canvasShapes";
import { canvasToMarkdown, embedOf, formatChecklist, parseChecklist, taskProgress, hostOf, parseCanvas, strokePath, toneClass, toneVars, type CanvasNode, type Checklist, type Side } from "./canvasModel";

function titleOf(pageId: string): string {
  return useAppStore.getState().pages.find((page) => page.id === pageId)?.title ?? "";
}

/** The newest saved or live body of another page. */
function pageBody(workspaceId: string, pageId: string, updatedAt: string): Promise<string> {
  const loaded = useAppStore.getState().documents[pageId]?.docJson;
  if (loaded != null) return Promise.resolve(loaded);
  return readPageDoc(workspaceId, pageId, updatedAt);
}

function previewOf(docJson: string): string {
  if (docJson.trimStart().startsWith("{")) {
    const doc = parseCanvas(docJson);
    if (doc.nodes.length) return canvasToMarkdown(doc, titleOf);
  }
  return previewMarkdown(docJson, titleOf);
}

const SIDES: Side[] = ["top", "right", "bottom", "left"];

export interface NodeViewProps {
  node: CanvasNode;
  selected: boolean;
  editing: boolean;
  highlighted: boolean;
  /** A connection is being dragged over this node. */
  target: boolean;
  /** Shows the connection dots and resize handles. */
  handles: boolean;
  onTextChange: (id: string, text: string, grow: number | null) => void;
  onEndEdit: (id: string, cancel: boolean) => void;
  onLabelChange?: (id: string, label: string) => void;
  /** Saves a change a card makes to itself (a database card's view, a plugin card's data). */
  onPatch?: (id: string, patch: Partial<CanvasNode>) => void;
  /** The canvas page these cards belong to. */
  canvasId?: string;
}

/**
 * What a double-click landed on. Pressing a card captures the pointer on the board (to drag
 * it), and the browser then aims the click and double-click at the board, not the card: so
 * ask what is under the pointer, or a double-click on a card would add a new one on top.
 */
export function doubleClickTarget(event: { target: EventTarget | null; currentTarget: EventTarget | null; clientX: number; clientY: number }): HTMLElement {
  const target = event.target as HTMLElement;
  if (target !== event.currentTarget || typeof document.elementFromPoint !== "function") return target;
  const hit = document.elementFromPoint(event.clientX, event.clientY);
  return hit instanceof HTMLElement && (event.currentTarget as HTMLElement).contains(hit) ? hit : target;
}

/** Text, note and shape cards keep a size step: small, normal, large, huge. */
const SIZE_CLASS = ["", "is-small", "", "is-large", "is-huge"];

export const NodeView = memo(function NodeView({ node, selected, editing, highlighted, target, handles, onTextChange, onEndEdit, onPatch, canvasId }: NodeViewProps) {
  const style: CSSProperties = {
    transform: `translate(${node.x}px, ${node.y}px)`,
    width: node.width,
    height: node.height,
  };
  const tone = node.color ? ` ${toneClass(node.color)}` : "";
  Object.assign(style, toneVars(node.color));
  const classes = [
    "canvas-node",
    `type-${node.type}`,
    node.type === "shape" ? `shape-${node.shape ?? "rounded"}` : "",
    node.color ? "has-color" : "",
    selected ? "is-selected" : "",
    editing ? "is-editing" : "",
    highlighted ? "is-found" : "",
    target ? "is-target" : "",
    node.locked ? "is-locked" : "",
    node.align ? `align-${node.align}` : "",
    node.font ? `font-${node.font}` : "",
    node.border ? `border-${node.border}` : "",
    node.fill ? `fill-${node.fill}` : "",
    SIZE_CLASS[node.size ?? 2],
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <div className={classes + tone} style={style} data-node-id={node.id}>
      <NodeBody node={node} editing={editing} selected={selected} onTextChange={onTextChange} onEndEdit={onEndEdit} onPatch={onPatch} canvasId={canvasId} />
      {node.locked && selected ? (
        <span className="canvas-node-lock" aria-label="Locked">
          <Lock size={11} />
        </span>
      ) : null}
      {handles && node.type !== "draw" && !node.locked
        ? SIDES.map((side) => <span key={side} className={`canvas-connector side-${side}`} data-connector={side} title="Drag to connect" data-tip="off" />)
        : null}
    </div>
  );
});

function NodeBody({ node, editing, selected, onTextChange, onEndEdit, onPatch, canvasId }: Pick<NodeViewProps, "node" | "editing" | "selected" | "onTextChange" | "onEndEdit" | "onPatch" | "canvasId">) {
  switch (node.type) {
    case "text":
    case "note":
      return <TextBody node={node} editing={editing} onTextChange={onTextChange} onEndEdit={onEndEdit} />;
    case "shape":
      return (
        <>
          <ShapeOutline node={node} />
          <TextBody node={node} editing={editing} onTextChange={onTextChange} onEndEdit={onEndEdit} />
        </>
      );
    case "page":
      return <PageBody node={node} onPatch={onPatch} />;
    case "image":
      return <ImageBody node={node} />;
    case "link":
      return <LinkBody node={node} />;
    case "embed":
      return <EmbedBody node={node} selected={selected} />;
    case "group":
      return <GroupBody node={node} editing={editing} onTextChange={onTextChange} onEndEdit={onEndEdit} />;
    case "draw":
      return <DrawBody node={node} />;
    case "icon":
      return <IconBody node={node} />;
    case "custom":
      return <CustomCardBody node={node} canvasId={canvasId ?? ""} selected={selected || editing} editing={editing} onPatch={onPatch} />;
  }
}

function ShapeOutline({ node }: { node: CanvasNode }) {
  const w = node.width;
  const h = node.height;
  const d = shapePath(node.shape ?? "rounded", w, h);
  return (
    <svg className="canvas-shape-outline" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

function TextBody({ node, editing, onTextChange, onEndEdit }: Pick<NodeViewProps, "node" | "editing" | "onTextChange" | "onEndEdit">) {
  const text = node.text ?? "";
  if (editing) return <TextEditor node={node} onTextChange={onTextChange} onEndEdit={onEndEdit} />;
  if (!text.trim()) {
    return (
      <div className="canvas-card-body canvas-scroll">
        <span className="canvas-card-placeholder">{node.type === "note" ? "Sticky note" : node.type === "shape" ? "" : "Empty card"}</span>
      </div>
    );
  }
  const tasks = node.type === "shape" ? null : taskProgress(text);
  return (
    <div className="canvas-card-body canvas-scroll">
      <Markdown source={text} className={`canvas-md${node.locked ? "" : " has-live-tasks"}`} onLink={openMarkdownLink} images />
      {tasks && tasks.total > 1 ? (
        <div className={`canvas-task-progress${tasks.done === tasks.total ? " is-complete" : ""}`} title={`${tasks.done} of ${tasks.total} done`}>
          <span className="canvas-task-bar" aria-hidden="true">
            <span style={{ width: `${Math.round((tasks.done / tasks.total) * 100)}%` }} />
          </span>
          <span className="canvas-task-count">
            {tasks.done}/{tasks.total}
          </span>
        </div>
      ) : null}
    </div>
  );
}

/** A to-do card is edited as a list of checkboxes; any other card as Markdown. */
function TextEditor({ node, onTextChange, onEndEdit }: Pick<NodeViewProps, "node" | "onTextChange" | "onEndEdit">) {
  // Decided once per edit, so the editor does not swap under the caret.
  const [list] = useState(() => (node.type === "shape" ? null : parseChecklist(node.text ?? "")));
  const [markdown, setMarkdown] = useState(false);
  if (node.type === "shape") return <ShapeEditor node={node} onTextChange={onTextChange} onEndEdit={onEndEdit} />;
  if (list && !markdown) return <ChecklistEditor node={node} initial={list} onTextChange={onTextChange} onEndEdit={onEndEdit} onMarkdown={() => setMarkdown(true)} />;
  return <CardEditor node={node} onTextChange={onTextChange} onEndEdit={onEndEdit} />;
}

/**
 * Writing in a shape: the field covers the shape's whole text area (the shape less a
 * small inset; the box inscribed in an ellipse, diamond, triangle and the like), in the shape's own type,
 * size and alignment, so the text does not move or change when editing starts. The
 * text stays centered top to bottom as it is typed, and the shape grows taller once
 * it no longer fits.
 */
function ShapeEditor({ node, onTextChange, onEndEdit }: Pick<NodeViewProps, "node" | "onTextChange" | "onEndEdit">) {
  const ref = useRef<HTMLTextAreaElement>(null);

  /** Height of the text alone, in world units (layout ignores the view's scale). */
  function contentHeight(el: HTMLTextAreaElement): { content: number; box: number } {
    const height = el.style.height;
    const padding = el.style.paddingTop;
    el.style.paddingTop = "0px";
    const box = el.clientHeight;
    el.style.height = "0px";
    const content = el.scrollHeight;
    el.style.height = height;
    el.style.paddingTop = padding;
    return { content, box };
  }

  function center(el: HTMLTextAreaElement) {
    const { content, box } = contentHeight(el);
    el.style.paddingTop = `${Math.max(0, Math.floor((box - content) / 2))}px`;
  }

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    center(el);
    el.focus({ preventScroll: true });
    const end = el.value.length;
    el.setSelectionRange(end, end);
    // Focus and caret once, when editing starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep the text centered as it changes and when the shape is resized or restyled.
  useLayoutEffect(() => {
    if (ref.current) center(ref.current);
  });

  function grow(el: HTMLTextAreaElement): number | null {
    const { content, box } = contentHeight(el);
    if (content <= box + 1 || box <= 0) return null;
    // The text area is a share of the shape (all but the inset for a box, about half
    // for a diamond), so grow the shape by the same share.
    const needed = Math.ceil((node.height * content) / box) + 2;
    return needed > node.height ? Math.min(needed, 4000) : null;
  }

  return (
    <div
      className="canvas-card-body is-editing"
      onPointerDown={(event) => {
        // A press anywhere in the shape (outside the field's text) keeps the caret.
        if (event.target !== ref.current) {
          event.preventDefault();
          ref.current?.focus({ preventScroll: true });
        }
        event.stopPropagation();
      }}
    >
      <textarea
        ref={ref}
        className="canvas-card-input canvas-shape-input"
        value={node.text ?? ""}
        spellCheck
        placeholder="Type something"
        aria-label="Shape text"
        onChange={(event) => onTextChange(node.id, event.target.value, grow(event.target))}
        onBlur={() => onEndEdit(node.id, false)}
        onKeyDown={(event) => {
          if (event.key === "Escape" || ((event.ctrlKey || event.metaKey) && event.key === "Enter")) {
            event.preventDefault();
            event.stopPropagation();
            onEndEdit(node.id, false);
          }
        }}
        onPointerDown={(event) => event.stopPropagation()}
        onWheel={(event) => event.stopPropagation()}
      />
    </div>
  );
}

/**
 * Edits a to-do card as real checkboxes and lines of text, so a new list never
 * shows its "- [ ]" Markdown. Each change is written back as Markdown.
 */
function ChecklistEditor({
  node,
  initial,
  onTextChange,
  onEndEdit,
  onMarkdown,
}: Pick<NodeViewProps, "node" | "onTextChange" | "onEndEdit"> & { initial: Checklist; onMarkdown: () => void }) {
  const [list, setList] = useState(initial);
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef(list);
  listRef.current = list;
  // Where the caret goes after the next render: a row (-1 is the title) and offset.
  const focusNext = useRef<{ row: number; caret: number } | null>({ row: initial.items.length - 1, caret: Number.MAX_SAFE_INTEGER });
  const done = useRef(false);
  const innerRef = useRef<HTMLDivElement>(null);

  // Grow the card when the list outgrows it. The editor sits in world units,
  // so its layout height is in world units too.
  useLayoutEffect(() => {
    const inner = innerRef.current;
    if (!inner || list === initial) return;
    const needed = Math.ceil(inner.offsetHeight + 26);
    if (needed > node.height + 1) onTextChange(node.id, formatChecklist(list), needed);
    // Only a changed list can need more room.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list]);

  useLayoutEffect(() => {
    const want = focusNext.current;
    if (!want) return;
    focusNext.current = null;
    const input = rootRef.current?.querySelector<HTMLInputElement>(`[data-row="${want.row}"]`);
    if (!input) return;
    input.focus({ preventScroll: true });
    const caret = Math.min(want.caret, input.value.length);
    input.setSelectionRange(caret, caret);
  });

  function commit(next: Checklist, focus?: { row: number; caret: number }) {
    if (focus) focusNext.current = focus;
    setList(next);
    listRef.current = next;
    onTextChange(node.id, formatChecklist(next), null);
  }

  function finish() {
    if (done.current) return;
    done.current = true;
    const current = listRef.current;
    const kept = { ...current, items: current.items.filter((item) => item.text.trim()) };
    // A list left without a single item is gone, unless its title was written.
    const titled = kept.title.trim() && kept.title !== initial.title;
    const text = kept.items.length ? formatChecklist(kept) : titled ? `**${kept.title.trim()}**` : "";
    if (text !== formatChecklist(current)) onTextChange(node.id, text, null);
    onEndEdit(node.id, false);
  }

  function setItem(index: number, patch: Partial<Checklist["items"][number]>, focus?: { row: number; caret: number }) {
    commit({ ...list, items: list.items.map((item, i) => (i === index ? { ...item, ...patch } : item)) }, focus);
  }

  function onItemKey(event: ReactKeyboardEvent<HTMLInputElement>, index: number) {
    const input = event.currentTarget;
    const { selectionStart, selectionEnd, value } = input;
    const caret = selectionStart ?? 0;
    const collapsed = selectionStart === selectionEnd;
    const item = list.items[index];
    const items = list.items;
    if (event.key === "Escape" || ((event.ctrlKey || event.metaKey) && event.key === "Enter")) {
      event.preventDefault();
      event.stopPropagation();
      finish();
    } else if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (!value.trim()) {
        // An empty item outdents, then ends the list.
        if (item.indent > 0) setItem(index, { indent: item.indent - 1 }, { row: index, caret: 0 });
        else finish();
        return;
      }
      const rest = value.slice(selectionEnd ?? caret);
      const next = [...items.slice(0, index), { ...item, text: value.slice(0, caret) }, { checked: false, text: rest, indent: item.indent }, ...items.slice(index + 1)];
      commit({ ...list, items: next }, { row: index + 1, caret: 0 });
    } else if (event.key === "Tab") {
      event.preventDefault();
      const max = index === 0 ? 0 : Math.min(3, items[index - 1].indent + 1);
      const indent = event.shiftKey ? Math.max(0, item.indent - 1) : Math.min(max, item.indent + 1);
      if (indent !== item.indent) setItem(index, { indent }, { row: index, caret });
    } else if (event.key === "Backspace" && collapsed && caret === 0) {
      if (item.indent > 0) {
        event.preventDefault();
        setItem(index, { indent: item.indent - 1 }, { row: index, caret: 0 });
      } else if (index > 0) {
        event.preventDefault();
        const prev = items[index - 1];
        const merged = [...items.slice(0, index - 1), { ...prev, text: prev.text + value }, ...items.slice(index + 1)];
        commit({ ...list, items: merged }, { row: index - 1, caret: prev.text.length });
      } else if (!value && items.length > 1) {
        event.preventDefault();
        commit({ ...list, items: items.slice(1) }, { row: 0, caret: 0 });
      }
    } else if (event.key === "Delete" && collapsed && caret === value.length && index < items.length - 1) {
      event.preventDefault();
      const next = items[index + 1];
      const merged = [...items.slice(0, index), { ...item, text: value + next.text }, ...items.slice(index + 2)];
      commit({ ...list, items: merged }, { row: index, caret });
    } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      const row = index + (event.key === "ArrowUp" ? -1 : 1);
      if (row < -1 || row >= items.length) return;
      event.preventDefault();
      focusRow(row, caret);
    }
  }

  function focusRow(row: number, caret: number) {
    const input = rootRef.current?.querySelector<HTMLInputElement>(`[data-row="${row}"]`);
    if (!input) return;
    input.focus({ preventScroll: true });
    const at = Math.min(caret, input.value.length);
    input.setSelectionRange(at, at);
  }

  function onPaste(event: ReactClipboardEvent<HTMLInputElement>, index: number) {
    const pasted = event.clipboardData.getData("text/plain");
    if (!pasted.includes("\n")) return;
    event.preventDefault();
    const input = event.currentTarget;
    const before = input.value.slice(0, input.selectionStart ?? 0);
    const after = input.value.slice(input.selectionEnd ?? input.value.length);
    // Each pasted line becomes an item; list markers and boxes are dropped.
    const lines = pasted.replace(/\r/g, "").split("\n").map((line) => {
      const box = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[([ xX])\]\s*)?(.*)$/.exec(line);
      return box ? { checked: !!box[1] && box[1] !== " ", text: box[2] } : { checked: false, text: line.trim() };
    }).filter((line, i, all) => line.text || (i > 0 && i < all.length - 1));
    if (!lines.length) return;
    const item = list.items[index];
    const added = lines.map((line, i) => ({
      checked: i === 0 ? item.checked : line.checked,
      text: (i === 0 ? before : "") + line.text + (i === lines.length - 1 ? after : ""),
      indent: item.indent,
    }));
    const last = index + added.length - 1;
    commit({ ...list, items: [...list.items.slice(0, index), ...added, ...list.items.slice(index + 1)] }, { row: last, caret: added[added.length - 1].text.length - after.length });
  }

  const progress = list.items.length > 1 ? list.items.filter((item) => item.checked).length : null;
  return (
    <div
      ref={rootRef}
      className="canvas-card-body canvas-scroll canvas-md has-live-tasks canvas-checklist"
      onBlur={(event) => {
        if (!rootRef.current?.contains(event.relatedTarget as Node | null)) finish();
      }}
      onMouseDown={(event) => {
        // Clicks between the rows keep the caret where it is.
        const target = event.target as HTMLElement;
        if (!target.closest("input, button")) event.preventDefault();
      }}
      onPointerDown={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
    >
      <div ref={innerRef} className="canvas-checklist-inner">
        <input
          data-row={-1}
          className="canvas-checklist-title"
          value={list.title}
          placeholder="Untitled list"
          aria-label="List title"
          spellCheck
          onChange={(event) => commit({ ...list, title: event.target.value })}
          onKeyDown={(event) => {
            if (event.key === "Escape" || ((event.ctrlKey || event.metaKey) && event.key === "Enter")) {
              event.preventDefault();
              event.stopPropagation();
              finish();
            } else if ((event.key === "Enter" && !event.nativeEvent.isComposing) || event.key === "ArrowDown") {
              event.preventDefault();
              focusRow(0, event.key === "Enter" ? 0 : event.currentTarget.selectionStart ?? 0);
            }
          }}
        />
        <ul className="canvas-checklist-items" role="list">
          {list.items.map((item, index) => (
            <li key={index} className={`canvas-checklist-item${item.checked ? " done" : ""}`} style={{ "--indent": item.indent } as CSSProperties}>
              <button
                type="button"
                className="md-check"
                role="checkbox"
                aria-checked={item.checked}
                aria-label={item.checked ? "Mark as not done" : "Mark as done"}
                tabIndex={-1}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => setItem(index, { checked: !item.checked })}
              >
                {item.checked ? <Check size={10} strokeWidth={3} /> : null}
              </button>
              <input
                data-row={index}
                value={item.text}
                placeholder={index === list.items.length - 1 ? "To-do" : ""}
                aria-label={`To-do ${index + 1}`}
                spellCheck
                onChange={(event) => setItem(index, { text: event.target.value })}
                onKeyDown={(event) => onItemKey(event, index)}
                onPaste={(event) => onPaste(event, index)}
              />
            </li>
          ))}
        </ul>
        <div className="canvas-checklist-foot">
          {progress !== null ? (
            <span className="canvas-task-count">
              {progress}/{list.items.length}
            </span>
          ) : null}
          <button type="button" className="canvas-checklist-raw" tabIndex={-1} title="Edit as Markdown" aria-label="Edit as Markdown" onMouseDown={(event) => event.preventDefault()} onClick={() => { done.current = true; onMarkdown(); }}>
            <Code2 size={13} />
          </button>
        </div>
      </div>
    </div>
  );
}

/** The textarea a card is written in. It grows the card when the text outgrows it. */
function CardEditor({ node, onTextChange, onEndEdit }: Pick<NodeViewProps, "node" | "onTextChange" | "onEndEdit">) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    const end = el.value.length;
    el.setSelectionRange(end, end);
  }, []);
  function grow(el: HTMLTextAreaElement): number | null {
    // The textarea fills the card, so its scroll height only passes its own height
    // once the text no longer fits. Only then grow, in world units, by the reading
    // padding (not the slimmer editing one) so the text still fits after editing.
    if (node.type === "shape" || el.scrollHeight <= el.clientHeight + 1) return null;
    const needed = Math.ceil(el.scrollHeight + 26);
    return needed > node.height ? needed : null;
  }
  return (
    <div className="canvas-card-body is-editing">
      <textarea
        ref={ref}
        className="canvas-card-input"
        value={node.text ?? ""}
        spellCheck
        placeholder={node.type === "note" ? "Write a note…" : "Write in Markdown…"}
        aria-label="Card text"
        onChange={(event) => onTextChange(node.id, event.target.value, grow(event.target))}
        onBlur={() => onEndEdit(node.id, false)}
        onKeyDown={(event) => {
          if (event.key === "Escape" || ((event.ctrlKey || event.metaKey) && event.key === "Enter")) {
            event.preventDefault();
            event.stopPropagation();
            onEndEdit(node.id, false);
            return;
          }
          if (event.key === "Tab") {
            // Indent and outdent lists instead of leaving the card.
            event.preventDefault();
            const el = event.currentTarget;
            const { selectionStart, selectionEnd, value } = el;
            const lineStart = value.lastIndexOf("\n", selectionStart - 1) + 1;
            if (event.shiftKey) {
              if (value.startsWith("  ", lineStart)) {
                const next = value.slice(0, lineStart) + value.slice(lineStart + 2);
                onTextChange(node.id, next, null);
                requestAnimationFrame(() => el.setSelectionRange(Math.max(lineStart, selectionStart - 2), Math.max(lineStart, selectionEnd - 2)));
              }
            } else {
              const next = value.slice(0, lineStart) + "  " + value.slice(lineStart);
              onTextChange(node.id, next, null);
              requestAnimationFrame(() => el.setSelectionRange(selectionStart + 2, selectionEnd + 2));
            }
            return;
          }
          if (event.key === "Enter" && !event.shiftKey) {
            // Continue a list on the next line.
            const el = event.currentTarget;
            const { selectionStart, value } = el;
            const lineStart = value.lastIndexOf("\n", selectionStart - 1) + 1;
            const line = value.slice(lineStart, selectionStart);
            const match = line.match(/^(\s*)([-*+]\s\[[ xX]\]\s|[-*+]\s|(\d+)\.\s)/);
            if (match) {
              event.preventDefault();
              if (line.trim() === match[2].trim()) {
                // An empty item ends the list.
                const next = value.slice(0, lineStart) + value.slice(selectionStart);
                onTextChange(node.id, next, null);
                requestAnimationFrame(() => el.setSelectionRange(lineStart, lineStart));
                return;
              }
              const bullet = match[3] ? `${Number(match[3]) + 1}. ` : match[2].replace(/\[[xX]\]/, "[ ]");
              const insert = `\n${match[1]}${bullet}`;
              const next = value.slice(0, selectionStart) + insert + value.slice(el.selectionEnd);
              onTextChange(node.id, next, grow(el));
              requestAnimationFrame(() => el.setSelectionRange(selectionStart + insert.length, selectionStart + insert.length));
            }
          }
        }}
        onPointerDown={(event) => event.stopPropagation()}
        onWheel={(event) => event.stopPropagation()}
      />
    </div>
  );
}

function GroupBody({ node, editing, onTextChange, onEndEdit }: Pick<NodeViewProps, "node" | "editing" | "onTextChange" | "onEndEdit">) {
  const [draft, setDraft] = useState(node.label ?? "");
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (editing) {
      setDraft(node.label ?? "");
      requestAnimationFrame(() => ref.current?.select());
    }
  }, [editing, node.label]);
  return (
    <>
      <div className="canvas-group-label" data-group-label>
        {editing ? (
          <input
            ref={ref}
            className="canvas-group-input"
            value={draft}
            aria-label="Group name"
            placeholder="Group name"
            size={Math.max(6, draft.length + 1)}
            onChange={(event) => {
              setDraft(event.target.value);
              onTextChange(node.id, event.target.value, null);
            }}
            onBlur={() => onEndEdit(node.id, false)}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                onEndEdit(node.id, false);
              }
            }}
            onPointerDown={(event) => event.stopPropagation()}
          />
        ) : (
          <span>{node.label?.trim() || "Untitled group"}</span>
        )}
      </div>
    </>
  );
}

function PageBody({ node, onPatch }: { node: CanvasNode; onPatch?: NodeViewProps["onPatch"] }) {
  const pageId = node.pageId ?? "";
  const workspaceId = useAppStore((state) => state.workspace?.id ?? "");
  const page = useAppStore((state) => state.pages.find((item) => item.id === pageId));
  const [docJson, setDocJson] = useState<string | null>(null);
  const gone = !page || !!page.deletedAt;
  const kind = page?.kind ?? "page";
  const reads = !gone && kind !== "folder" && kind !== "database";
  const updatedAt = page?.updatedAt ?? "";
  useEffect(() => {
    if (!reads || !workspaceId) return;
    let cancelled = false;
    pageBody(workspaceId, pageId, updatedAt)
      .then((json) => {
        if (!cancelled) setDocJson(json);
      })
      .catch(() => {
        if (!cancelled) setDocJson("");
      });
    return () => {
      cancelled = true;
    };
  }, [reads, workspaceId, pageId, updatedAt]);
  const isCanvas = kind === "canvas";
  const canvasPreview = useMemo(() => (isCanvas && docJson ? previewOf(docJson) : ""), [docJson, isCanvas]);
  const subtitle = gone ? "" : kind === "database" ? "Collection" : kind === "folder" ? "Folder" : isCanvas ? "Canvas" : "";
  return (
    <div className={`canvas-page-card kind-${kind}${gone ? " is-missing" : ""}`}>
      <div className="canvas-page-head">
        <span className="canvas-page-icon">
          {page ? <PageIcon value={page.icon} size={16} fallback={<KindIcon page={page} size={16} />} /> : <FileText size={16} />}
        </span>
        <span className="canvas-page-title">{gone ? "Missing page" : page.title.trim() || "Untitled"}</span>
        {subtitle ? <span className="canvas-page-kind">{subtitle}</span> : null}
        {!gone ? (
          <button
            type="button"
            className="canvas-icon-button canvas-page-open"
            title="Open page"
            aria-label="Open page"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => openPageOrExplain(pageId)}
          >
            <ExternalLink size={13} />
          </button>
        ) : null}
      </div>
      {gone ? (
        <div className="canvas-page-preview">
          <p className="canvas-muted">This page was deleted or moved to the trash.</p>
        </div>
      ) : kind === "database" ? (
        <div className="canvas-page-db canvas-scroll">
          <DatabaseCard
            databaseId={pageId}
            viewId={node.viewId}
            layout={node.layout}
            onPick={(patch) => onPatch?.(node.id, { ...("viewId" in patch ? { viewId: patch.viewId } : {}), ...("layout" in patch ? { layout: patch.layout } : {}) })}
          />
        </div>
      ) : kind === "folder" ? (
        <div className="canvas-page-db canvas-scroll">
          <FolderCard folderId={pageId} />
        </div>
      ) : (
        <div className={`canvas-page-preview canvas-scroll${isCanvas ? "" : " is-blocks"}`}>
          {docJson === null ? (
            <div className="canvas-skeleton" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
          ) : isCanvas ? (
            canvasPreview.trim() ? <Markdown source={canvasPreview} className="canvas-md" onLink={openMarkdownLink} /> : <p className="canvas-muted">Empty canvas</p>
          ) : (
            <PageBlocks docJson={docJson} pageId={pageId} />
          )}
        </div>
      )}
    </div>
  );
}

/** An icon sticker: an emoji or icon that scales with its card, with an optional caption. */
function IconBody({ node }: { node: CanvasNode }) {
  const caption = node.label?.trim();
  // The glyph fills the card's shorter side, minus the caption's line.
  const glyph = Math.max(14, Math.round(Math.min(node.width, node.height - (caption ? 22 : 0)) * 0.78));
  return (
    <div className="canvas-icon-body">
      <PageIcon value={node.icon} size={glyph} className="canvas-icon-glyph" fallback={<span className="canvas-muted">Icon</span>} />
      {caption ? <span className="canvas-icon-caption">{caption}</span> : null}
    </div>
  );
}

function ImageBody({ node }: { node: CanvasNode }) {
  const [failed, setFailed] = useState(false);
  if (!node.url || failed) {
    return (
      <div className="canvas-image is-broken">
        <ImageOff size={20} />
        <span>{node.name || "Image unavailable"}</span>
      </div>
    );
  }
  return (
    <div className="canvas-image">
      <img src={node.url} alt={node.name ?? ""} draggable={false} onError={() => setFailed(true)} />
      {node.name ? <span className="canvas-image-name">{node.name}</span> : null}
    </div>
  );
}

function LinkBody({ node }: { node: CanvasNode }) {
  const url = node.url ?? "";
  const host = hostOf(url);
  return (
    <div className="canvas-link-card">
      <div className="canvas-link-head">
        <span className="canvas-link-favicon">{url ? <Favicon location={url} size={16} /> : <Link2 size={16} />}</span>
        <span className="canvas-link-host">{host || "Link"}</span>
        <button
          type="button"
          className="canvas-icon-button"
          title="Open link"
          aria-label="Open link"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={() => url && openMarkdownLink(url)}
        >
          <ExternalLink size={13} />
        </button>
      </div>
      <div className="canvas-link-title">{node.title?.trim() || host || url}</div>
      {node.text?.trim() ? <div className="canvas-link-desc">{node.text.trim()}</div> : null}
      <div className="canvas-link-url">{url}</div>
    </div>
  );
}

export const PROVIDER_NAMES: Record<string, string> = { youtube: "YouTube", vimeo: "Vimeo", loom: "Loom", spotify: "Spotify", figma: "Figma" };

/**
 * A video, track or design file playing inside the card.
 *
 * Players with a poster (YouTube) show it until the pointer comes near, then
 * load the real player, without autoplay, under the poster and reveal it once
 * it is ready. The first click then lands on the provider's own play button,
 * so playback starts with sound on every engine. (WebKit refuses to start a
 * player that was only asked to autoplay after a click outside its frame.) A
 * click on the poster before the player is ready falls back to autoplay, which
 * Chromium and WKWebView honour.
 *
 * Unselected players sit under a shield so they drag like any other card; a
 * ready, unstarted player leaves a hole over its play button. Wheel input over
 * a player pans the canvas until the user clicks into the player; from then
 * on it goes to the player (its menus scroll) until the pointer leaves it.
 */
function EmbedBody({ node, selected }: { node: CanvasNode; selected: boolean }) {
  const url = node.url ?? "";
  const info = useMemo(() => embedOf(url), [url]);
  const hasPoster = !!info?.thumbnail;
  // poster: our poster only. armed: the player loads under it. playing: the
  // player is showing (started by the user, or one without a poster).
  const [stage, setStage] = useState<"poster" | "armed" | "playing">(() => (info && !info.thumbnail ? "playing" : "poster"));
  const [autoplay, setAutoplay] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);
  const frameRef = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    setStage(info && !info.thumbnail ? "playing" : "poster");
    setAutoplay(false);
    setLoaded(false);
    setPosterFailed(false);
  }, [info]);
  const arm = () => setStage((current) => (current === "poster" && hasPoster ? "armed" : current));
  useEffect(() => {
    if (selected) arm();
  });
  // null until we know where players are framed from (see lib/playerHost).
  const [host, setHost] = useState<string | null>(null);
  const framed = stage !== "poster";
  useEffect(() => {
    if (!framed || host !== null) return;
    let live = true;
    void playerHostBase().then((base) => live && setHost(base));
    return () => {
      live = false;
    };
  }, [host, framed]);
  // The provider draws its own play button a moment after the frame loads.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!loaded) {
      setReady(false);
      return;
    }
    const timer = window.setTimeout(() => setReady(true), 500);
    return () => window.clearTimeout(timer);
  }, [loaded]);
  // A click into the player moves focus into its frame: the user started it,
  // and wheel input over it now belongs to it.
  useEffect(() => {
    if (!framed) return;
    const frame = () => frameRef.current;
    const onBlur = () =>
      window.setTimeout(() => {
        const el = frame();
        if (!el || document.activeElement !== el) return;
        el.dataset.engaged = "true";
        setStage("playing");
      }, 0);
    const onMove = (event: PointerEvent) => {
      const el = frame();
      if (!el?.dataset.engaged || event.target === el) return;
      delete el.dataset.engaged;
      // Hand focus back so the next click into the player is seen again.
      if (document.activeElement === el) el.blur();
    };
    window.addEventListener("blur", onBlur);
    document.addEventListener("pointermove", onMove, true);
    return () => {
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("pointermove", onMove, true);
    };
  }, [framed]);
  if (!info) return <LinkBody node={node} />;
  const src = autoplay ? `${info.src}${info.src.includes("?") ? "&" : "?"}autoplay=1` : info.src;
  const title = node.title?.trim() && node.title !== info.label ? node.title.trim() : `${PROVIDER_NAMES[info.provider]} ${info.provider === "spotify" ? "player" : info.provider === "figma" ? "file" : "video"}`;
  const revealed = framed && host !== null && (ready || !hasPoster || autoplay);
  const stop = () => {
    setStage("poster");
    setAutoplay(false);
    setLoaded(false);
  };
  const playFromPoster = () => {
    if (revealed) return;
    // The player is not ready to take the click itself: ask it to autoplay.
    setAutoplay(true);
    setLoaded(false);
    setStage("playing");
  };
  return (
    <div className={`canvas-embed provider-${info.provider}${stage === "playing" ? " is-playing" : ""}`} onPointerEnter={arm}>
      <div className="canvas-embed-head">
        <span className="canvas-link-favicon">
          <Favicon location={url} size={16} />
        </span>
        <span className="canvas-embed-title" title={title}>
          {title}
        </span>
        {stage === "playing" && hasPoster ? (
          <button type="button" className="canvas-icon-button" title="Stop" aria-label="Stop playing" onPointerDown={(event) => event.stopPropagation()} onClick={stop}>
            <Square size={12} />
          </button>
        ) : null}
        <button
          type="button"
          className="canvas-icon-button canvas-embed-menu"
          title="More"
          aria-label="Card menu"
          aria-haspopup="menu"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            // The canvas's own card menu, opened under the button.
            const box = event.currentTarget.getBoundingClientRect();
            event.currentTarget.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: box.left, clientY: box.bottom + 4 }));
          }}
        >
          <Ellipsis size={14} />
        </button>
      </div>
      <div className="canvas-embed-player">
        {framed && host !== null ? (
          <iframe
            key={src}
            ref={frameRef}
            src={playerFrameUrl(src, title, host)}
            title={title}
            allow="autoplay; clipboard-write; encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
            onLoad={() => setLoaded(true)}
          />
        ) : null}
        {hasPoster && !revealed ? (
          <div className="canvas-embed-poster" aria-busy={framed || undefined}>
            {!posterFailed ? <img src={info.thumbnail} alt="" draggable={false} onError={() => setPosterFailed(true)} /> : null}
            <button
              type="button"
              className="canvas-embed-play"
              aria-label={`Play ${title}`}
              title="Play"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={playFromPoster}
            >
              <Play size={22} fill="currentColor" />
            </button>
          </div>
        ) : null}
        {/* Unselected players are dragged, not clicked; a ready one keeps its play button clickable. */}
        {revealed && !selected ? <div className={`canvas-embed-shield${stage === "armed" ? " has-hole" : ""}`} aria-hidden="true" /> : null}
      </div>
    </div>
  );
}

function DrawBody({ node }: { node: CanvasNode }) {
  return (
    <svg className="canvas-draw" width={node.width} height={node.height} viewBox={`0 0 ${node.width} ${node.height}`} aria-hidden="true">
      <path d={strokePath(node.points ?? [])} strokeWidth={node.stroke ?? 3} />
    </svg>
  );
}
