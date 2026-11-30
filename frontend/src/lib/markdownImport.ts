/**
 * Markdown folder / Obsidian vault import.
 *
 * Pure planning and conversion live here so they can be tested without the app:
 * - `buildImportPlan` turns a list of files into a folder tree of notes plus attachments.
 * - `prepareNote` reads front matter, rewrites [[wikilinks]], embeds and relative links
 *   into placeholder URLs the Markdown parser keeps.
 * - `finishBlocks` swaps those placeholders for page links and uploaded attachments,
 *   and turns Obsidian callouts into callout blocks.
 * - `runImport` drives the whole thing through injected dependencies.
 *
 * Nothing existing is changed: everything lands under one new folder.
 */
import { OPTION_COLORS, type Property, type RowValues, type SelectOption } from "./database";

export interface ImportSource {
  /** Path relative to the chosen folder (or just the file name), using "/". */
  path: string;
  size: number;
  text: () => Promise<string>;
  base64: () => Promise<string>;
}

export interface PlanNote {
  kind: "note";
  /** Title from the file name; front matter `title` can override it later. */
  name: string;
  path: string;
  source: ImportSource;
}

export interface PlanFolder {
  kind: "folder";
  name: string;
  path: string;
  folders: PlanFolder[];
  notes: PlanNote[];
  /** Obsidian "folder note": `Folder/Folder.md` becomes the folder's own page. */
  note?: PlanNote;
}

export interface ImportPlan {
  root: PlanFolder;
  notes: PlanNote[];
  attachments: ImportSource[];
  folderCount: number;
  skipped: number;
}

const NOTE_EXT = /\.(md|markdown|mdown|mkd)$/i;
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg|bmp|avif|ico)$/i;
const VIDEO_EXT = /\.(mp4|webm|mov|m4v|ogv)$/i;
const AUDIO_EXT = /\.(mp3|wav|m4a|ogg|oga|flac|aac)$/i;
const PDF_EXT = /\.pdf$/i;
export const MAX_ATTACHMENT_BYTES = 50 << 20;

function normalizePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/{2,}/g, "/");
}

function baseName(path: string): string {
  const i = path.lastIndexOf("/");
  return i >= 0 ? path.slice(i + 1) : path;
}

function dirName(path: string): string {
  const i = path.lastIndexOf("/");
  return i >= 0 ? path.slice(0, i) : "";
}

function stripNoteExt(name: string): string {
  return name.replace(NOTE_EXT, "");
}

function hidden(path: string): boolean {
  return path.split("/").some((part) => part.startsWith(".") || part === "node_modules" || part === "__MACOSX");
}

/** Builds the folder tree. `rootName` names the new top-level folder. */
export function buildImportPlan(sources: ImportSource[], rootName = ""): ImportPlan {
  let skipped = 0;
  const kept: ImportSource[] = [];
  for (const source of sources) {
    const path = normalizePath(source.path);
    if (!path || hidden(path)) {
      skipped++;
      continue;
    }
    kept.push({ ...source, path });
  }
  // A folder pick gives "Vault/…" for every file: that shared folder is the import's name.
  const firstParts = new Set(kept.map((s) => (s.path.includes("/") ? s.path.split("/")[0] : "")));
  let prefix = "";
  if (firstParts.size === 1 && !firstParts.has("")) prefix = [...firstParts][0];
  const name = rootName.trim() || prefix || "Imported notes";

  const root: PlanFolder = { kind: "folder", name, path: "", folders: [], notes: [] };
  const folders = new Map<string, PlanFolder>([["", root]]);
  let folderCount = 0;
  const folderAt = (path: string): PlanFolder => {
    const found = folders.get(path);
    if (found) return found;
    const parent = folderAt(dirName(path));
    const folder: PlanFolder = { kind: "folder", name: baseName(path), path, folders: [], notes: [] };
    parent.folders.push(folder);
    folders.set(path, folder);
    folderCount++;
    return folder;
  };

  const notes: PlanNote[] = [];
  const attachments: ImportSource[] = [];
  for (const source of kept) {
    const path = prefix ? source.path.slice(prefix.length + 1) : source.path;
    const item = { ...source, path };
    if (NOTE_EXT.test(path)) {
      const note: PlanNote = { kind: "note", name: stripNoteExt(baseName(path)), path, source: item };
      folderAt(dirName(path)).notes.push(note);
      notes.push(note);
    } else {
      attachments.push(item);
    }
  }

  const collate = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  const tidy = (folder: PlanFolder) => {
    folder.folders.sort((a, b) => collate.compare(a.name, b.name));
    folder.notes.sort((a, b) => collate.compare(a.name, b.name));
    if (folder !== root) {
      const index = folder.notes.findIndex((note) => note.name.toLowerCase() === folder.name.toLowerCase());
      if (index >= 0) folder.note = folder.notes.splice(index, 1)[0];
    }
    folder.folders.forEach(tidy);
  };
  tidy(root);
  // Folders that hold nothing but attachments would be empty in the tree.
  const prune = (folder: PlanFolder): boolean => {
    folder.folders = folder.folders.filter(prune);
    if (!folder.folders.length && !folder.notes.length && !folder.note && folder !== root) {
      folderCount--;
      return false;
    }
    return true;
  };
  prune(root);
  return { root, notes, attachments, folderCount, skipped };
}

// ---------------------------------------------------------------------------
// Link resolution

/** Finds notes and files the way Obsidian does: by path, then by bare name. */
export class ImportResolver {
  private notesByName = new Map<string, PlanNote[]>();
  private notesByPath = new Map<string, PlanNote>();
  private filesByName = new Map<string, ImportSource[]>();
  private filesByPath = new Map<string, ImportSource>();

  constructor(notes: PlanNote[], attachments: ImportSource[]) {
    for (const note of notes) {
      this.notesByPath.set(stripNoteExt(note.path).toLowerCase(), note);
      this.add(this.notesByName, note.name.toLowerCase(), note);
    }
    for (const file of attachments) {
      this.filesByPath.set(file.path.toLowerCase(), file);
      this.add(this.filesByName, baseName(file.path).toLowerCase(), file);
    }
  }

  private add<T>(map: Map<string, T[]>, key: string, value: T) {
    const list = map.get(key);
    if (list) list.push(value);
    else map.set(key, [value]);
  }

  addAlias(alias: string, note: PlanNote) {
    const key = alias.trim().toLowerCase();
    if (key && !this.notesByName.has(key)) this.notesByName.set(key, [note]);
  }

  private closest<T extends { path: string }>(list: T[] | undefined, fromPath: string): T | undefined {
    if (!list?.length) return undefined;
    if (list.length === 1) return list[0];
    const dir = dirName(fromPath);
    return list.find((item) => dirName(item.path) === dir) ?? [...list].sort((a, b) => a.path.length - b.path.length)[0];
  }

  /** `[[target]]`: "Note", "Folder/Note", "Note.md"; heading/block parts are ignored. */
  note(target: string, fromPath: string): PlanNote | undefined {
    const clean = stripNoteExt(target.split("#")[0].trim()).replace(/^\/+/, "");
    if (!clean) return undefined;
    const lower = clean.toLowerCase();
    if (lower.includes("/")) {
      const relative = joinPath(dirName(fromPath), clean).toLowerCase();
      const direct = this.notesByPath.get(relative) ?? this.notesByPath.get(lower);
      if (direct) return direct;
      const suffix = [...this.notesByPath.entries()].filter(([path]) => path.endsWith(`/${lower}`)).map(([, note]) => note);
      return this.closest(suffix, fromPath);
    }
    return this.closest(this.notesByName.get(lower), fromPath);
  }

  /** An attachment, relative to the note first, then anywhere by file name. */
  file(target: string, fromPath: string): ImportSource | undefined {
    const clean = target.split("#")[0].split("?")[0].trim();
    if (!clean) return undefined;
    const relative = joinPath(dirName(fromPath), clean).toLowerCase();
    return this.filesByPath.get(relative) ?? this.filesByPath.get(clean.replace(/^\/+/, "").toLowerCase()) ?? this.closest(this.filesByName.get(baseName(clean).toLowerCase()), fromPath);
  }
}

function joinPath(dir: string, rel: string): string {
  const parts = dir ? dir.split("/") : [];
  for (const part of rel.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return parts.join("/");
}

// ---------------------------------------------------------------------------
// Front matter

export type FrontValue = string | number | boolean | string[];

function unquote(value: string): string {
  const v = value.trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) return v.slice(1, -1);
  return v;
}

function scalar(raw: string): FrontValue | null {
  const value = raw.replace(/\s+#.*$/, "").trim();
  if (!value || value === "~" || value === "null") return null;
  if (/^(true|false|yes|no)$/i.test(value)) return /^(true|yes)$/i.test(value);
  if (/^-?\d+(\.\d+)?$/.test(value)) return Number(value);
  if (value.startsWith("[") && value.endsWith("]")) {
    return value
      .slice(1, -1)
      .split(",")
      .map((item) => unquote(item))
      .filter(Boolean);
  }
  return unquote(raw.trim());
}

/**
 * Drops a leading `# Heading` that only repeats the page title (Noteral's own
 * export and many notes start that way), so the title is not shown twice.
 */
export function dropTitleHeading(body: string, title: string): string {
  const match = /^\s*#[ \t]+(.+?)[ \t]*#*[ \t]*(?:\n+|$)/.exec(body);
  if (!match) return body;
  const plain = (text: string) => text.replace(/\\(.)/g, "$1").replace(/\s+/g, " ").trim().toLowerCase();
  return plain(match[1]) === plain(title) ? body.slice(match[0].length) : body;
}

/** Splits `---` front matter off the top. Handles the YAML people actually write in notes. */
export function parseFrontMatter(markdown: string): { body: string; fields: [string, FrontValue][] } {
  const match = /^﻿?---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(markdown);
  if (!match) return { body: markdown, fields: [] };
  const fields: [string, FrontValue][] = [];
  const lines = match[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const head = /^([^\s#:][^:]*):(?:\s+(.*))?$/.exec(line);
    if (!head) continue;
    const key = head[1].trim();
    const rest = (head[2] ?? "").trim();
    const block: string[] = [];
    while (i + 1 < lines.length && (/^\s+\S/.test(lines[i + 1]) || /^-\s/.test(lines[i + 1]) || !lines[i + 1].trim())) {
      block.push(lines[++i]);
    }
    let value: FrontValue | null;
    if (rest === "|" || rest === ">" || rest === "|-" || rest === ">-") {
      const text = block.map((l) => l.trim());
      value = (rest.startsWith("|") ? text.join("\n") : text.join(" ")).trim() || null;
    } else if (!rest && block.some((l) => /^\s*-\s+/.test(l))) {
      value = block.filter((l) => /^\s*-\s+/.test(l)).map((l) => unquote(l.replace(/^\s*-\s+/, ""))).filter(Boolean);
    } else if (!rest && block.some((l) => l.trim())) {
      value = block.map((l) => l.trim()).filter(Boolean).join(", ");
    } else {
      value = scalar(rest);
    }
    if (value !== null && !(Array.isArray(value) && !value.length)) fields.push([key, value]);
  }
  return { body: markdown.slice(match[0].length), fields };
}

let idCounter = 0;
function shortId(prefix: string): string {
  idCounter = (idCounter + 1) % 1_000_000;
  return `${prefix}_${Date.now().toString(36)}${idCounter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

const SKIP_KEYS = new Set(["cssclass", "cssclasses", "position"]);

/** Front matter → page title, aliases and page property data (see pageProperties.ts). */
export function frontMatterToPage(fields: [string, FrontValue][]): { title?: string; aliases: string[]; data: string } {
  let title: string | undefined;
  const aliases: string[] = [];
  const properties: Property[] = [];
  const values: RowValues = {};
  const used = new Set<string>();
  for (const [key, value] of fields) {
    const lower = key.toLowerCase();
    if (SKIP_KEYS.has(lower) || used.has(lower)) continue;
    used.add(lower);
    if (lower === "title" && typeof value === "string") {
      title = value;
      continue;
    }
    let list = Array.isArray(value) ? value : null;
    if (lower === "aliases" || lower === "alias") {
      aliases.push(...(list ?? [String(value)]).map((item) => String(item)));
    }
    if ((lower === "tags" || lower === "tag") && !list) list = String(value).split(/[\s,]+/).filter(Boolean);
    const id = shortId("prop");
    if (list) {
      const names = [...new Set(list.map((item) => String(item).replace(/^#/, "").trim()).filter(Boolean))];
      const options: SelectOption[] = names.map((name, index) => ({ id: shortId("opt"), name, color: OPTION_COLORS[(index % (OPTION_COLORS.length - 1)) + 1] }));
      properties.push({ id, name: key, type: "multiSelect", options });
      values[id] = options.map((option) => option.id);
    } else if (typeof value === "boolean") {
      properties.push({ id, name: key, type: "checkbox" });
      values[id] = value;
    } else if (typeof value === "number") {
      properties.push({ id, name: key, type: "number" });
      values[id] = value;
    } else if (/^\d{4}-\d{2}-\d{2}/.test(String(value))) {
      properties.push({ id, name: key, type: "date" });
      values[id] = { start: String(value).slice(0, 10) };
    } else if (/^https?:\/\/\S+$/.test(String(value))) {
      properties.push({ id, name: key, type: "url" });
      values[id] = value;
    } else {
      properties.push({ id, name: key, type: "text" });
      values[id] = value;
    }
  }
  const data = properties.length ? JSON.stringify({ properties, values }) : "";
  return { title, aliases, data };
}

// ---------------------------------------------------------------------------
// Markdown rewriting

/** Placeholder URLs the BlockNote Markdown parser keeps (it drops unknown schemes). */
export const PLACEHOLDER = "https://noteral-import.invalid/";
export type Placeholder = { kind: "page" | "file" | "embed"; index: number };

export function placeholderUrl(kind: Placeholder["kind"], index: number): string {
  return `${PLACEHOLDER}${kind}/${index}`;
}

export function parsePlaceholder(url: unknown): Placeholder | null {
  if (typeof url !== "string" || !url.startsWith(PLACEHOLDER)) return null;
  const match = /^(page|file|embed)\/(\d+)$/.exec(url.slice(PLACEHOLDER.length));
  return match ? { kind: match[1] as Placeholder["kind"], index: Number(match[2]) } : null;
}

export interface PreparedNote {
  markdown: string;
  /** Notes this one links to, by index into the plan's `notes`. */
  links: number[];
  /** Attachments this one uses, by index into the plan's `attachments`. */
  files: number[];
  unresolved: number;
}

/** Runs `fn` on the parts of the text that aren't fenced code blocks or inline code. */
function outsideCode(markdown: string, fn: (text: string) => string): string {
  const out: string[] = [];
  const lines = markdown.split("\n");
  let fence: string | null = null;
  let buffer: string[] = [];
  const flush = () => {
    if (!buffer.length) return;
    const text = buffer.join("\n");
    out.push(text.split(/(`+[^`\n]*`+)/).map((part, i) => (i % 2 ? part : fn(part))).join(""));
    buffer = [];
  };
  for (const line of lines) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      out.push(line);
      if (marker && marker[0] === fence[0] && marker.length >= fence.length && !line.trim().slice(marker.length).trim()) fence = null;
      continue;
    }
    if (marker) {
      flush();
      fence = marker;
      out.push(line);
      continue;
    }
    buffer.push(line);
  }
  flush();
  return out.join("\n");
}

function escapeLabel(text: string): string {
  return text.replace(/([[\]\\])/g, "\\$1");
}

function labelFor(target: string): string {
  const [page, heading] = target.split("#");
  const base = stripNoteExt(baseName(page.trim()));
  return heading && base ? `${base} › ${heading.replace(/^\^/, "")}` : base || heading || target;
}

/**
 * Rewrites a note's Markdown so every reference the import can follow becomes a
 * placeholder link or image. Unknown targets are left exactly as written.
 */
export function prepareNote(body: string, note: PlanNote, resolver: ImportResolver, index: (kind: "note" | "file", item: PlanNote | ImportSource) => number): PreparedNote {
  const links = new Set<number>();
  const files = new Set<number>();
  let unresolved = 0;

  const fileRef = (file: ImportSource, label: string, embed: boolean, alone: boolean): string => {
    const i = index("file", file);
    files.add(i);
    const name = escapeLabel(label || baseName(file.path));
    if (IMAGE_EXT.test(file.path)) {
      // The parser drops images inside a line of text, so those become links.
      return alone ? `![${name}](${placeholderUrl("file", i)})` : `[${name}](${placeholderUrl("file", i)})`;
    }
    return `[${name}](${placeholderUrl(embed && alone ? "embed" : "file", i)})`;
  };
  const noteRef = (target: PlanNote, label: string): string => {
    const i = index("note", target);
    links.add(i);
    return `[${escapeLabel(label)}](${placeholderUrl("page", i)})`;
  };

  const rewrite = (text: string): string =>
    text
      .split("\n")
      .map((line) => {
        const alone = (match: string) => line.trim() === match.trim();
        // ![[embed]] and [[wikilink|alias]] (\| is the escaped pipe inside tables).
        let next = line.replace(/(!?)\[\[([^\]\n]+?)\]\]/g, (match, bang: string, inner: string) => {
          const [rawTarget, ...rest] = inner.split(/\\?\|/);
          const target = rawTarget.trim();
          const alias = rest.join("|").trim();
          if (bang) {
            const file = resolver.file(target, note.path);
            if (file) return fileRef(file, /^\d+(x\d+)?$/.test(alias) ? "" : alias, true, alone(match));
          }
          const linked = resolver.note(target, note.path);
          if (linked) return noteRef(linked, alias || labelFor(target));
          unresolved++;
          return match;
        });
        // [label](relative/path.md) and ![alt](relative/image.png)
        next = next.replace(/(!?)\[((?:\\.|[^\]\\])*)\]\(\s*(<[^>\n]+>|[^)\s]+)(\s+"[^"\n]*")?\s*\)/g, (match, bang: string, label: string, rawUrl: string) => {
          let url = rawUrl.startsWith("<") ? rawUrl.slice(1, -1) : rawUrl;
          if (/^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith("#") || url.startsWith("//")) return match;
          try {
            url = decodeURIComponent(url);
          } catch {
            /* keep as written */
          }
          const cleanLabel = label.replace(/\\(.)/g, "$1");
          if (NOTE_EXT.test(url.split("#")[0])) {
            const linked = resolver.note(url, note.path);
            if (linked) return noteRef(linked, cleanLabel || labelFor(url));
          }
          const file = resolver.file(url, note.path);
          if (file) return fileRef(file, cleanLabel, Boolean(bang), alone(match));
          unresolved++;
          return match;
        });
        return next;
      })
      .join("\n");

  return { markdown: outsideCode(body, rewrite), links: [...links], files: [...files], unresolved };
}

// ---------------------------------------------------------------------------
// Block post-processing

export type JsonBlock = { id?: string; type: string; props?: Record<string, unknown>; content?: unknown; children?: JsonBlock[] };
/** What the Markdown parser hands back; blocks without a type are dropped. */
export type ParsedBlock = { type?: string; props?: Record<string, unknown>; content?: unknown; children?: readonly ParsedBlock[] };
type Inline = { type: string; text?: string; href?: string; styles?: Record<string, unknown>; content?: Inline[]; props?: Record<string, unknown> };

export interface FinishContext {
  pageId: (index: number) => string | undefined;
  asset: (index: number) => { url: string; name: string } | undefined;
}

const CALLOUTS: Record<string, { icon: string; tone: string }> = {
  note: { icon: "📝", tone: "blue" },
  info: { icon: "ℹ️", tone: "blue" },
  todo: { icon: "📌", tone: "blue" },
  abstract: { icon: "📝", tone: "gray" },
  summary: { icon: "📝", tone: "gray" },
  tldr: { icon: "📝", tone: "gray" },
  tip: { icon: "💡", tone: "green" },
  hint: { icon: "💡", tone: "green" },
  important: { icon: "🔥", tone: "orange" },
  success: { icon: "✅", tone: "green" },
  check: { icon: "✅", tone: "green" },
  done: { icon: "✅", tone: "green" },
  question: { icon: "❓", tone: "purple" },
  help: { icon: "❓", tone: "purple" },
  faq: { icon: "❓", tone: "purple" },
  warning: { icon: "⚠️", tone: "yellow" },
  caution: { icon: "⚠️", tone: "yellow" },
  attention: { icon: "⚠️", tone: "yellow" },
  failure: { icon: "❗", tone: "red" },
  fail: { icon: "❗", tone: "red" },
  missing: { icon: "❗", tone: "red" },
  danger: { icon: "❗", tone: "red" },
  error: { icon: "❗", tone: "red" },
  bug: { icon: "❗", tone: "red" },
  example: { icon: "🎯", tone: "purple" },
  quote: { icon: "📣", tone: "gray" },
  cite: { icon: "📣", tone: "gray" },
};

function finishInline(content: unknown, ctx: FinishContext): unknown {
  if (!Array.isArray(content)) return content;
  const out: Inline[] = [];
  for (const item of content as Inline[]) {
    if (item?.type === "link") {
      const ref = parsePlaceholder(item.href);
      if (ref?.kind === "page") {
        const pageId = ctx.pageId(ref.index);
        if (pageId) out.push({ type: "pageLink", props: { pageId } });
        else out.push(...((item.content ?? []) as Inline[]));
        continue;
      }
      if (ref) {
        const asset = ctx.asset(ref.index);
        if (asset) out.push({ ...item, href: asset.url });
        else out.push(...((item.content ?? []) as Inline[]));
        continue;
      }
    }
    out.push(item);
  }
  return out;
}

function inlineText(content: unknown): string {
  return Array.isArray(content) ? (content as Inline[]).map((item) => item.text ?? inlineText(item.content)).join("") : "";
}

function fileBlockType(name: string): string {
  if (IMAGE_EXT.test(name)) return "image";
  if (VIDEO_EXT.test(name)) return "video";
  if (AUDIO_EXT.test(name)) return "audio";
  if (PDF_EXT.test(name)) return "pdf";
  return "file";
}

function toCallout(block: JsonBlock): JsonBlock | null {
  const content = Array.isArray(block.content) ? ([...block.content] as Inline[]) : [];
  const first = content[0];
  if (!first || first.type !== "text" || typeof first.text !== "string") return null;
  const match = /^\[!([A-Za-z-]+)\][+-]?[ \t]*/.exec(first.text);
  if (!match) return null;
  const style = CALLOUTS[match[1].toLowerCase()] ?? CALLOUTS.note;
  const rest = first.text.slice(match[0].length);
  const lineEnd = rest.indexOf("\n");
  const title = (lineEnd >= 0 ? rest.slice(0, lineEnd) : rest).trim();
  const after = lineEnd >= 0 ? rest.slice(lineEnd + 1).replace(/^ /, "") : "";
  const next: Inline[] = [];
  if (title) next.push({ type: "text", text: title, styles: { ...(first.styles ?? {}), bold: true } });
  if (after) next.push({ type: "text", text: (title ? "\n" : "") + after, styles: first.styles ?? {} });
  next.push(...content.slice(1));
  const cleaned = next.map((item) => (item.type === "text" && item.text ? { ...item, text: item.text.replace(/\n /g, "\n") } : item));
  return { id: block.id, type: "callout", props: { icon: style.icon, tone: style.tone }, content: cleaned.length ? cleaned : [], children: block.children ?? [] };
}

/** Replaces placeholders with real page links and attachment URLs. */
export function finishBlocks(blocks: readonly ParsedBlock[], ctx: FinishContext): JsonBlock[] {
  const out: JsonBlock[] = [];
  for (const parsed of blocks) {
    if (!parsed.type) continue;
    const block = parsed as JsonBlock;
    const children = finishBlocks(block.children ?? [], ctx);
    const url = block.props?.url;
    const ref = parsePlaceholder(url);
    if (ref) {
      const asset = ctx.asset(ref.index);
      if (!asset) continue;
      out.push({ ...block, props: { ...block.props, url: asset.url, name: block.props?.name || asset.name }, children });
      continue;
    }
    // A line that was only `![[file.pdf]]` becomes a file / PDF / video / audio block.
    if (block.type === "paragraph" && Array.isArray(block.content) && block.content.length === 1) {
      const only = block.content[0] as Inline;
      const embed = only?.type === "link" ? parsePlaceholder(only.href) : null;
      if (embed?.kind === "embed") {
        const asset = ctx.asset(embed.index);
        if (asset) {
          const type = fileBlockType(asset.name);
          out.push({ id: block.id, type, props: { url: asset.url, name: inlineText(only.content) || asset.name, caption: "" }, children });
          continue;
        }
      }
    }
    let next: JsonBlock = { ...block, children };
    if (Array.isArray(block.content)) next.content = finishInline(block.content, ctx);
    if (next.type === "quote") next = toCallout(next) ?? next;
    out.push(next);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Running an import

export interface ImportDeps {
  /** Creates items in order under `parentId`; returns their ids in the same order. */
  createItems: (kind: "page" | "folder", parentId: string, items: { title: string; data?: string }[]) => Promise<string[]>;
  savePage: (pageId: string, docJson: string) => Promise<void>;
  saveAsset: (pageId: string, filename: string, base64: string) => Promise<{ url: string; name: string }>;
  markdownToBlocks: (markdown: string) => readonly ParsedBlock[];
}

export interface ImportProgress {
  done: number;
  total: number;
  current: string;
}

export interface ImportFailure {
  path: string;
  message: string;
}

export interface ImportResult {
  rootId: string;
  pages: number;
  folders: number;
  links: number;
  attachments: number;
  unresolved: number;
  failures: ImportFailure[];
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const BATCH = 500;

export async function runImport(plan: ImportPlan, deps: ImportDeps, onProgress: (progress: ImportProgress) => void = () => {}): Promise<ImportResult> {
  const resolver = new ImportResolver(plan.notes, plan.attachments);
  const failures: ImportFailure[] = [];
  const total = plan.notes.length;
  let done = 0;

  // 1. Read every note once: front matter decides titles, properties and aliases.
  const info = new Map<PlanNote, { body: string; title: string; data: string }>();
  for (const note of plan.notes) {
    try {
      const raw = await note.source.text();
      const { body, fields } = parseFrontMatter(raw.replace(/\r\n?/g, "\n"));
      const page = frontMatterToPage(fields);
      for (const alias of page.aliases) resolver.addAlias(alias, note);
      const title = page.title?.trim() || note.name;
      info.set(note, { body: dropTitleHeading(body, title), title, data: page.data });
    } catch (error) {
      failures.push({ path: note.path, message: `Could not read the file: ${message(error)}` });
    }
  }

  // 2. Create the tree, top-down, one batch per parent and kind.
  const pageIds = new Map<PlanNote, string>();
  let folders = 0;
  const [rootId] = await deps.createItems("folder", "", [{ title: plan.root.name }]);
  const create = async (kind: "page" | "folder", parentId: string, items: { title: string; data?: string }[]) => {
    const ids: string[] = [];
    for (let i = 0; i < items.length; i += BATCH) ids.push(...(await deps.createItems(kind, parentId, items.slice(i, i + BATCH))));
    return ids;
  };
  const build = async (folder: PlanFolder, parentId: string) => {
    const plain = folder.folders.filter((child) => !child.note || !info.has(child.note));
    const withNote = folder.folders.filter((child) => child.note && info.has(child.note));
    const notes = folder.notes.filter((note) => info.has(note));
    const plainIds = await create("folder", parentId, plain.map((child) => ({ title: child.name })));
    const noteFolderIds = await create(
      "page",
      parentId,
      withNote.map((child) => ({ title: info.get(child.note!)!.title || child.name, data: info.get(child.note!)!.data })),
    );
    withNote.forEach((child, i) => pageIds.set(child.note!, noteFolderIds[i]));
    const noteIds = await create("page", parentId, notes.map((note) => ({ title: info.get(note)!.title, data: info.get(note)!.data })));
    notes.forEach((note, i) => pageIds.set(note, noteIds[i]));
    folders += plain.length + withNote.length;
    for (let i = 0; i < plain.length; i++) await build(plain[i], plainIds[i]);
    for (let i = 0; i < withNote.length; i++) await build(withNote[i], noteFolderIds[i]);
  };
  await build(plan.root, rootId);

  // 3. Write each note's body, uploading the attachments it uses (each file once).
  const noteIndex = new Map(plan.notes.map((note, i) => [note, i] as const));
  const fileIndex = new Map(plan.attachments.map((file, i) => [file, i] as const));
  const indexOf = (kind: "note" | "file", item: PlanNote | ImportSource) =>
    kind === "note" ? noteIndex.get(item as PlanNote)! : fileIndex.get(item as ImportSource)!;
  const uploads = new Map<number, Promise<{ url: string; name: string } | undefined>>();
  let links = 0;
  let unresolved = 0;

  for (const note of plan.notes) {
    const pageId = pageIds.get(note);
    const page = info.get(note);
    if (!pageId || !page) continue;
    onProgress({ done, total, current: note.path });
    try {
      const prepared = prepareNote(page.body, note, resolver, indexOf);
      unresolved += prepared.unresolved;
      for (const i of prepared.files) {
        if (uploads.has(i)) continue;
        const file = plan.attachments[i];
        uploads.set(
          i,
          (async () => {
            if (file.size > MAX_ATTACHMENT_BYTES) {
              failures.push({ path: file.path, message: "Skipped: attachments over 50 MB are not copied." });
              return undefined;
            }
            try {
              return await deps.saveAsset(pageId, baseName(file.path), await file.base64());
            } catch (error) {
              failures.push({ path: file.path, message: `Attachment not copied: ${message(error)}` });
              return undefined;
            }
          })(),
        );
      }
      const assets = new Map<number, { url: string; name: string } | undefined>();
      for (const i of prepared.files) assets.set(i, await uploads.get(i));
      const blocks = finishBlocks(deps.markdownToBlocks(prepared.markdown), {
        pageId: (i) => {
          const target = plan.notes[i];
          return target ? pageIds.get(target) : undefined;
        },
        asset: (i) => assets.get(i),
      });
      links += prepared.links.filter((i) => pageIds.has(plan.notes[i])).length;
      await deps.savePage(pageId, JSON.stringify(blocks.length ? blocks : [{ type: "paragraph", content: [], children: [] }]));
    } catch (error) {
      failures.push({ path: note.path, message: message(error) });
    }
    done++;
  }
  onProgress({ done, total, current: "" });

  let attachments = 0;
  for (const upload of uploads.values()) if (await upload) attachments++;
  return { rootId, pages: pageIds.size, folders, links, attachments, unresolved, failures };
}

/** Wraps browser File objects (from a folder or multi-file picker). */
export function sourcesFromFiles(files: Iterable<File>): ImportSource[] {
  return [...files].map((file) => ({
    path: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
    size: file.size,
    text: () => file.text(),
    base64: () =>
      new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
        reader.onerror = () => reject(reader.error ?? new Error("Could not read the file"));
        reader.readAsDataURL(file);
      }),
  }));
}
