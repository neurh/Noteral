/**
 * The chat's sandbox: a private folder per chat (<data>/ai/sandboxes/<chatId>) that the
 * assistant and the user work in. sandbox.run has two shells:
 * - "builtin": commands implemented in Go (ls, cat, grep, unzip, tar, csv2json…) on a
 *   confined root, so nothing outside the folder can be read or changed. No approval.
 * - "system": the user's real shell with the folder as working directory — installed
 *   programs, the network, package installs into the folder. Confined by bubblewrap
 *   (Linux) or sandbox-exec (macOS) where available; the user approves each command.
 * The user's attachments are copied in; files the assistant makes there can be handed over
 * with assistant.showFiles.
 */
import { Events } from "@wailsio/runtime";
import { AppService } from "../../bindings/noteral/internal/service";
import type { SandboxFile, SandboxListing, SandboxOutput, SandboxShellInfo } from "../../bindings/noteral/internal/service/models";
import type { ArchiveEntry, Entry, Result } from "../../bindings/noteral/internal/sandbox/models";
import type { Attachment, ShellAccess, ToolDef, ToolPart } from "./types";

export type { ArchiveEntry, Entry as SandboxEntry, Result as SandboxResult, SandboxFile, SandboxListing, SandboxShellInfo };

/** Which shell a sandbox.run call uses. */
export type ShellChoice = "system" | "builtin";

export const SANDBOX_RUN_TOOL = "sandbox.run";
export const SANDBOX_WRITE_TOOL = "sandbox.write";

export function isSandboxTool(name: string): boolean {
  return name === SANDBOX_RUN_TOOL || name === SANDBOX_WRITE_TOOL;
}

export const sandboxApi = {
  list: (chatId: string) => AppService.SandboxList(chatId),
  read: (chatId: string, path: string, maxBytes = 0) => AppService.SandboxRead(chatId, path, maxBytes),
  write: (chatId: string, path: string, base64: string, unique = false) => AppService.SandboxWrite(chatId, path, base64, unique),
  remove: (chatId: string, path: string) => AppService.SandboxRemove(chatId, path),
  clear: (chatId: string) => AppService.SandboxClear(chatId),
  run: (chatId: string, runId: string, command: string, stdin = "") => AppService.SandboxRun(chatId, runId, command, stdin),
  runSystem: (chatId: string, runId: string, command: string, stdin = "", timeoutSeconds = 0) =>
    AppService.SandboxRunSystem(chatId, runId, command, stdin, timeoutSeconds),
  shell: (chatId: string) => AppService.SandboxShell(chatId),
  cancel: (runId: string) => AppService.SandboxCancel(runId),
  archive: (chatId: string, path: string) => AppService.SandboxArchive(chatId, path),
  archiveRead: (chatId: string, path: string, member: string, maxBytes = 0) => AppService.SandboxArchiveRead(chatId, path, member, maxBytes),
  reveal: (chatId: string) => AppService.RevealSandbox(chatId),
  save: (chatId: string, path: string) => AppService.SaveSandboxFile(chatId, path),
  saveDownload: (filename: string, base64: string) => AppService.SaveDownload(filename, base64),
  saveZip: (chatId: string, zipName: string, files: { name: string; data?: string; path?: string }[]) => AppService.SaveDownloadsZip(chatId, zipName, files),
  revealSaved: (path: string) => AppService.RevealSavedFile(path),
  inlineArchive: (name: string, base64: string) => AppService.ArchiveList(name, base64),
  inlineArchiveRead: (name: string, base64: string, member: string, maxBytes = 0) => AppService.ArchiveRead(name, base64, member, maxBytes),
};

// ── change notifications ─────────────────────────────────────────────────────
// The file viewer listens so a command the assistant runs shows up at once.

type Listener = (chatId: string) => void;
const listeners = new Set<Listener>();

export function onSandboxChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function sandboxChanged(chatId: string) {
  for (const listener of listeners) listener(chatId);
}

// ── tools ────────────────────────────────────────────────────────────────────

const COMMAND_LIST =
  "ls, tree, cat, read, head, tail, wc, grep, find, sort, uniq, cut, tr, replace, diff, echo, write, append, tee, touch, mkdir, cp, mv, rm, rmdir, stat, du, file, zip, unzip, tar, gzip, gunzip, csv2json, json2csv, json (jq-style paths), base64, xxd, sha256sum, md5sum, seq, cd, pwd, help";

/** What "Always in this chat" allows: the tool, or every system-shell command for sandbox.run on the real shell. */
export const SYSTEM_SHELL_KEY = "sandbox.run:system";

export function approvalKey(call: Pick<ToolPart, "name" | "sandbox">): string {
  return call.name === SANDBOX_RUN_TOOL && call.sandbox?.shell === "system" ? SYSTEM_SHELL_KEY : call.name;
}

/** Whether a system-shell command waits for the user: always, unless settings or "Always in this chat" allow it. */
export function gatesSystemRun(access: ShellAccess | undefined, allowed: readonly string[]): boolean {
  return access !== "always" && !allowed.includes(SYSTEM_SHELL_KEY);
}

/** Whether sandbox.run may use the system shell at all. */
export function systemShellOn(shell: SandboxShellInfo | null | undefined, access: ShellAccess | undefined): shell is SandboxShellInfo {
  return Boolean(shell?.available) && access !== "off";
}

/** The shell a sandbox.run call runs on: the system shell unless it asked for builtin or can't have it. */
export function resolveShell(args: Record<string, unknown>, shell: SandboxShellInfo | null | undefined, access: ShellAccess | undefined): ShellChoice {
  return systemShellOn(shell, access) && args.shell !== "builtin" ? "system" : "builtin";
}

/** What the model is told about the system shell's confinement and what to do about installs. */
function systemShellText(shell: SandboxShellInfo, access: ShellAccess | undefined): string {
  const where = shell.os === "windows" ? "PowerShell (or cmd)" : shell.shell;
  return [
    `\`shell: "system"\` (the default) runs the line in the user's real shell (${where} on ${shell.os}) with the folder as the working directory: installed programs work (python3, node, git, curl, ffmpeg… whatever is installed), and the network is on, so you can download files, clone repositories and install packages.`,
    `Confinement: ${shell.note}.`,
    shell.confined
      ? "System-wide installs (sudo, apt, brew, global npm/pip) can't work here and must not be tried."
      : "Never change anything outside the folder and never use sudo or system-wide installs.",
    "HOME and TMPDIR point inside the folder (.home/ and .tmp/), so install into the folder instead: `python3 -m venv .venv && .venv/bin/pip install pandas`, `pip install --target lib pkg`, `npm install pkg` (local node_modules), `go install`, or download a release binary into bin/.",
    "Commands are non-interactive (no terminal, no prompts): pass -y / --yes / --no-input flags. Each call is a fresh shell: `cd` and variables don't carry over, so chain with && in one call. Default timeout 10 minutes; set `timeout` (seconds, up to 3600) for long installs or builds.",
    access === "always"
      ? "The user lets system commands run without asking."
      : "The user approves every system command before it runs, so prefer one well-formed command over many small ones, and say what it is for.",
  ].join(" ");
}

export function sandboxRunToolDef(shell?: SandboxShellInfo | null, access?: ShellAccess): ToolDef {
  const system = systemShellOn(shell, access);
  const builtin = [
    `\`shell: "builtin"\` runs only built-in commands (${COMMAND_LIST}), implemented in the app: nothing outside the folder can be read or written, there is no network, and no approval is needed. Run \`help\` or \`help CMD\` for usage.`,
    "The built-in shell supports | pipes, && || ; chains, > >> < redirects, quotes and * ? [] globs.",
  ].join(" ");
  return {
    wireName: "sandbox__run",
    method: SANDBOX_RUN_TOOL,
    description: [
      "Run a command line in this chat's sandbox folder — a private scratch folder where the user's attached files are copied (under uploads/) and where you can make files. Paths are relative to the folder.",
      system ? systemShellText(shell, access) : "",
      system
        ? `${builtin} Prefer it for quick looks at files (ls, cat, grep, unzip -l, csv2json): it is instant and needs no approval.`
        : `Only the built-in shell is available here (no system shell, no network). ${builtin.replace('`shell: "builtin"` runs', "It runs")}`,
      "Typical: `unzip -l uploads/site.zip`, `unzip uploads/site.zip -d site && tree site`, `grep -rn TODO site`, `csv2json data.csv > data.json`, `zip out.zip results`.",
      "Use `stdin` to pass long text to the first command (e.g. command `write notes/plan.md` with the text in stdin) instead of quoting it.",
      "Output is capped (about 48 KB: head and tail kept); narrow it with head, tail or grep. To hand a file to the user, call assistant.showFiles with its `path`.",
    ]
      .filter(Boolean)
      .join(" "),
    parameters: {
      type: "object",
      properties: {
        command: { type: "string", description: "The command line, e.g. “unzip -l uploads/archive.zip”.", maxLength: 8000 },
        stdin: { type: "string", description: "Optional input for the first command." },
        ...(system
          ? {
              shell: { type: "string", enum: ["system", "builtin"], description: "system (default): the user's real shell, with approval. builtin: the app's built-in commands, no approval." },
              timeout: { type: "number", description: "System shell only: seconds before the command is stopped (default 600, at most 3600)." },
            }
          : {}),
      },
      required: ["command"],
    },
  };
}

export function sandboxWriteToolDef(): ToolDef {
  return {
    wireName: "sandbox__write",
    method: SANDBOX_WRITE_TOOL,
    description:
      "Create or replace a file in this chat's sandbox folder (parent folders are made). Text goes in `content`; binary files as base64 with encoding \"base64\". Use it for files longer than a line; then work on them with sandbox.run or hand them over with assistant.showFiles.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path inside the sandbox, e.g. “out/report.csv”.", maxLength: 400 },
        content: { type: "string", description: "The whole file." },
        encoding: { type: "string", enum: ["text", "base64"], description: "Default text." },
      },
      required: ["path", "content"],
    },
  };
}

/** UTF-8 text → base64. */
export function textToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export function base64ToBytes(data: string): Uint8Array {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** What the model sees of a run. */
export function runResultText(result: Result): string {
  return JSON.stringify({
    exitCode: result.exitCode,
    output: result.output,
    ...(result.truncated ? { truncated: true } : {}),
    ...(result.changed?.length ? { changed: result.changed } : {}),
    ...(result.shell === "system" ? { shell: "system", confinement: result.confinement || (result.confined ? "confined" : "not confined") } : {}),
  });
}

export interface ParsedRun {
  exitCode: number;
  output: string;
  truncated: boolean;
  changed: string[];
  shell?: ShellChoice;
  confinement?: string;
}

/** Parses a stored sandbox.run result for display. */
export function parseRunResult(raw: string | undefined): ParsedRun | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    if (typeof value.exitCode !== "number") return null;
    return {
      exitCode: value.exitCode,
      output: typeof value.output === "string" ? value.output : "",
      truncated: value.truncated === true,
      changed: Array.isArray(value.changed) ? value.changed.filter((item): item is string => typeof item === "string") : [],
      ...(value.shell === "system" ? { shell: "system" as const, confinement: typeof value.confinement === "string" ? value.confinement : undefined } : {}),
    };
  } catch {
    return null;
  }
}

// ── live output ──────────────────────────────────────────────────────────────
// A system run streams its output as "sandbox:output" events keyed by run id (the
// tool call's id); the timeline shows it while the command runs.

const LIVE_LIMIT = 512 * 1024;
const liveOutput = new Map<string, string>();
const liveListeners = new Set<() => void>();
let liveSubscribed = false;

function listenLive() {
  if (liveSubscribed) return;
  liveSubscribed = true;
  try {
    Events.On("sandbox:output", (event: { data: SandboxOutput }) => {
      const chunk = event.data;
      if (!chunk?.runId || !liveOutput.has(chunk.runId)) return;
      let text = (liveOutput.get(chunk.runId) ?? "") + chunk.data;
      if (chunk.clipped) text += "\n… (more output arrives when the command ends)\n";
      liveOutput.set(chunk.runId, text.length > LIVE_LIMIT ? text.slice(-LIVE_LIMIT) : text);
      for (const listener of liveListeners) listener();
    });
  } catch {
    liveSubscribed = false;
  }
}

/** What a running system command printed so far, or undefined. */
export function liveOutputOf(runId: string): string | undefined {
  return liveOutput.get(runId);
}

export function onLiveOutput(listener: () => void): () => void {
  liveListeners.add(listener);
  return () => liveListeners.delete(listener);
}

const runningByChat = new Map<string, Set<string>>();

/** Stops the chat's running commands (when the user stops the reply). */
export function cancelSandboxRuns(chatId: string) {
  for (const runId of runningByChat.get(chatId) ?? []) void sandboxApi.cancel(runId).catch(() => undefined);
}

/** Runs sandbox.run or sandbox.write for the model. The caller picks the shell (and asked the user for system runs). */
export async function runSandboxTool(chatId: string, callId: string, name: string, args: Record<string, unknown>, shell: ShellChoice = "builtin"): Promise<string> {
  if (name === SANDBOX_RUN_TOOL) {
    const command = typeof args.command === "string" ? args.command.trim() : "";
    if (!command) throw new Error("Pass the command line in `command`.");
    const stdin = typeof args.stdin === "string" ? args.stdin : "";
    const running = runningByChat.get(chatId) ?? new Set<string>();
    runningByChat.set(chatId, running.add(callId));
    try {
      let result: Result;
      if (shell === "system") {
        listenLive();
        liveOutput.set(callId, "");
        const timeout = typeof args.timeout === "number" && Number.isFinite(args.timeout) ? Math.max(1, Math.min(3600, Math.round(args.timeout))) : 0;
        result = await sandboxApi.runSystem(chatId, callId, command, stdin, timeout);
      } else {
        result = await sandboxApi.run(chatId, callId, command, stdin);
      }
      if (result.changed?.length) sandboxChanged(chatId);
      return runResultText(result);
    } finally {
      running.delete(callId);
      if (liveOutput.delete(callId)) for (const listener of liveListeners) listener();
    }
  }
  const path = typeof args.path === "string" ? args.path.trim() : "";
  if (!path) throw new Error("Pass the file's path in `path`.");
  if (typeof args.content !== "string") throw new Error("Pass the file's content in `content`.");
  const base64 = args.encoding === "base64" ? args.content.replace(/\s+/g, "") : textToBase64(args.content);
  if (args.encoding === "base64" && !/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) throw new Error("content isn't valid base64.");
  const entry = await sandboxApi.write(chatId, path, base64);
  sandboxChanged(chatId);
  return JSON.stringify({ wrote: entry.path, bytes: entry.size });
}

/** Where an attachment is copied in the sandbox. */
export function uploadPath(name: string): string {
  const base = name.split(/[\\/]/).pop() || "file";
  // eslint-disable-next-line no-control-regex
  return `uploads/${base.replace(/[\u0000-\u001f<>:"|?*]/g, "_").replace(/^\.+/, "_").slice(0, 160)}`;
}

/**
 * Copies a message's attachments into the chat's sandbox (uploads/…) so the assistant's
 * commands can open them. "file" attachments keep only their sandbox path: their data isn't
 * sent to the model, nor stored in the chat.
 */
export async function copyAttachments(chatId: string, files: Attachment[]): Promise<{ files: Attachment[]; failed: string[] }> {
  const failed: string[] = [];
  const out: Attachment[] = [];
  for (const file of files) {
    let sandboxPath: string | undefined;
    if (file.data) {
      try {
        const entry = await sandboxApi.write(chatId, uploadPath(file.name), file.kind === "text" ? textToBase64(file.data) : file.data, true);
        sandboxPath = entry.path;
      } catch (error) {
        failed.push(`${file.name}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    out.push({ ...file, ...(sandboxPath ? { sandboxPath } : {}), ...(file.kind === "file" ? { data: "" } : {}) });
  }
  if (out.some((file) => file.sandboxPath)) sandboxChanged(chatId);
  return { files: out, failed };
}
