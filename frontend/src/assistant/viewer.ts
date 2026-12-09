/**
 * The file viewer's documents and state: files the assistant handed over (inline or in the
 * sandbox), sandbox files, and members of archives — loaded, downloaded and zipped the same way.
 */
import { create } from "zustand";
import { base64ToBytes, sandboxApi, textToBase64 } from "./sandbox";
import type { ArchiveEntry } from "./sandbox";
import type { ShownFile } from "./builtins";

export type ViewerSource = { kind: "inline"; file: ShownFile } | { kind: "sandbox"; path: string } | { kind: "member"; archive: ViewerDoc; member: string };

export interface ViewerDoc {
  key: string;
  name: string;
  /** Where it lives, for the footer and tooltips. */
  where: string;
  size: number;
  dir?: boolean;
  mime: string;
  source: ViewerSource;
}

export interface LoadedDoc {
  bytes: Uint8Array;
  size: number;
  truncated: boolean;
  mime: string;
}

/** How much of a file the viewer reads for a preview. */
export const PREVIEW_BYTES = 8 * 1024 * 1024;

export function sandboxDoc(path: string, size: number, dir = false): ViewerDoc {
  const clean = path.replace(/^\.?\/+/, "").replace(/\/+$/, "");
  return { key: `sbx:${clean}`, name: clean.split("/").pop() || "sandbox", where: clean ? `sandbox/${clean}` : "sandbox", size, dir, mime: "", source: { kind: "sandbox", path: clean } };
}

/** A shown file as a viewer document. Sandbox-backed ones share the tree's key. */
export function shownDoc(file: ShownFile, key: string): ViewerDoc {
  if (file.path) return { ...sandboxDoc(file.path, file.size, file.folder), name: file.name || file.path.split("/").pop() || file.path };
  return { key, name: file.name, where: "this reply", size: file.size, mime: file.mimeType, source: { kind: "inline", file } };
}

export function memberDoc(archive: ViewerDoc, entry: ArchiveEntry): ViewerDoc {
  return {
    key: `${archive.key}!${entry.name}`,
    name: entry.name.split("/").filter(Boolean).pop() || entry.name,
    where: `${archive.name} › ${entry.name}`,
    size: entry.size,
    dir: entry.dir,
    mime: "",
    source: { kind: "member", archive, member: entry.name },
  };
}

function inlineBase64(file: ShownFile): string {
  return file.encoding === "base64" ? file.content.replace(/\s+/g, "") : textToBase64(file.content);
}

function inlineBytes(file: ShownFile): Uint8Array {
  return file.encoding === "base64" ? base64ToBytes(file.content.replace(/\s+/g, "")) : new TextEncoder().encode(file.content);
}

/** Reads (up to maxBytes of) a document. */
export async function loadDoc(chatId: string, doc: ViewerDoc, maxBytes = PREVIEW_BYTES): Promise<LoadedDoc> {
  const { source } = doc;
  if (source.kind === "inline") {
    const bytes = inlineBytes(source.file);
    return { bytes, size: bytes.length, truncated: false, mime: source.file.mimeType };
  }
  const file =
    source.kind === "sandbox"
      ? await sandboxApi.read(chatId, source.path, maxBytes)
      : source.archive.source.kind === "inline"
        ? await sandboxApi.inlineArchiveRead(source.archive.name, inlineBase64(source.archive.source.file), source.member, maxBytes)
        : await sandboxApi.archiveRead(chatId, (source.archive.source as { path: string }).path, source.member, maxBytes);
  return { bytes: base64ToBytes(file.data), size: file.size, truncated: file.truncated, mime: file.mime };
}

/** The members of an archive document. */
export async function listArchiveDoc(chatId: string, doc: ViewerDoc): Promise<ArchiveEntry[]> {
  const { source } = doc;
  if (source.kind === "inline") return (await sandboxApi.inlineArchive(doc.name, inlineBase64(source.file))) ?? [];
  if (source.kind === "sandbox") return (await sandboxApi.archive(chatId, source.path)) ?? [];
  // An archive inside an archive: read it whole and list that.
  const loaded = await loadDoc(chatId, doc, 0);
  return (await sandboxApi.inlineArchive(doc.name, bytesToBase64(loaded.bytes))) ?? [];
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

const NO_DIALOG = /dialogs are unavailable|not a function|undefined|not found|unknown method|404/i;

/** Browser fallback (no native save dialog): a blob download. */
function browserDownload(name: string, bytes: Uint8Array, mime: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime || "application/octet-stream" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** Saves a document, starting in the Downloads folder. Returns the saved path, "" when cancelled. */
export async function downloadDoc(chatId: string, doc: ViewerDoc): Promise<string> {
  const { source } = doc;
  try {
    if (source.kind === "sandbox") return (await sandboxApi.save(chatId, source.path)).path;
    if (source.kind === "inline") return (await sandboxApi.saveDownload(doc.name, inlineBase64(source.file))).path;
    const loaded = await loadDoc(chatId, doc, 0);
    return (await sandboxApi.saveDownload(doc.name, bytesToBase64(loaded.bytes))).path;
  } catch (error) {
    if (!NO_DIALOG.test(String(error)) || doc.dir) throw error;
    const loaded = await loadDoc(chatId, doc, 0);
    browserDownload(doc.name, loaded.bytes, loaded.mime || doc.mime);
    return doc.name;
  }
}

/** Saves several documents as one zip, starting in the Downloads folder. */
export async function downloadZip(chatId: string, zipName: string, docs: ViewerDoc[]): Promise<string> {
  const files = await Promise.all(
    docs.map(async (doc) => {
      const { source } = doc;
      if (source.kind === "sandbox") return { name: doc.name, path: source.path };
      if (source.kind === "inline") return { name: doc.name, data: inlineBase64(source.file) };
      return { name: doc.name, data: bytesToBase64((await loadDoc(chatId, doc, 0)).bytes) };
    }),
  );
  return (await sandboxApi.saveZip(chatId, zipName, files)).path;
}

/** A zip name for a set of files: the common folder, the first file's stem, or "files". */
export function zipNameFor(docs: ViewerDoc[]): string {
  const first = docs[0]?.name ?? "files";
  if (docs.length === 1) return `${first.replace(/\.[^.]+$/, "") || "files"}.zip`;
  const stems = new Set(docs.map((doc) => doc.name.replace(/\.[^.]+$/, "")));
  return stems.size === 1 ? `${[...stems][0]}.zip` : "files.zip";
}

// ── state ────────────────────────────────────────────────────────────────────

interface ViewerState {
  open: boolean;
  chatId: string;
  /** Files of the reply the viewer was opened from. */
  shown: ViewerDoc[];
  tabs: ViewerDoc[];
  active: string | null;
  openViewer: (chatId: string, options?: { shown?: ViewerDoc[]; select?: ViewerDoc }) => void;
  close: () => void;
  openTab: (doc: ViewerDoc) => void;
  closeTab: (key: string) => void;
  /** Drops tabs whose sandbox file is gone. */
  prune: (paths: Set<string>) => void;
}

const MAX_TABS = 12;

export const useFileViewer = create<ViewerState>((set, get) => ({
  open: false,
  chatId: "",
  shown: [],
  tabs: [],
  active: null,
  openViewer: (chatId, options = {}) => {
    const sameChat = get().chatId === chatId;
    const tabs = sameChat ? get().tabs : [];
    set({ open: true, chatId, shown: options.shown ?? (sameChat ? get().shown : []), tabs, active: sameChat ? get().active : null });
    const select = options.select ?? (!tabs.length ? options.shown?.find((doc) => !doc.dir) : undefined);
    if (select) get().openTab(select);
  },
  close: () => set({ open: false }),
  openTab: (doc) => {
    const { tabs } = get();
    if (tabs.some((tab) => tab.key === doc.key)) {
      set({ active: doc.key });
      return;
    }
    const next = [...tabs, doc];
    set({ tabs: next.length > MAX_TABS ? next.slice(next.length - MAX_TABS) : next, active: doc.key });
  },
  closeTab: (key) => {
    const { tabs, active } = get();
    const index = tabs.findIndex((tab) => tab.key === key);
    if (index < 0) return;
    const next = tabs.filter((tab) => tab.key !== key);
    set({ tabs: next, active: active === key ? (next[index] ?? next[index - 1] ?? null)?.key ?? null : active });
  },
  prune: (paths) => {
    const alive = (doc: ViewerDoc): boolean =>
      doc.source.kind === "inline" ? true : doc.source.kind === "sandbox" ? paths.has(doc.source.path) : alive(doc.source.archive);
    const { tabs, active } = get();
    const next = tabs.filter(alive);
    if (next.length === tabs.length) return;
    set({ tabs: next, active: next.some((tab) => tab.key === active) ? active : (next[next.length - 1]?.key ?? null) });
  },
}));
