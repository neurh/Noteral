/**
 * One open file in the file viewer: a toolbar (view switch, search, wrap, copy, download),
 * the previewer for its kind, and a footer with type and size.
 *
 * Previewers: text and code with line numbers and the editor's syntax colours, Markdown
 * rendered, images and SVG, CSV/TSV tables, a JSON tree, archive listings (open a member
 * without extracting), PDF, audio and video, HTML in a sandboxed frame, hex for the rest.
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronRight,
  Copy,
  Download,
  File as FileIcon,
  FileArchive,
  Folder,
  LoaderCircle,
  Search,
  TriangleAlert,
  WrapText,
  X,
} from "lucide-react";
import { Clipboard } from "@wailsio/runtime";
import { CODE_THEMES, createNoteralHighlighter } from "../lib/codeHighlighter";
import { openMarkdownLink } from "../lib/links";
import { Markdown } from "../lib/markdownView";
import { useAppStore } from "../store";
import { buildTree, delimiterFor, findMatches, formatBytes, hexLines, kindLabel, kindOf, languageOf, lockedHtml, parseDelimited } from "./fileKinds";
import type { FileKind, TreeNode } from "./fileKinds";
import { downloadDoc, listArchiveDoc, loadDoc, memberDoc } from "./viewer";
import type { LoadedDoc, ViewerDoc } from "./viewer";
import type { ArchiveEntry } from "./sandbox";

/** Text beyond this many lines shows plain; beyond MAX_LINES it isn't drawn at all. */
const HIGHLIGHT_LINES = 6000;
const HIGHLIGHT_CHARS = 600_000;
const MAX_LINES = 40_000;
const TABLE_ROWS = 2000;

type View = "preview" | "source";

/** Kinds whose source can be shown next to a rendered preview. */
const HAS_SOURCE = new Set<FileKind>(["markdown", "svg", "html", "json", "csv"]);
const TEXTUAL = new Set<FileKind>(["markdown", "code", "text", "svg", "html", "json", "csv"]);

interface Loaded extends LoadedDoc {
  kind: FileKind;
  text: string | null;
}

function useDoc(chatId: string, doc: ViewerDoc, version: number) {
  const [state, setState] = useState<{ loaded?: Loaded; error?: string; loading: boolean }>({ loading: true });
  useEffect(() => {
    let live = true;
    setState((prev) => ({ loaded: prev.loaded, loading: true }));
    loadDoc(chatId, doc)
      .then((result) => {
        if (!live) return;
        const kind = kindOf(doc.name, result.mime || doc.mime, result.bytes);
        const text = TEXTUAL.has(kind) ? new TextDecoder().decode(result.bytes) : null;
        setState({ loaded: { ...result, kind, text }, loading: false });
      })
      .catch((error: unknown) => live && setState({ error: error instanceof Error ? error.message : String(error), loading: false }));
    return () => {
      live = false;
    };
  }, [chatId, doc, version]);
  return state;
}

export interface FilePreviewProps {
  chatId: string;
  doc: ViewerDoc;
  /** Bumped when the sandbox changes, to reload. */
  version: number;
  onOpen: (doc: ViewerDoc) => void;
}

export const FilePreview = memo(function FilePreview({ chatId, doc, version, onOpen }: FilePreviewProps) {
  const notify = useAppStore((state) => state.notify);
  const { loaded, error, loading } = useDoc(chatId, doc, version);
  const [view, setView] = useState<View>("preview");
  const [wrap, setWrap] = useState(false);
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [current, setCurrent] = useState(0);
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [info, setInfo] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLDivElement>(null);

  const kind: FileKind = loaded?.kind ?? kindOf(doc.name, doc.mime);
  const text = loaded?.text ?? null;
  // Search reads the source; for rendered kinds it switches to it.
  const showingSource = view === "source" || (searching && query !== "" && HAS_SOURCE.has(kind) && kind !== "csv");
  const textual = text !== null && (kind === "code" || kind === "text" || showingSource);
  const matches = useMemo(() => (textual && text ? findMatches(text, query) : []), [textual, text, query]);

  useEffect(() => {
    setCurrent(0);
  }, [query, doc.key]);

  useEffect(() => {
    if (!matches.length) return;
    body.current?.querySelector(`[data-match="${current}"]`)?.scrollIntoView({ block: "center" });
  }, [current, matches]);

  const lines = useMemo(() => (text === null ? null : text.split("\n").length - (text.endsWith("\n") && text.length > 0 ? 1 : 0)), [text]);

  const openSearch = useCallback(() => {
    setSearching(true);
    window.setTimeout(() => searchInput.current?.select(), 0);
  }, []);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f" && text !== null) {
      event.preventDefault();
      event.stopPropagation();
      openSearch();
    }
  };

  const step = (delta: number) => matches.length && setCurrent((value) => (value + delta + matches.length) % matches.length);

  const copy = async () => {
    if (text === null) return;
    try {
      await Clipboard.SetText(text);
    } catch {
      await navigator.clipboard?.writeText(text).catch(() => undefined);
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1300);
  };

  const download = async () => {
    setSaving(true);
    try {
      const path = await downloadDoc(chatId, doc);
      if (path) notify(`Saved ${doc.name}`, "success");
    } catch (err) {
      notify(`Couldn't save ${doc.name}: ${err instanceof Error ? err.message : String(err)}`, "error");
    } finally {
      setSaving(false);
    }
  };

  let content: ReactNode;
  if (error) content = <PreviewNote icon={<TriangleAlert size={16} />} title={`Couldn't open ${doc.name}`} detail={error} />;
  else if (!loaded) content = <PreviewNote icon={<LoaderCircle size={16} className="spin" />} title="Opening…" />;
  else if (textual) content = <CodeView text={text!} lang={showingSource ? sourceLang(kind, doc.name) : languageOf(doc.name)} wrap={wrap} matches={matches} current={current} />;
  else content = <RenderedView chatId={chatId} doc={doc} loaded={loaded} query={query} onOpen={onOpen} onInfo={setInfo} />;

  const sourceSwitch = HAS_SOURCE.has(kind) && loaded && text !== null;
  return (
    <div className="fv-doc" onKeyDown={onKeyDown}>
      <div className="fv-toolbar">
        <span className="fv-crumb" title={doc.where}>
          {doc.where.split("/").map((part, index, all) => (
            <span key={index} className={index === all.length - 1 ? "is-last" : undefined}>
              {part}
              {index < all.length - 1 ? <ChevronRight size={11} aria-hidden="true" /> : null}
            </span>
          ))}
        </span>
        {sourceSwitch ? (
          <div className="fv-seg" role="group" aria-label="View">
            <button type="button" aria-pressed={!showingSource} onClick={() => (setView("preview"), setSearching(false))}>
              {kind === "csv" ? "Table" : kind === "json" ? "Tree" : "Preview"}
            </button>
            <button type="button" aria-pressed={showingSource} onClick={() => setView("source")}>
              Source
            </button>
          </div>
        ) : null}
        <div className="fv-tools">
          {text !== null || kind === "archive" ? (
            <button type="button" className="fv-tool" aria-pressed={searching} onClick={() => (searching ? (setSearching(false), setQuery("")) : openSearch())} title={kind === "archive" ? "Filter (Ctrl+F)" : "Search (Ctrl+F)"} aria-label="Search">
              <Search size={14} />
            </button>
          ) : null}
          {textual ? (
            <button type="button" className="fv-tool" aria-pressed={wrap} onClick={() => setWrap((value) => !value)} title="Wrap lines" aria-label="Wrap lines">
              <WrapText size={14} />
            </button>
          ) : null}
          {text !== null ? (
            <button type="button" className="fv-tool" onClick={() => void copy()} title="Copy contents" aria-label="Copy contents">
              {copied ? <Check size={14} /> : <Copy size={14} />}
            </button>
          ) : null}
          <button type="button" className="fv-tool" onClick={() => void download()} disabled={saving} title="Download" aria-label={`Download ${doc.name}`}>
            {saving ? <LoaderCircle size={14} className="spin" /> : <Download size={14} />}
          </button>
        </div>
      </div>
      {searching ? (
        <div className="fv-search">
          <Search size={13} aria-hidden="true" />
          <input
            ref={searchInput}
            value={query}
            placeholder={kind === "archive" ? "Filter by name" : kind === "csv" && !showingSource ? "Filter rows" : "Find in file"}
            aria-label="Find in file"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") step(event.shiftKey ? -1 : 1);
              if (event.key === "Escape") {
                event.stopPropagation();
                setSearching(false);
                setQuery("");
              }
            }}
          />
          {textual && query ? <span className="fv-search-count">{matches.length ? `${current + 1} of ${matches.length >= 5000 ? "5000+" : matches.length}` : "No results"}</span> : null}
          {textual ? (
            <>
              <button type="button" className="fv-tool" onClick={() => step(-1)} disabled={!matches.length} aria-label="Previous match">
                <ArrowUp size={13} />
              </button>
              <button type="button" className="fv-tool" onClick={() => step(1)} disabled={!matches.length} aria-label="Next match">
                <ArrowDown size={13} />
              </button>
            </>
          ) : null}
          <button type="button" className="fv-tool" onClick={() => (setSearching(false), setQuery(""))} aria-label="Close search">
            <X size={13} />
          </button>
        </div>
      ) : null}
      <div ref={body} className={`fv-body kind-${showingSource ? "source" : kind}${loading && loaded ? " is-reloading" : ""}`}>
        {content}
      </div>
      <footer className="fv-foot">
        <span>{kindLabel(kind, doc.name)}</span>
        {loaded ? <span>{formatBytes(loaded.size)}</span> : doc.size >= 0 ? <span>{formatBytes(doc.size)}</span> : null}
        {lines !== null && TEXTUAL.has(kind) ? <span>{lines.toLocaleString()} {lines === 1 ? "line" : "lines"}</span> : null}
        {info ? <span>{info}</span> : null}
        {loaded?.truncated ? <span className="fv-foot-warn">Showing the first {formatBytes(loaded.bytes.length)}</span> : null}
        {text !== null ? <span className="fv-foot-end">UTF-8</span> : null}
      </footer>
    </div>
  );
});

function sourceLang(kind: FileKind, name: string): string {
  if (kind === "svg") return "xml";
  if (kind === "csv") return "";
  return languageOf(name) || (kind === "markdown" ? "markdown" : kind === "html" ? "html" : kind === "json" ? "json" : "");
}

function PreviewNote({ icon, title, detail, children }: { icon: ReactNode; title: string; detail?: string; children?: ReactNode }) {
  return (
    <div className="fv-note">
      <span className="fv-note-icon">{icon}</span>
      <strong>{title}</strong>
      {detail ? <p>{detail}</p> : null}
      {children}
    </div>
  );
}

// ── text and code ────────────────────────────────────────────────────────────

interface Token {
  content: string;
  style?: Record<string, string>;
}

function useTokens(text: string, lang: string): Token[][] | null {
  const [tokens, setTokens] = useState<Token[][] | null>(null);
  useEffect(() => {
    let live = true;
    setTokens(null);
    if (!lang || text.length > HIGHLIGHT_CHARS) return;
    const lineCount = text.split("\n", HIGHLIGHT_LINES + 1).length;
    if (lineCount > HIGHLIGHT_LINES) return;
    void createNoteralHighlighter()
      .then((highlighter) => {
        if (!live || !highlighter.getLoadedLanguages().includes(lang)) return;
        const result = highlighter.codeToTokens(text, { lang, themes: CODE_THEMES, defaultColor: false });
        if (live) setTokens(result.tokens.map((line) => line.map((token) => ({ content: token.content, style: token.htmlStyle as Record<string, string> | undefined }))));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [text, lang]);
  return tokens;
}

/** Splits a line's tokens at match ranges so matches can be marked without losing colours. */
function markLine(tokens: Token[], ranges: [number, number, number][], current: number): ReactNode[] {
  const out: ReactNode[] = [];
  let offset = 0;
  let r = 0;
  tokens.forEach((token, t) => {
    const start = offset;
    const end = offset + token.content.length;
    let at = start;
    while (r < ranges.length && ranges[r][0] < end) {
      const [mStart, mEnd, index] = ranges[r];
      if (mStart > at) out.push(<span key={`${t}:${at}`} style={token.style}>{token.content.slice(at - start, mStart - start)}</span>);
      const from = Math.max(mStart, at);
      const to = Math.min(mEnd, end);
      out.push(
        <mark key={`${t}:m${from}`} className={index === current ? "is-current" : undefined} data-match={from === mStart ? index : undefined} style={token.style}>
          {token.content.slice(from - start, to - start)}
        </mark>,
      );
      at = to;
      if (mEnd <= end) r++;
      else break;
    }
    if (at < end) out.push(<span key={`${t}:${at}`} style={token.style}>{token.content.slice(at - start)}</span>);
    offset = end;
  });
  return out;
}

const CodeView = memo(function CodeView({ text, lang, wrap, matches, current }: { text: string; lang: string; wrap: boolean; matches: [number, number][]; current: number }) {
  const tokens = useTokens(text, lang);
  const lines = useMemo(() => {
    const all = text.split("\n");
    if (all.length > 1 && all[all.length - 1] === "") all.pop();
    return all;
  }, [text]);
  const shown = lines.length > MAX_LINES ? lines.slice(0, MAX_LINES) : lines;
  // Matches per line, as [start, end, matchIndex] relative to the line.
  const byLine = useMemo(() => {
    const map = new Map<number, [number, number, number][]>();
    if (!matches.length) return map;
    let line = 0;
    let lineStart = 0;
    let lineEnd = lines[0]?.length ?? 0;
    matches.forEach(([start, end], index) => {
      while (start > lineEnd && line < lines.length - 1) {
        line++;
        lineStart = lineEnd + 1;
        lineEnd = lineStart + lines[line].length;
      }
      const list = map.get(line) ?? [];
      list.push([start - lineStart, Math.min(end, lineEnd) - lineStart, index]);
      map.set(line, list);
    });
    return map;
  }, [matches, lines]);
  const gutter = String(shown.length).length;
  return (
    <div className={`fv-code${wrap ? " is-wrapped" : ""}${tokens ? " is-highlighted" : ""}`} style={{ "--fv-gutter": `${gutter + 1}ch` } as React.CSSProperties}>
      {shown.map((line, index) => {
        const lineTokens = tokens?.[index] ?? [{ content: line }];
        const ranges = byLine.get(index);
        return (
          <div key={index} className="fv-line">
            <span className="fv-ln" aria-hidden="true">
              {index + 1}
            </span>
            <span className="fv-src">
              {ranges ? markLine(lineTokens, ranges, current) : lineTokens.map((token, t) => <span key={t} style={token.style}>{token.content}</span>)}
              {line === "" ? "​" : null}
            </span>
          </div>
        );
      })}
      {lines.length > shown.length ? <div className="fv-more">{(lines.length - shown.length).toLocaleString()} more lines. Download the file to see them all.</div> : null}
    </div>
  );
});

// ── rendered kinds ───────────────────────────────────────────────────────────

function useObjectUrl(bytes: Uint8Array | null, mime: string): string {
  const url = useMemo(() => (bytes ? URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime })) : ""), [bytes, mime]);
  useEffect(() => () => (url ? URL.revokeObjectURL(url) : undefined), [url]);
  return url;
}

const MIME_BY_KIND: Partial<Record<FileKind, string>> = { pdf: "application/pdf", svg: "image/svg+xml", html: "text/html" };

function mimeFor(loaded: Loaded, doc: ViewerDoc): string {
  const sniffed = loaded.mime && loaded.mime !== "application/octet-stream" && loaded.mime !== "text/plain" ? loaded.mime : "";
  return MIME_BY_KIND[loaded.kind] ?? (sniffed || doc.mime || "application/octet-stream");
}

function RenderedView({ chatId, doc, loaded, query, onOpen, onInfo }: { chatId: string; doc: ViewerDoc; loaded: Loaded; query: string; onOpen: (doc: ViewerDoc) => void; onInfo: (info: string) => void }) {
  const mime = mimeFor(loaded, doc);
  const media = loaded.kind === "image" || loaded.kind === "svg" || loaded.kind === "pdf" || loaded.kind === "audio" || loaded.kind === "video";
  const url = useObjectUrl(media && !loaded.truncated ? loaded.bytes : null, mime);
  if (media && loaded.truncated) {
    return <PreviewNote icon={<FileIcon size={16} />} title="Too big to preview" detail={`${doc.name} is ${formatBytes(loaded.size)}. Download it to open it.`} />;
  }
  switch (loaded.kind) {
    case "markdown":
      return (
        <div className="fv-markdown">
          <Markdown source={loaded.text ?? ""} className="assistant-md" onLink={openMarkdownLink} />
        </div>
      );
    case "image":
    case "svg":
      return <ImageView url={url} name={doc.name} onInfo={onInfo} />;
    case "csv":
      return <TableView text={loaded.text ?? ""} name={doc.name} query={query} onInfo={onInfo} />;
    case "json":
      return <JsonView text={loaded.text ?? ""} />;
    case "html":
      return <HtmlView html={loaded.text ?? ""} name={doc.name} />;
    case "pdf":
      return <iframe className="fv-frame" src={url} title={doc.name} />;
    case "audio":
      return (
        <div className="fv-media">
          <audio src={url} controls preload="metadata" />
        </div>
      );
    case "video":
      return (
        <div className="fv-media">
          <video src={url} controls preload="metadata" />
        </div>
      );
    case "archive":
      return <ArchiveView chatId={chatId} doc={doc} query={query} onOpen={onOpen} onInfo={onInfo} />;
    default:
      return <HexView bytes={loaded.bytes} />;
  }
}

function ImageView({ url, name, onInfo }: { url: string; name: string; onInfo: (info: string) => void }) {
  const [actual, setActual] = useState(false);
  const [broken, setBroken] = useState(false);
  if (broken) return <PreviewNote icon={<TriangleAlert size={16} />} title="This image can't be shown" detail="The file may be damaged or in a format the viewer doesn't support." />;
  return (
    <div className={`fv-image${actual ? " is-actual" : ""}`}>
      <img
        src={url}
        alt={name}
        onClick={() => setActual((value) => !value)}
        title={actual ? "Fit to window" : "Actual size"}
        onLoad={(event) => onInfo(`${event.currentTarget.naturalWidth} × ${event.currentTarget.naturalHeight} px`)}
        onError={() => setBroken(true)}
      />
    </div>
  );
}

function TableView({ text, name, query, onInfo }: { text: string; name: string; query: string; onInfo: (info: string) => void }) {
  const { rows, more } = useMemo(() => parseDelimited(text, delimiterFor(name, text), TABLE_ROWS + 1), [text, name]);
  const [head, ...body] = rows;
  const columns = Math.max(0, ...rows.map((row) => row.length));
  const needle = query.toLowerCase();
  const filtered = useMemo(() => {
    const numbered = body.map((row, index) => ({ row, line: index + 2 }));
    return needle ? numbered.filter(({ row }) => row.some((cell) => cell.toLowerCase().includes(needle))) : numbered;
  }, [body, needle]);
  const shown = filtered.slice(0, TABLE_ROWS);
  useEffect(() => {
    onInfo(`${(body.length).toLocaleString()}${more || body.length > TABLE_ROWS ? "+" : ""} rows × ${columns} columns`);
  }, [body.length, columns, more, onInfo]);
  if (!head) return <PreviewNote icon={<FileIcon size={16} />} title="Empty table" />;
  return (
    <div className="fv-table-wrap">
      <table className="fv-table">
        <thead>
          <tr>
            <th className="fv-rownum" aria-label="Row" />
            {Array.from({ length: columns }, (_, index) => (
              <th key={index}>{head[index] ?? ""}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map(({ row, line }) => (
            <tr key={line}>
              <td className="fv-rownum">{line}</td>
              {Array.from({ length: columns }, (_, column) => (
                <td key={column} className={/^-?[\d.,]+%?$/.test(row[column] ?? "") ? "is-number" : undefined}>
                  {row[column] ?? ""}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {needle && !filtered.length ? <div className="fv-more">No rows contain “{query}”.</div> : null}
      {more || filtered.length > TABLE_ROWS ? <div className="fv-more">Showing the first {TABLE_ROWS.toLocaleString()} rows. Switch to Source or download the file for the rest.</div> : null}
    </div>
  );
}

// ── JSON ─────────────────────────────────────────────────────────────────────

const JSON_CHILDREN = 500;

function JsonView({ text }: { text: string }) {
  const parsed = useMemo(() => {
    try {
      return { value: JSON.parse(text) as unknown };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  }, [text]);
  if ("error" in parsed) return <PreviewNote icon={<TriangleAlert size={16} />} title="This JSON doesn't parse" detail={`${parsed.error}. Switch to Source to see the text.`} />;
  return (
    <div className="fv-json" role="tree">
      <JsonNode label={null} value={parsed.value} depth={0} />
    </div>
  );
}

function jsonSummary(value: unknown): string {
  if (Array.isArray(value)) return `[${value.length}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).length}}`;
  return "";
}

function JsonScalar({ value }: { value: unknown }) {
  if (value === null) return <span className="fv-j-null">null</span>;
  if (typeof value === "string") return <span className="fv-j-str">{JSON.stringify(value)}</span>;
  if (typeof value === "number") return <span className="fv-j-num">{String(value)}</span>;
  if (typeof value === "boolean") return <span className="fv-j-bool">{String(value)}</span>;
  return <span>{String(value)}</span>;
}

function JsonNode({ label, value, depth }: { label: string | null; value: unknown; depth: number }) {
  const branch = value !== null && typeof value === "object";
  const [open, setOpen] = useState(depth < 2);
  const [limit, setLimit] = useState(JSON_CHILDREN);
  const key = label === null ? null : <span className="fv-j-key">{label}</span>;
  if (!branch) {
    return (
      <div className="fv-j-row" role="treeitem" aria-selected={false}>
        <span className="fv-j-caret is-leaf" />
        {key}
        {key ? <span className="fv-j-colon">: </span> : null}
        <JsonScalar value={value} />
      </div>
    );
  }
  const entries: [string, unknown][] = Array.isArray(value) ? value.map((item, index) => [String(index), item]) : Object.entries(value as Record<string, unknown>);
  return (
    <div role="treeitem" aria-expanded={open} aria-selected={false}>
      <button type="button" className="fv-j-row is-branch" onClick={() => setOpen((v) => !v)}>
        <ChevronRight size={11} className={`fv-j-caret${open ? " is-open" : ""}`} aria-hidden="true" />
        {key}
        {key ? <span className="fv-j-colon">: </span> : null}
        <span className="fv-j-sum">{jsonSummary(value)}</span>
      </button>
      {open ? (
        <div className="fv-j-children" role="group">
          {entries.slice(0, limit).map(([name, item]) => (
            <JsonNode key={name} label={name} value={item} depth={depth + 1} />
          ))}
          {entries.length > limit ? (
            <button type="button" className="fv-j-more" onClick={() => setLimit((value) => value + JSON_CHILDREN)}>
              Show {Math.min(JSON_CHILDREN, entries.length - limit)} more of {entries.length - limit}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

// ── HTML ─────────────────────────────────────────────────────────────────────

function HtmlView({ html, name }: { html: string; name: string }) {
  const [scripts, setScripts] = useState(false);
  const locked = useMemo(() => lockedHtml(html), [html]);
  return (
    <div className="fv-html">
      <div className="fv-html-bar">
        <span>{scripts ? "Scripts run in an isolated frame with no access to Noteral or the network." : "Shown without scripts. Linked files and network requests are blocked."}</span>
        <button type="button" className="fv-link" onClick={() => setScripts((value) => !value)}>
          {scripts ? "Turn scripts off" : "Run scripts"}
        </button>
      </div>
      {/* No allow-same-origin: the page can't reach the app, its storage or the bindings. */}
      <iframe key={String(scripts)} className="fv-frame" title={name} sandbox={scripts ? "allow-scripts" : ""} srcDoc={locked} referrerPolicy="no-referrer" style={{ colorScheme: "light" }} />
    </div>
  );
}

// ── hex ──────────────────────────────────────────────────────────────────────

const HEX_BYTES = 64 * 1024;

function HexView({ bytes }: { bytes: Uint8Array }) {
  const lines = useMemo(() => hexLines(bytes, 0, HEX_BYTES), [bytes]);
  return (
    <div className="fv-hex">
      <pre>{lines.join("\n")}</pre>
      {bytes.length > HEX_BYTES ? <div className="fv-more">Showing the first 64 KB. Download the file for the rest.</div> : null}
    </div>
  );
}

// ── archives ─────────────────────────────────────────────────────────────────

function ArchiveView({ chatId, doc, query, onOpen, onInfo }: { chatId: string; doc: ViewerDoc; query: string; onOpen: (doc: ViewerDoc) => void; onInfo: (info: string) => void }) {
  const [entries, setEntries] = useState<ArchiveEntry[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    setEntries(null);
    setError("");
    listArchiveDoc(chatId, doc)
      .then((list) => live && setEntries(list))
      .catch((err: unknown) => live && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      live = false;
    };
  }, [chatId, doc]);
  const tree = useMemo(() => buildTree((entries ?? []).map((entry) => ({ path: entry.name, dir: entry.dir, size: entry.size }))), [entries]);
  const byName = useMemo(() => new Map((entries ?? []).map((entry) => [entry.name.replace(/\/+$/, ""), entry])), [entries]);
  useEffect(() => {
    if (!entries) return;
    const files = entries.filter((entry) => !entry.dir);
    onInfo(`${files.length.toLocaleString()} ${files.length === 1 ? "file" : "files"} · ${formatBytes(files.reduce((sum, entry) => sum + entry.size, 0))} unpacked`);
  }, [entries, onInfo]);
  if (error) return <PreviewNote icon={<TriangleAlert size={16} />} title="Couldn't read the archive" detail={error} />;
  if (!entries) return <PreviewNote icon={<LoaderCircle size={16} className="spin" />} title="Reading the archive…" />;
  if (!entries.length) return <PreviewNote icon={<FileArchive size={16} />} title="The archive is empty" />;
  const needle = query.toLowerCase();
  const open = (node: TreeNode) => {
    const entry = byName.get(node.path) ?? { name: node.path, size: node.size, dir: false, modTime: "" };
    onOpen(memberDoc(doc, entry as ArchiveEntry));
  };
  return (
    <div className="fv-archive">
      <div className="fv-archive-head">
        <FileArchive size={14} aria-hidden="true" />
        <span>Click a file to preview it without extracting. Ask the assistant to extract it if you need the files.</span>
      </div>
      <ul className="fv-archive-list" role="tree">
        <ArchiveRows nodes={tree} depth={0} needle={needle} onOpen={open} />
      </ul>
    </div>
  );
}

function matchesNeedle(node: TreeNode, needle: string): boolean {
  return !needle || node.path.toLowerCase().includes(needle) || node.children.some((child) => matchesNeedle(child, needle));
}

function ArchiveRows({ nodes, depth, needle, onOpen }: { nodes: TreeNode[]; depth: number; needle: string; onOpen: (node: TreeNode) => void }) {
  return (
    <>
      {nodes
        .filter((node) => matchesNeedle(node, needle))
        .map((node) => (
          <ArchiveRow key={node.path} node={node} depth={depth} needle={needle} onOpen={onOpen} />
        ))}
    </>
  );
}

function ArchiveRow({ node, depth, needle, onOpen }: { node: TreeNode; depth: number; needle: string; onOpen: (node: TreeNode) => void }) {
  const [open, setOpen] = useState(depth < 1);
  const expanded = open || Boolean(needle);
  return (
    <li role="treeitem" aria-expanded={node.dir ? expanded : undefined} aria-selected={false}>
      <button type="button" className="fv-archive-row" style={{ paddingLeft: 8 + depth * 14 }} onClick={() => (node.dir ? setOpen((v) => !v) : onOpen(node))}>
        {node.dir ? <ChevronRight size={11} className={`fv-j-caret${expanded ? " is-open" : ""}`} aria-hidden="true" /> : <span className="fv-j-caret is-leaf" />}
        {node.dir ? <Folder size={13} aria-hidden="true" className="fv-archive-icon" /> : <FileIcon size={13} aria-hidden="true" className="fv-archive-icon" />}
        <span className="fv-archive-name">{node.name}</span>
        <span className="fv-archive-size">{node.dir ? `${node.children.length} items` : formatBytes(node.size)}</span>
      </button>
      {node.dir && expanded ? (
        <ul role="group">
          <ArchiveRows nodes={node.children} depth={depth + 1} needle={needle} onOpen={onOpen} />
        </ul>
      ) : null}
    </li>
  );
}
