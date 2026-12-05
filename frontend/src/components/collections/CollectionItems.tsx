import { memo, useEffect, useMemo, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import katex from "katex";
import {
  ArrowUpRight,
  Check,
  Copy,
  CornerDownRight,
  File,
  FileText,
  Film,
  Globe,
  Mail,
  Music,
  Shapes,
  StickyNote,
  Type,
} from "lucide-react";
import type { PageMeta } from "../../lib/api";
import type { Entry } from "../../lib/collections";
import { countText, domainOf, locationOf, taskDueText } from "../../lib/collections";
import { relativeTime, formatDate } from "../../lib/format";
import { CODE_THEMES, createNoteralHighlighter } from "../../lib/codeHighlighter";
import { dueBucket } from "../../lib/taskDates";
import { KindIcon } from "../KindIcon";
import { PageIcon } from "../PageIcon";

// The pieces each collection view is built from: one renderer per kind of
// entry and per layout. Everything here is presentational; CollectionView
// passes the actions in.

export interface EntryActions {
  /** Open the entry: the page, or the page scrolled to the block. */
  open: (entry: Entry, event?: MouseEvent) => void;
  /** Open an entry's link or file address. */
  openUrl: (entry: Entry, event?: MouseEvent) => void;
  toggleTask: (entry: Entry) => void;
  openTag: (entry: Entry) => void;
  openImage: (entry: Entry) => void;
  copy: (text: string, what: string) => void;
}

export interface ItemContext {
  pages: ReadonlyMap<string, PageMeta>;
  actions: EntryActions;
  /** Search words, for highlighting. */
  query: string;
  busyKeys: ReadonlySet<string>;
}

/** Breadcrumb of the folders a page sits in ("Projects / Website"). */
export function pathOf(pages: ReadonlyMap<string, PageMeta>, pageId: string, includeSelf = false): string {
  const parts: string[] = [];
  const seen = new Set<string>();
  let page = pages.get(pageId);
  if (page && includeSelf) parts.push(page.title || "Untitled");
  while (page?.parentId && !seen.has(page.id)) {
    seen.add(page.id);
    const parent = pages.get(page.parentId);
    if (!parent) break;
    parts.unshift(parent.title || "Untitled");
    page = parent;
  }
  return parts.join(" / ");
}

/** The text with the search words marked. */
export function Highlight({ text, query }: { text: string; query: string }) {
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter((w) => w.length > 0);
  if (!words.length) return <>{text}</>;
  const lower = text.toLocaleLowerCase();
  const marks: [number, number][] = [];
  for (const word of words) {
    let from = 0;
    for (;;) {
      const at = lower.indexOf(word, from);
      if (at < 0) break;
      marks.push([at, at + word.length]);
      from = at + word.length;
    }
  }
  if (!marks.length) return <>{text}</>;
  marks.sort((a, b) => a[0] - b[0]);
  const out: ReactNode[] = [];
  let pos = 0;
  for (const [start, end] of marks) {
    if (end <= pos) continue;
    const s = Math.max(start, pos);
    if (s > pos) out.push(text.slice(pos, s));
    out.push(<mark key={s}>{text.slice(s, end)}</mark>);
    pos = end;
  }
  if (pos < text.length) out.push(text.slice(pos));
  return <>{out}</>;
}

function EntryIcon({ entry, size = 15 }: { entry: Entry; size?: number }) {
  if (entry.page && entry.type === "page") return <PageIcon value={entry.page.icon} size={size} fallback={<KindIcon page={entry.page} size={size} />} />;
  const item = entry.item;
  if (!item) return <FileText size={size} />;
  switch (item.kind) {
    case "video":
      return <Film size={size} />;
    case "audio":
      return <Music size={size} />;
    case "pdf":
      return <FileText size={size} />;
    case "link":
    case "bookmark":
      return item.url?.toLowerCase().startsWith("mailto:") ? <Mail size={size} /> : <Globe size={size} />;
    case "custom":
      return <Shapes size={size} />;
    case "note":
      return item.detail === "text" ? <Type size={size} /> : <StickyNote size={size} />;
    default:
      return <File size={size} />;
  }
}

/** Where an item is written: the page, as a quiet link. */
function SourcePage({ entry, ctx }: { entry: Entry; ctx: ItemContext }) {
  const page = ctx.pages.get(entry.pageId);
  return (
    <span className="col-source" title={pathOf(ctx.pages, entry.pageId, true)}>
      <CornerDownRight size={11} aria-hidden="true" />
      <span className="col-source-icon" aria-hidden="true">
        <PageIcon value={page?.icon} size={11} fallback={<KindIcon page={page} size={11} />} />
      </span>
      <span className="col-source-title">{page?.title || "Untitled"}</span>
    </span>
  );
}

function CopyButton({ text, what, ctx }: { text: string; what: string; ctx: ItemContext }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="col-icon-btn"
      title={`Copy ${what}`}
      onClick={(event) => {
        event.stopPropagation();
        ctx.actions.copy(text, what);
        setDone(true);
        window.setTimeout(() => setDone(false), 1400);
      }}
    >
      {done ? <Check size={13} /> : <Copy size={13} />}
    </button>
  );
}

function rowProps(entry: Entry, ctx: ItemContext, onActivate?: (event?: MouseEvent) => void) {
  const activate = onActivate ?? ((event?: MouseEvent) => ctx.actions.open(entry, event));
  return {
    role: "button" as const,
    tabIndex: 0,
    onClick: (event: MouseEvent) => activate(event),
    onAuxClick: (event: MouseEvent) => {
      if (event.button === 1) activate(event);
    },
    onKeyDown: (event: React.KeyboardEvent) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        activate();
      }
    },
  };
}

// ---------------------------------------------------------------- pages

export const PageRow = memo(function PageRow({ entry, ctx }: { entry: Entry; ctx: ItemContext }) {
  const path = pathOf(ctx.pages, entry.pageId);
  return (
    <div className="col-row" {...rowProps(entry, ctx)}>
      <span className="col-row-icon" aria-hidden="true">
        <EntryIcon entry={entry} />
      </span>
      <span className="col-row-main">
        <span className="col-row-title">
          <Highlight text={entry.title} query={ctx.query} />
        </span>
        {path ? <span className="col-row-path">{path}</span> : null}
      </span>
      {entry.count != null ? <span className="col-pill">{countText(entry)}</span> : null}
      {entry.facet !== "Page" && entry.facet !== "Folder" && entry.facet !== "Collection" && entry.facet !== "Daily note" ? <span className="col-tag-chip">{entry.facet}</span> : null}
      <time className="col-row-time" dateTime={entry.page?.updatedAt} title={`Edited ${formatDate(entry.page?.updatedAt)}`}>
        {relativeTime(entry.page?.updatedAt)}
      </time>
    </div>
  );
});

export const PageCard = memo(function PageCard({ entry, ctx }: { entry: Entry; ctx: ItemContext }) {
  const path = pathOf(ctx.pages, entry.pageId);
  return (
    <div className="col-card col-page-card" {...rowProps(entry, ctx)}>
      <span className="col-card-icon" aria-hidden="true">
        <EntryIcon entry={entry} size={20} />
      </span>
      <span className="col-card-title">
        <Highlight text={entry.title} query={ctx.query} />
      </span>
      <span className="col-card-path">{path || "Top level"}</span>
      <span className="col-card-foot">
        {entry.count != null ? <span>{countText(entry)}</span> : <span>{entry.facet}</span>}
        <time dateTime={entry.page?.updatedAt}>{relativeTime(entry.page?.updatedAt)}</time>
      </span>
    </div>
  );
});

// ---------------------------------------------------------------- tasks

function DueChip({ due, checked }: { due: string; checked: boolean }) {
  if (!due) return null;
  const bucket = checked ? "done" : dueBucket(due);
  return <span className={`col-due ${bucket}`}>{taskDueText(due)}</span>;
}

export const TaskRow = memo(function TaskRow({ entry, ctx, showPage = true }: { entry: Entry; ctx: ItemContext; showPage?: boolean }) {
  const task = entry.task!;
  const busy = ctx.busyKeys.has(entry.key);
  return (
    <div className={`col-row col-task${task.checked ? " done" : ""}`} {...rowProps(entry, ctx)}>
      <button
        type="button"
        role="checkbox"
        aria-checked={task.checked}
        className={`col-check${task.checked ? " checked" : ""}`}
        disabled={busy}
        title={task.checked ? "Mark as not done" : "Mark as done"}
        data-tip="off"
        aria-label={task.checked ? "Mark as not done" : "Mark as done"}
        onClick={(event) => {
          event.stopPropagation();
          ctx.actions.toggleTask(entry);
        }}
      >
        {task.checked ? <Check size={11} strokeWidth={3} /> : null}
      </button>
      <span className="col-row-main">
        <span className="col-row-title col-task-text">
          <Highlight text={task.text} query={ctx.query} />
        </span>
        {showPage ? <SourcePage entry={entry} ctx={ctx} /> : null}
      </span>
      <DueChip due={task.due} checked={task.checked} />
    </div>
  );
});

export const TaskCard = memo(function TaskCard({ entry, ctx }: { entry: Entry; ctx: ItemContext }) {
  const task = entry.task!;
  return (
    <div className={`col-board-card${task.checked ? " done" : ""}`} {...rowProps(entry, ctx)}>
      <span className="col-board-card-top">
        <button
          type="button"
          role="checkbox"
          aria-checked={task.checked}
          className={`col-check${task.checked ? " checked" : ""}`}
          disabled={ctx.busyKeys.has(entry.key)}
          aria-label={task.checked ? "Mark as not done" : "Mark as done"}
          data-tip="off"
          onClick={(event) => {
            event.stopPropagation();
            ctx.actions.toggleTask(entry);
          }}
        >
          {task.checked ? <Check size={11} strokeWidth={3} /> : null}
        </button>
        <span className="col-task-text">
          <Highlight text={task.text} query={ctx.query} />
        </span>
      </span>
      <span className="col-board-card-foot">
        <SourcePage entry={entry} ctx={ctx} />
        <DueChip due={task.due} checked={task.checked} />
      </span>
    </div>
  );
});

// ---------------------------------------------------------------- tags

export const TagRow = memo(function TagRow({ entry, ctx }: { entry: Entry; ctx: ItemContext }) {
  const pages = entry.tag?.pages ?? [];
  return (
    <div className="col-row" {...rowProps(entry, ctx, () => ctx.actions.openTag(entry))}>
      <span className="col-row-icon col-hash" aria-hidden="true">
        #
      </span>
      <span className="col-row-main">
        <span className="col-row-title">
          <Highlight text={entry.title} query={ctx.query} />
        </span>
        <span className="col-row-path">
          {pages
            .slice(0, 3)
            .map((p) => p.page.title || "Untitled")
            .join(", ")}
          {pages.length > 3 ? ` and ${pages.length - 3} more` : ""}
        </span>
      </span>
      <span className="col-pill">{pages.length === 1 ? "1 page" : `${pages.length} pages`}</span>
      <time className="col-row-time" dateTime={entry.date}>
        {relativeTime(entry.date)}
      </time>
    </div>
  );
});

export function TagCloud({ entries, ctx }: { entries: readonly Entry[]; ctx: ItemContext }) {
  const max = Math.max(1, ...entries.map((e) => e.tag?.pages?.length ?? 0));
  return (
    <div className="col-cloud">
      {entries.map((entry) => {
        const n = entry.tag?.pages?.length ?? 0;
        // Five steps by share of the most used tag (log scale so one big tag
        // doesn't flatten the rest).
        const step = Math.min(4, Math.round((Math.log(1 + n) / Math.log(1 + max)) * 4));
        return (
          <button key={entry.key} type="button" className={`col-cloud-tag s${step}`} onClick={() => ctx.actions.openTag(entry)} title={`${n === 1 ? "1 page" : `${n} pages`} · ${entry.count} uses`}>
            <span className="col-cloud-hash" aria-hidden="true">
              #
            </span>
            <Highlight text={entry.title} query={ctx.query} />
            <span className="col-cloud-count">{n}</span>
          </button>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------- images

export const ImageTile = memo(function ImageTile({ entry, ctx, square }: { entry: Entry; ctx: ItemContext; square?: boolean }) {
  const [failed, setFailed] = useState(false);
  const item = entry.item!;
  return (
    <figure className={`col-image${square ? " square" : ""}${failed ? " failed" : ""}`} {...rowProps(entry, ctx, () => ctx.actions.openImage(entry))}>
      {failed || !item.url ? (
        <span className="col-image-missing">
          <File size={18} aria-hidden="true" />
          <span>Image not found</span>
        </span>
      ) : (
        <img src={item.url} alt={item.text || item.title || ""} loading="lazy" decoding="async" draggable={false} onError={() => setFailed(true)} />
      )}
      <figcaption>
        <span className="col-image-name">{item.text || entry.title}</span>
        <span className="col-image-page">{ctx.pages.get(entry.pageId)?.title || "Untitled"}</span>
      </figcaption>
    </figure>
  );
});

// ---------------------------------------------------------------- files

const FILE_TONES: Record<string, string> = { pdf: "red", video: "violet", audio: "green", image: "blue" };

export const FileRow = memo(function FileRow({ entry, ctx }: { entry: Entry; ctx: ItemContext }) {
  const item = entry.item!;
  return (
    <div className="col-row" {...rowProps(entry, ctx)}>
      <span className={`col-file-icon tone-${FILE_TONES[item.kind] ?? "plain"}`} aria-hidden="true">
        <EntryIcon entry={entry} size={15} />
      </span>
      <span className="col-row-main">
        <span className="col-row-title">
          <Highlight text={entry.title} query={ctx.query} />
        </span>
        <SourcePage entry={entry} ctx={ctx} />
      </span>
      <span className="col-tag-chip">{entry.facet}</span>
      {item.url ? (
        <button
          type="button"
          className="col-icon-btn"
          title="Open file"
          onClick={(event) => {
            event.stopPropagation();
            ctx.actions.openUrl(entry, event);
          }}
        >
          <ArrowUpRight size={13} />
        </button>
      ) : null}
    </div>
  );
});

export const FileTile = memo(function FileTile({ entry, ctx }: { entry: Entry; ctx: ItemContext }) {
  const item = entry.item!;
  return (
    <div className="col-card col-file-card" {...rowProps(entry, ctx)}>
      <span className={`col-file-art tone-${FILE_TONES[item.kind] ?? "plain"}`} aria-hidden="true">
        <EntryIcon entry={entry} size={26} />
        <span className="col-file-ext">{entry.facet}</span>
      </span>
      <span className="col-card-title">
        <Highlight text={entry.title} query={ctx.query} />
      </span>
      <SourcePage entry={entry} ctx={ctx} />
    </div>
  );
});

// ---------------------------------------------------------------- links

function urlRest(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "mailto:") return parsed.pathname;
    const rest = `${parsed.pathname === "/" ? "" : parsed.pathname}${parsed.search}`;
    return rest.length > 80 ? `${rest.slice(0, 78)}…` : rest;
  } catch {
    return "";
  }
}

export const LinkRow = memo(function LinkRow({ entry, ctx }: { entry: Entry; ctx: ItemContext }) {
  const url = entry.item?.url ?? "";
  const domain = domainOf(url);
  return (
    <div className="col-row col-link" {...rowProps(entry, ctx, (event) => ctx.actions.openUrl(entry, event))} title={url}>
      <span className="col-row-icon col-link-icon" aria-hidden="true">
        <EntryIcon entry={entry} />
      </span>
      <span className="col-row-main">
        <span className="col-row-title">
          <Highlight text={entry.title} query={ctx.query} />
          {entry.item?.kind === "bookmark" ? <span className="col-mini-chip">Bookmark</span> : null}
          {entry.item?.kind === "link" && entry.item.detail ? <span className="col-mini-chip">{entry.item.detail}</span> : null}
        </span>
        <span className="col-link-url">
          <span className="col-link-domain">{domain}</span>
          <span className="col-link-rest">{urlRest(url)}</span>
        </span>
      </span>
      <SourcePage entry={entry} ctx={ctx} />
      <span className="col-row-actions">
        <CopyButton text={url} what="link" ctx={ctx} />
        <button
          type="button"
          className="col-icon-btn"
          title="Show where it is written"
          onClick={(event) => {
            event.stopPropagation();
            ctx.actions.open(entry, event);
          }}
        >
          <CornerDownRight size={13} />
        </button>
      </span>
    </div>
  );
});

export const LinkCard = memo(function LinkCard({ entry, ctx }: { entry: Entry; ctx: ItemContext }) {
  const url = entry.item?.url ?? "";
  return (
    <div className="col-card col-link-card" {...rowProps(entry, ctx, (event) => ctx.actions.openUrl(entry, event))} title={url}>
      <span className="col-link-card-site">
        <EntryIcon entry={entry} size={13} />
        {domainOf(url)}
      </span>
      <span className="col-card-title">
        <Highlight text={entry.title} query={ctx.query} />
      </span>
      {entry.item?.text && entry.item.text !== entry.title ? <span className="col-card-text">{entry.item.text}</span> : null}
      <span className="col-card-foot">
        <SourcePage entry={entry} ctx={ctx} />
      </span>
    </div>
  );
});

// ---------------------------------------------------------------- code

type Token = { content: string; style?: Record<string, string> };

/**
 * Code with the editor's syntax colours. Shiki loads lazily with the first
 * card; until then (or for an unknown language) the code shows plain.
 */
function HighlightedCode({ code, language }: { code: string; language: string }) {
  const [lines, setLines] = useState<Token[][] | null>(null);
  useEffect(() => {
    let live = true;
    setLines(null);
    const lang = language.trim().toLowerCase();
    if (!lang || lang === "text" || lang === "plain" || lang === "plaintext") return;
    void createNoteralHighlighter()
      .then((highlighter) => {
        if (!live || !highlighter.getLoadedLanguages().includes(lang)) return;
        const result = highlighter.codeToTokens(code, { lang, themes: CODE_THEMES, defaultColor: false });
        setLines(result.tokens.map((line) => line.map((token) => ({ content: token.content, style: token.htmlStyle as Record<string, string> | undefined }))));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [code, language]);
  if (!lines) return <code>{code}</code>;
  return (
    <code className="col-code-hl">
      {lines.map((line, index) => (
        <span key={index} className="col-code-ln">
          {line.map((token, at) => (
            <span key={at} style={token.style}>
              {token.content}
            </span>
          ))}
          {index < lines.length - 1 ? "\n" : null}
        </span>
      ))}
    </code>
  );
}

export const CodeCard = memo(function CodeCard({ entry, ctx }: { entry: Entry; ctx: ItemContext }) {
  const text = entry.item?.text ?? "";
  const lines = text.split("\n");
  const shown = lines.slice(0, 14).join("\n");
  return (
    <div className="col-card col-code-card" {...rowProps(entry, ctx)}>
      <span className="col-code-head">
        <span className="col-tag-chip">{entry.facet}</span>
        <span className="col-code-lines">{lines.length === 1 ? "1 line" : `${lines.length} lines`}</span>
        <CopyButton text={text} what="code" ctx={ctx} />
      </span>
      <pre className="col-code">
        <HighlightedCode code={shown} language={entry.item?.detail ?? ""} />
        {lines.length > 14 ? <span className="col-code-fade" aria-hidden="true" /> : null}
      </pre>
      <span className="col-card-foot">
        <SourcePage entry={entry} ctx={ctx} />
      </span>
    </div>
  );
});

export const CodeRow = memo(function CodeRow({ entry, ctx }: { entry: Entry; ctx: ItemContext }) {
  return (
    <div className="col-row" {...rowProps(entry, ctx)}>
      <span className="col-row-main">
        <code className="col-row-title col-code-line">
          <Highlight text={entry.title} query={ctx.query} />
        </code>
        <SourcePage entry={entry} ctx={ctx} />
      </span>
      <span className="col-tag-chip">{entry.facet}</span>
      <CopyButton text={entry.item?.text ?? ""} what="code" ctx={ctx} />
    </div>
  );
});

// ---------------------------------------------------------------- math

function MathRender({ latex, display }: { latex: string; display: boolean }) {
  const html = useMemo(() => {
    try {
      return katex.renderToString(latex, { displayMode: display, throwOnError: false, strict: "ignore", trust: false, output: "html" });
    } catch {
      return "";
    }
  }, [latex, display]);
  if (!html) return <code>{latex}</code>;
  return <span className="col-math-render" dangerouslySetInnerHTML={{ __html: html }} />;
}

export const MathCard = memo(function MathCard({ entry, ctx }: { entry: Entry; ctx: ItemContext }) {
  const latex = entry.item?.text ?? "";
  return (
    <div className="col-card col-math-card" {...rowProps(entry, ctx)}>
      <span className="col-math-stage">
        <MathRender latex={latex} display />
      </span>
      <span className="col-card-foot">
        <SourcePage entry={entry} ctx={ctx} />
        <CopyButton text={latex} what="LaTeX" ctx={ctx} />
      </span>
    </div>
  );
});

export const MathRow = memo(function MathRow({ entry, ctx }: { entry: Entry; ctx: ItemContext }) {
  const latex = entry.item?.text ?? "";
  return (
    <div className="col-row" {...rowProps(entry, ctx)}>
      <span className="col-row-main">
        <span className="col-row-title col-math-inline">
          <MathRender latex={latex} display={false} />
        </span>
        <SourcePage entry={entry} ctx={ctx} />
      </span>
      <CopyButton text={latex} what="LaTeX" ctx={ctx} />
    </div>
  );
});

// ---------------------------------------------------------------- custom blocks

export const BlockRow = memo(function BlockRow({ entry, ctx }: { entry: Entry; ctx: ItemContext }) {
  const text = entry.item?.text ?? "";
  return (
    <div className="col-row" {...rowProps(entry, ctx)}>
      <span className="col-row-icon" aria-hidden="true">
        <Shapes size={15} />
      </span>
      <span className="col-row-main">
        <span className="col-row-title">
          <Highlight text={entry.title} query={ctx.query} />
        </span>
        {text ? <span className="col-row-path col-mono">{text.slice(0, 140)}</span> : <SourcePage entry={entry} ctx={ctx} />}
      </span>
      {text ? <SourcePage entry={entry} ctx={ctx} /> : null}
      <span className="col-tag-chip">{entry.facet}</span>
    </div>
  );
});

export const BlockCard = memo(function BlockCard({ entry, ctx }: { entry: Entry; ctx: ItemContext }) {
  const text = entry.item?.text ?? "";
  return (
    <div className="col-card" {...rowProps(entry, ctx)}>
      <span className="col-code-head">
        <span className="col-tag-chip">{entry.facet}</span>
      </span>
      <span className="col-card-title">
        <Highlight text={entry.title} query={ctx.query} />
      </span>
      {text ? <span className="col-card-text col-mono">{text.slice(0, 240)}</span> : null}
      <span className="col-card-foot">
        <SourcePage entry={entry} ctx={ctx} />
      </span>
    </div>
  );
});

// ---------------------------------------------------------------- canvas notes

const NOTE_TONES = new Set(["default", "gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"]);

/**
 * A note's colors, the way the canvas paints it: a sticky note is yellow
 * unless recolored, a text card is plain unless it has a color.
 */
function noteTone(entry: Entry): { className: string; style?: CSSProperties } {
  const color = entry.item?.color ?? "";
  const sticky = entry.item?.detail !== "text";
  if (/^#[0-9a-f]{3,8}$/i.test(color)) return { className: " is-tinted", style: { "--tone-bg": `color-mix(in srgb, ${color} 26%, var(--bg-raised))`, "--tone-fg": color } as CSSProperties };
  if (NOTE_TONES.has(color)) return { className: ` is-tinted tone-${color}` };
  return { className: sticky ? " is-tinted tone-yellow" : "" };
}

/** The note's text after its first line (the first line is the title). */
function noteBody(entry: Entry): string {
  const lines = (entry.item?.text ?? "").split("\n");
  return (lines[0]?.trim() === entry.title ? lines.slice(1) : lines).join("\n").trim();
}

export const NoteRow = memo(function NoteRow({ entry, ctx }: { entry: Entry; ctx: ItemContext }) {
  const tone = noteTone(entry);
  const body = noteBody(entry);
  return (
    <div className="col-row" {...rowProps(entry, ctx)}>
      <span className={`col-row-icon col-note-swatch${tone.className}`} style={tone.style} aria-hidden="true">
        <EntryIcon entry={entry} size={13} />
      </span>
      <span className="col-row-main">
        <span className="col-row-title">
          <Highlight text={entry.title} query={ctx.query} />
        </span>
        {body ? (
          <span className="col-row-path">
            <Highlight text={body.replace(/\n+/g, " · ").slice(0, 160)} query={ctx.query} />
          </span>
        ) : null}
      </span>
      <SourcePage entry={entry} ctx={ctx} />
      <span className="col-row-actions">
        <CopyButton text={entry.item?.text ?? ""} what="note text" ctx={ctx} />
      </span>
    </div>
  );
});

export const NoteCard = memo(function NoteCard({ entry, ctx }: { entry: Entry; ctx: ItemContext }) {
  const tone = noteTone(entry);
  const body = noteBody(entry);
  return (
    <div className={`col-card col-note-card${tone.className}`} style={tone.style} {...rowProps(entry, ctx)}>
      <span className="col-card-title">
        <Highlight text={entry.title} query={ctx.query} />
      </span>
      {body ? (
        <span className="col-card-text col-note-text">
          <Highlight text={body.slice(0, 400)} query={ctx.query} />
        </span>
      ) : null}
      <span className="col-card-foot">
        <SourcePage entry={entry} ctx={ctx} />
        <span className="col-note-kind">{entry.facet}</span>
      </span>
    </div>
  );
});

// ---------------------------------------------------------------- table

export interface TableColumn {
  key: string;
  label: string;
  sort?: "title" | "recent" | "oldest" | "page" | "count" | "due";
  className?: string;
  render: (entry: Entry) => ReactNode;
}

export function tableColumns(kind: "pages" | "tasks" | "tags" | "items", pages: ReadonlyMap<string, PageMeta>, ctx: ItemContext, facetLabel: string): TableColumn[] {
  const where = (entry: Entry) => locationOf(pages, entry.pageId).label;
  if (kind === "pages") {
    return [
      { key: "name", label: "Name", sort: "title", className: "wide", render: (e) => <span className="col-cell-name"><span className="col-row-icon" aria-hidden="true"><EntryIcon entry={e} size={14} /></span><Highlight text={e.title} query={ctx.query} /></span> },
      { key: "where", label: "Folder", render: (e) => pathOf(pages, e.pageId) || <span className="col-faint">Top level</span> },
      { key: "kind", label: "Kind", render: (e) => e.facet },
      { key: "count", label: "Pages", sort: "count", className: "num", render: (e) => (e.count == null ? "" : e.count) },
      { key: "edited", label: "Edited", sort: "recent", render: (e) => <time dateTime={e.date} title={formatDate(e.date)}>{relativeTime(e.date)}</time> },
      { key: "created", label: "Created", sort: "oldest", render: (e) => <time dateTime={e.created}>{e.created ? formatDate(e.created).split(",").slice(0, 2).join(",") : ""}</time> },
    ];
  }
  if (kind === "tasks") {
    return [
      {
        key: "done",
        label: "",
        className: "check",
        render: (e) => (
          <button type="button" role="checkbox" aria-checked={e.task?.checked} aria-label={e.task?.checked ? "Mark as not done" : "Mark as done"} data-tip="off" className={`col-check${e.task?.checked ? " checked" : ""}`} onClick={(event) => { event.stopPropagation(); ctx.actions.toggleTask(e); }}>
            {e.task?.checked ? <Check size={11} strokeWidth={3} /> : null}
          </button>
        ),
      },
      { key: "task", label: "Task", sort: "title", className: "wide", render: (e) => <span className={e.task?.checked ? "col-struck" : ""}><Highlight text={e.title} query={ctx.query} /></span> },
      { key: "due", label: "Due", sort: "due", render: (e) => <DueChip due={e.task?.due ?? ""} checked={!!e.task?.checked} /> },
      { key: "status", label: "Status", render: (e) => e.facet },
      { key: "page", label: "Page", sort: "page", render: (e) => pages.get(e.pageId)?.title || "Untitled" },
      { key: "where", label: "Folder", render: where },
    ];
  }
  if (kind === "tags") {
    return [
      { key: "tag", label: "Tag", sort: "title", className: "wide", render: (e) => <span className="col-cell-name"><span className="col-hash" aria-hidden="true">#</span><Highlight text={e.title} query={ctx.query} /></span> },
      { key: "pages", label: "Pages", className: "num", render: (e) => e.tag?.pages?.length ?? 0 },
      { key: "uses", label: "Uses", sort: "count", className: "num", render: (e) => e.count ?? 0 },
      { key: "used", label: "Last used", sort: "recent", render: (e) => relativeTime(e.date) },
    ];
  }
  return [
    { key: "name", label: "Name", sort: "title", className: "wide", render: (e) => <span className="col-cell-name"><span className="col-row-icon" aria-hidden="true"><EntryIcon entry={e} size={14} /></span><Highlight text={e.title} query={ctx.query} /></span> },
    { key: "facet", label: facetLabel, render: (e) => e.facet },
    { key: "page", label: "Page", sort: "page", render: (e) => pages.get(e.pageId)?.title || "Untitled" },
    { key: "where", label: "Folder", render: where },
    { key: "edited", label: "Page edited", sort: "recent", render: (e) => relativeTime(e.date) },
  ];
}
