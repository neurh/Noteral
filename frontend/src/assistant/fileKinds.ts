/**
 * What kind of file something is, and the pure helpers the file viewer's previewers use:
 * CSV parsing, hex dumps, text detection, file sizes. No React here, so it's easy to test.
 */

export type FileKind = "markdown" | "code" | "text" | "image" | "svg" | "csv" | "json" | "archive" | "pdf" | "audio" | "video" | "html" | "binary";

const IMAGE = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "avif"]);
const AUDIO = new Set(["mp3", "wav", "ogg", "oga", "m4a", "flac", "aac", "opus"]);
const VIDEO = new Set(["mp4", "webm", "ogv", "mov", "m4v"]);
const ARCHIVE = new Set(["zip", "tar", "tgz", "gz", "jar", "epub", "docx", "xlsx", "pptx", "odt"]);
const TEXT = new Set(["txt", "log", "ini", "cfg", "conf", "env", "gitignore", "editorconfig", "csv", "tsv", "license", "text", "rst", "tex", "srt", "vtt"]);

/** File extension → shiki grammar (only grammars the app loads: see CODE_GRAMMARS). */
const LANG: Record<string, string> = {
  sh: "bash",
  bash: "bash",
  zsh: "bash",
  c: "c",
  h: "c",
  cc: "cpp",
  cpp: "cpp",
  hpp: "cpp",
  cs: "csharp",
  css: "css",
  diff: "diff",
  patch: "diff",
  dockerfile: "dockerfile",
  go: "go",
  graphql: "graphql",
  gql: "graphql",
  html: "html",
  htm: "html",
  java: "java",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  json: "json",
  jsonc: "json",
  jsx: "jsx",
  kt: "kotlin",
  kts: "kotlin",
  lua: "lua",
  md: "markdown",
  markdown: "markdown",
  php: "php",
  ps1: "powershell",
  py: "python",
  rb: "ruby",
  rs: "rust",
  scss: "scss",
  sql: "sql",
  swift: "swift",
  toml: "toml",
  tsx: "tsx",
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  xml: "xml",
  svg: "xml",
  plist: "xml",
  yaml: "yaml",
  yml: "yaml",
};

export function extOfName(name: string): string {
  const base = name.split("/").pop() ?? name;
  if (/^dockerfile$/i.test(base)) return "dockerfile";
  if (/\.tar\.gz$/i.test(base)) return "tgz";
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : dot === 0 ? base.slice(1).toLowerCase() : "";
}

/** The shiki grammar for a file name, or "" for plain text. */
export function languageOf(name: string): string {
  return LANG[extOfName(name)] ?? "";
}

/** How a file is previewed. `bytes` (the start of the file) settles unknown extensions. */
export function kindOf(name: string, mime = "", bytes?: Uint8Array): FileKind {
  const ext = extOfName(name);
  if (ext === "md" || ext === "markdown" || mime === "text/markdown") return "markdown";
  if (ext === "svg" || mime === "image/svg+xml") return "svg";
  if (IMAGE.has(ext) || (mime.startsWith("image/") && mime !== "image/svg+xml")) return "image";
  if (ext === "csv" || ext === "tsv" || mime === "text/csv" || mime === "text/tab-separated-values") return "csv";
  if (ext === "json" || ext === "geojson" || mime === "application/json") return "json";
  if (ext === "html" || ext === "htm" || mime === "text/html") return "html";
  if (ext === "pdf" || mime === "application/pdf") return "pdf";
  if (AUDIO.has(ext) || mime.startsWith("audio/")) return "audio";
  if (VIDEO.has(ext) || mime.startsWith("video/")) return "video";
  if (ARCHIVE.has(ext) || mime === "application/zip" || mime === "application/x-tar" || mime === "application/gzip") return "archive";
  if (LANG[ext]) return "code";
  if (TEXT.has(ext) || mime.startsWith("text/")) return "text";
  if (bytes) return looksLikeText(bytes) ? "text" : "binary";
  return ext ? "binary" : "text";
}

/** Whether the bytes read as UTF-8 text (no NULs, few control characters). */
export function looksLikeText(bytes: Uint8Array): boolean {
  const sample = bytes.subarray(0, 8192);
  if (!sample.length) return true;
  let control = 0;
  for (const byte of sample) {
    if (byte === 0) return false;
    if (byte < 9 || (byte > 13 && byte < 32)) control++;
  }
  if (control / sample.length > 0.02) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(sample.length < bytes.length ? trimPartialUtf8(sample) : sample);
    return true;
  } catch {
    return false;
  }
}

/** Drops a UTF-8 sequence cut off at the end of a sample. */
function trimPartialUtf8(bytes: Uint8Array): Uint8Array {
  let end = bytes.length;
  for (let back = 1; back <= 3 && end - back >= 0; back++) {
    const byte = bytes[end - back];
    if ((byte & 0xc0) === 0x80) continue;
    if (byte >= 0xc0) end -= back;
    break;
  }
  return bytes.subarray(0, end);
}

export function formatBytes(bytes: number): string {
  if (bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

/** A short human label for a kind, for the footer and cards. */
export function kindLabel(kind: FileKind, name: string): string {
  const ext = extOfName(name).toUpperCase();
  switch (kind) {
    case "markdown":
      return "Markdown";
    case "csv":
      return ext === "TSV" ? "TSV table" : "CSV table";
    case "json":
      return "JSON";
    case "html":
      return "HTML";
    case "pdf":
      return "PDF";
    case "svg":
      return "SVG image";
    case "image":
      return `${ext || "Image"} image`;
    case "archive":
      return `${ext || "Archive"} archive`;
    case "audio":
      return `${ext || "Audio"} audio`;
    case "video":
      return `${ext || "Video"} video`;
    case "code":
      return ext || "Code";
    case "text":
      return ext ? `${ext} text` : "Text";
    default:
      return ext ? `${ext} file` : "Binary file";
  }
}

// ── CSV ─────────────────────────────────────────────────────────────────────

/** Parses CSV (RFC 4180 quoting) or TSV into rows, stopping after maxRows. */
export function parseDelimited(text: string, delimiter: string, maxRows = Infinity): { rows: string[][]; more: boolean } {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let index = 0;
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  while (index < source.length) {
    const char = source[index];
    if (quoted) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          field += '"';
          index += 2;
          continue;
        }
        quoted = false;
      } else field += char;
      index++;
      continue;
    }
    if (char === '"' && field === "") {
      quoted = true;
    } else if (char === delimiter) {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
      if (char === "\r" && source[index + 1] === "\n") index++;
      if (rows.length >= maxRows) return { rows, more: index + 1 < source.length };
    } else field += char;
    index++;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return { rows, more: false };
}

/** The delimiter to use: tab for .tsv, else whichever of , ; tab is most common in the first line. */
export function delimiterFor(name: string, text: string): string {
  if (extOfName(name) === "tsv") return "\t";
  const newline = text.indexOf("\n");
  const first = text.slice(0, newline > 0 ? newline : 2000);
  const counts = [",", ";", "\t"].map((char) => [char, first.split(char).length - 1] as const);
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : ",";
}

// ── hex ─────────────────────────────────────────────────────────────────────

/** Classic hex dump lines: offset, 16 bytes in hex, then the printable characters. */
export function hexLines(bytes: Uint8Array, offset = 0, maxBytes = 64 * 1024): string[] {
  const lines: string[] = [];
  const end = Math.min(bytes.length, maxBytes);
  for (let at = 0; at < end; at += 16) {
    const chunk = bytes.subarray(at, Math.min(at + 16, end));
    let hex = "";
    let ascii = "";
    for (let i = 0; i < 16; i++) {
      if (i < chunk.length) {
        hex += chunk[i].toString(16).padStart(2, "0") + " ";
        ascii += chunk[i] >= 32 && chunk[i] < 127 ? String.fromCharCode(chunk[i]) : ".";
      } else hex += "   ";
      if (i === 7) hex += " ";
    }
    lines.push(`${(offset + at).toString(16).padStart(8, "0")}  ${hex} ${ascii}`);
  }
  return lines;
}

// ── search ──────────────────────────────────────────────────────────────────

/** Every [start, end) match of query in text (case-insensitive), capped. */
export function findMatches(text: string, query: string, max = 5000): [number, number][] {
  if (!query) return [];
  const haystack = text.toLowerCase();
  const needle = query.toLowerCase();
  const out: [number, number][] = [];
  for (let at = haystack.indexOf(needle); at >= 0 && out.length < max; at = haystack.indexOf(needle, at + needle.length)) out.push([at, at + needle.length]);
  return out;
}

// ── tree ────────────────────────────────────────────────────────────────────

export interface TreeNode {
  name: string;
  path: string;
  dir: boolean;
  size: number;
  children: TreeNode[];
}

/** Builds a sorted tree (folders first) from flat slash paths. Missing parent folders are made up. */
export function buildTree(entries: { path: string; dir: boolean; size: number }[]): TreeNode[] {
  const root: TreeNode = { name: "", path: "", dir: true, size: 0, children: [] };
  const byPath = new Map<string, TreeNode>([["", root]]);
  const ensure = (path: string): TreeNode => {
    const known = byPath.get(path);
    if (known) return known;
    const slash = path.lastIndexOf("/");
    const parent = ensure(slash < 0 ? "" : path.slice(0, slash));
    const node: TreeNode = { name: path.slice(slash + 1), path, dir: true, size: 0, children: [] };
    parent.children.push(node);
    byPath.set(path, node);
    return node;
  };
  for (const entry of entries) {
    const path = entry.path.replace(/^\.?\/+/, "").replace(/\/+$/, "");
    if (!path) continue;
    if (entry.dir) ensure(path);
    else {
      const slash = path.lastIndexOf("/");
      const parent = ensure(slash < 0 ? "" : path.slice(0, slash));
      if (byPath.has(path)) continue;
      const node: TreeNode = { name: path.slice(slash + 1), path, dir: false, size: entry.size, children: [] };
      parent.children.push(node);
      byPath.set(path, node);
    }
  }
  const sort = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }) : a.dir ? -1 : 1));
    for (const node of nodes) {
      sort(node.children);
      if (node.dir) node.size = node.children.reduce((sum, child) => sum + child.size, 0);
    }
  };
  sort(root.children);
  return root.children;
}

/**
 * The page may not load anything: in a srcdoc frame relative URLs resolve against the app,
 * so a stylesheet or image link would fetch Noteral's own files (or anything online).
 */
const FRAME_CSP = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; media-src data: blob:; font-src data:; style-src 'unsafe-inline' data:; script-src 'unsafe-inline'">`;

export function lockedHtml(html: string): string {
  const head = /<head(\s[^>]*)?>/i.exec(html);
  if (head) return html.slice(0, head.index + head[0].length) + FRAME_CSP + html.slice(head.index + head[0].length);
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
  return doctype ? doctype[0] + FRAME_CSP + html.slice(doctype[0].length) : FRAME_CSP + html;
}
