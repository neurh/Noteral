/**
 * Assistant-only tools that aren't app API methods:
 *  - assistant.switchMode asks the user to move the chat to another mode (Ask → Edit,
 *    Edit → Creator, …). The user approves it like any change; the new mode's tools are
 *    available from the model's next call.
 *  - assistant.showFiles hands the user files the assistant made (a CSV, a script, an
 *    SVG, a JSON export…) as cards in the reply, each with a preview and a Download button.
 *    A file is either inline (`content`) or a path in the chat's sandbox folder (`path`),
 *    so big or generated files (an unzip result, a built zip) never pass through the model.
 */
import { MODES } from "./tools";
import type { AssistantMode, ToolDef, ToolPart } from "./types";

export const SWITCH_MODE_TOOL = "assistant.switchMode";
export const SHOW_FILES_TOOL = "assistant.showFiles";

/** Largest file the assistant may hand over (decoded bytes). */
export const SHOWN_FILE_LIMIT = 8 * 1024 * 1024;
export const SHOWN_FILES_MAX = 10;

const MODE_IDS = MODES.map((mode) => mode.id);

export function isBuiltin(name: string): boolean {
  return name === SWITCH_MODE_TOOL || name === SHOW_FILES_TOOL;
}

export function switchModeToolDef(current: AssistantMode): ToolDef {
  const others = MODES.filter((mode) => mode.id !== current);
  return {
    wireName: "assistant__switchMode",
    method: SWITCH_MODE_TOOL,
    description: [
      `Ask the user to switch this chat to another mode. You are in ${labelOf(current)} mode.`,
      `Modes: ${MODES.map((mode) => `${mode.label} — ${mode.summary}`).join("; ")}.`,
      "Call it when the user wants something your current mode can't do (for example editing a page from Ask mode, or making a plugin from Edit mode) instead of telling them to switch by hand.",
      "The user sees an approval card with your reason. If they approve, the new mode's tools are available from your next call; continue the task. If they decline, carry on within the current mode.",
      "Don't call it for things the current mode already allows, and never call it twice in a row for the same mode.",
    ].join(" "),
    parameters: {
      type: "object",
      properties: {
        mode: { type: "string", enum: others.map((mode) => mode.id), description: "The mode to switch to." },
        reason: { type: "string", description: "One short sentence the user reads: what you will do in that mode, e.g. “To add the summary to this page.”", maxLength: 300 },
      },
      required: ["mode", "reason"],
    },
  };
}

export function showFilesToolDef(): ToolDef {
  return {
    wireName: "assistant__showFiles",
    method: SHOW_FILES_TOOL,
    description: [
      "Give the user one or more files: each appears in your reply as a card with a preview and a Download button that saves it where they choose.",
      "Use it whenever the user asks for a file (export, script, data, config, SVG, CSV, Markdown, JSON, HTML, …) or when a result is better kept as a file than pasted into chat.",
      "Text files: put the full text in `content`. Binary files (PNG, PDF, ZIP…): base64 in `content` with encoding \"base64\".",
      "A file (or folder, saved as a zip) already in the sandbox folder: pass its `path` instead of `content` — prefer this for anything you made with sandbox.run, and for big files.",
      "Don't repeat the file's content in your reply; mention what each file is.",
    ].join(" "),
    parameters: {
      type: "object",
      properties: {
        files: {
          type: "array",
          minItems: 1,
          maxItems: SHOWN_FILES_MAX,
          items: {
            type: "object",
            properties: {
              name: { type: "string", description: "File name with extension, e.g. “report.csv”.", maxLength: 120 },
              content: { type: "string", description: "The whole file: text, or base64 when encoding is base64. Leave out when passing `path`." },
              path: { type: "string", description: "A file or folder in the sandbox folder, e.g. “out/report.zip”, instead of `content`. `name` defaults to its file name.", maxLength: 400 },
              encoding: { type: "string", enum: ["text", "base64"], description: "Default text." },
              mimeType: { type: "string", description: "Optional, e.g. text/csv or image/png. Guessed from the name when left out." },
              description: { type: "string", description: "Optional one-line note shown under the name.", maxLength: 200 },
            },
            required: [],
          },
        },
      },
      required: ["files"],
    },
  };
}

function labelOf(mode: string): string {
  return MODES.find((item) => item.id === mode)?.label ?? mode;
}

export function parseMode(value: unknown): AssistantMode | null {
  return typeof value === "string" && (MODE_IDS as string[]).includes(value) ? (value as AssistantMode) : null;
}

// ── shown files ─────────────────────────────────────────────────────────────

export interface ShownFile {
  name: string;
  /** Inline content (empty for sandbox files). */
  content: string;
  /** Sandbox path, when the file lives in the chat's sandbox folder. */
  path?: string;
  /** A sandbox folder (downloads as a zip). */
  folder?: boolean;
  encoding: "text" | "base64";
  mimeType: string;
  description?: string;
  /** Decoded size in bytes (for sandbox files, as reported when the call ran; -1 unknown). */
  size: number;
}

const MIME: Record<string, string> = {
  txt: "text/plain",
  md: "text/markdown",
  markdown: "text/markdown",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  json: "application/json",
  html: "text/html",
  htm: "text/html",
  css: "text/css",
  js: "text/javascript",
  mjs: "text/javascript",
  ts: "text/typescript",
  tsx: "text/typescript",
  py: "text/x-python",
  go: "text/x-go",
  sh: "text/x-shellscript",
  xml: "application/xml",
  yaml: "application/yaml",
  yml: "application/yaml",
  toml: "application/toml",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  pdf: "application/pdf",
  zip: "application/zip",
};

export function extOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

/** Strips path separators and characters file systems reject. */
export function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  // eslint-disable-next-line no-control-regex
  const clean = base.replace(/[\u0000-\u001f<>:"|?*]/g, "").replace(/^\.+/, "").trim().slice(0, 120);
  return clean || "file.txt";
}

function base64Size(data: string): number {
  const clean = data.replace(/\s+/g, "");
  const padding = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((clean.length * 3) / 4) - padding);
}

/** Validates the arguments of assistant.showFiles; throws a message the model can act on. */
export function parseShownFiles(args: Record<string, unknown>): ShownFile[] {
  const list = Array.isArray(args.files) ? args.files : [];
  if (!list.length) throw new Error("Pass at least one file in `files`.");
  if (list.length > SHOWN_FILES_MAX) throw new Error(`At most ${SHOWN_FILES_MAX} files per call.`);
  return list.map((raw, index) => {
    const item = (raw ?? {}) as Record<string, unknown>;
    const description = typeof item.description === "string" && item.description.trim() ? item.description.trim().slice(0, 200) : undefined;
    const path = typeof item.path === "string" ? item.path.trim().replace(/^\.?\/+/, "") : "";
    if (path && typeof item.content !== "string") {
      if (path.split(/[\\/]/).includes("..") || /^[a-z]:/i.test(path)) throw new Error(`files[${index}]: path must be inside the sandbox folder, like “out/report.csv”.`);
      const name = safeFileName(typeof item.name === "string" && item.name.trim() ? item.name : path.split("/").filter(Boolean).pop() ?? "file");
      const mimeType = typeof item.mimeType === "string" && /^[\w.+-]+\/[\w.+-]+$/.test(item.mimeType) ? item.mimeType : MIME[extOf(name)] ?? "application/octet-stream";
      return { name, content: "", path, encoding: "base64" as const, mimeType, size: -1, ...(description ? { description } : {}) };
    }
    if (typeof item.name !== "string" || !item.name.trim()) throw new Error(`files[${index}]: name is required.`);
    if (typeof item.content !== "string") throw new Error(`files[${index}]: pass the file's \`content\`, or the \`path\` of a file in the sandbox folder.`);
    const name = safeFileName(item.name);
    const encoding = item.encoding === "base64" ? "base64" : "text";
    if (encoding === "base64" && !/^[A-Za-z0-9+/=\s]*$/.test(item.content)) throw new Error(`files[${index}]: content isn't valid base64.`);
    const size = encoding === "base64" ? base64Size(item.content) : new TextEncoder().encode(item.content).length;
    if (size > SHOWN_FILE_LIMIT) throw new Error(`files[${index}]: ${name} is larger than ${SHOWN_FILE_LIMIT / 1024 / 1024} MB. Write it to the sandbox folder and pass its \`path\` instead.`);
    const mimeType = typeof item.mimeType === "string" && /^[\w.+-]+\/[\w.+-]+$/.test(item.mimeType) ? item.mimeType : MIME[extOf(name)] ?? (encoding === "text" ? "text/plain" : "application/octet-stream");
    return { name, content: item.content, encoding, mimeType, size, ...(description ? { description } : {}) };
  });
}

/** Files of a finished assistant.showFiles call (nothing for failed or other calls). */
export function shownFilesOf(tool: ToolPart): ShownFile[] {
  if (tool.name !== SHOW_FILES_TOOL || tool.status !== "done") return [];
  let files: ShownFile[];
  try {
    files = parseShownFiles(tool.args ?? {});
  } catch {
    return [];
  }
  // Sandbox files: the size (and whether it's a folder) was checked when the call ran.
  const reported = resultEntries(tool.result);
  return files.map((file, index) => {
    const seen = reported[index];
    if (!file.path || !seen) return file;
    return { ...file, size: typeof seen.bytes === "number" ? seen.bytes : file.size, ...(seen.folder ? { folder: true } : {}) };
  });
}

function resultEntries(raw: string | undefined): { bytes?: number; folder?: boolean }[] {
  if (!raw) return [];
  try {
    const value = JSON.parse(raw) as { shown?: unknown };
    return Array.isArray(value.shown) ? (value.shown as { bytes?: number; folder?: boolean }[]) : [];
  } catch {
    return [];
  }
}

/** Sandbox details of a path-backed file, looked up when the call runs. */
export interface SandboxStat {
  size: number;
  dir: boolean;
}

/** What the model gets back from assistant.showFiles. */
export function showFilesResult(files: ShownFile[], stats: (SandboxStat | undefined)[] = []): string {
  return JSON.stringify({
    shown: files.map((file, index) => {
      const stat = stats[index];
      return { name: file.name, bytes: stat ? stat.size : file.size, ...(file.path ? { path: file.path } : {}), ...(stat?.dir ? { folder: true } : {}) };
    }),
    note: "The user sees these as download cards in your reply. Don't paste their content again.",
  });
}
