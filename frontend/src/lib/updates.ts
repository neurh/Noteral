import { Events } from "@wailsio/runtime";
import { create } from "zustand";
import type { Status as UpdateStatus } from "../../bindings/noteral/internal/updates/models";
import { api, errorMessage } from "./api";

export type { UpdateStatus };

/** Sent by the backend on every change (internal/service/updates.go). */
export const UPDATE_STATUS_EVENT = "noteral:update-status";

/** A status the app can show before the backend has answered. */
export const IDLE_UPDATE_STATUS: UpdateStatus = {
  supported: false,
  state: "idle",
  currentVersion: "",
  install: { kind: "self", target: "" },
  canInstall: false,
  autoCheck: true,
  releasesUrl: "https://github.com/neurh/Noteral/releases",
};

type UpdateStore = {
  status: UpdateStatus;
  /** The last action the user started failed before the backend reported a state. */
  actionError: string;
  set: (status: UpdateStatus) => void;
};

export const useUpdates = create<UpdateStore>((set) => ({
  status: IDLE_UPDATE_STATUS,
  actionError: "",
  set: (status) => set({ status, actionError: "" }),
}));

function readStatus(data: unknown): UpdateStatus | null {
  const value = Array.isArray(data) ? data[0] : data;
  if (!value || typeof value !== "object" || typeof (value as UpdateStatus).state !== "string") return null;
  return value as UpdateStatus;
}

async function run(action: () => Promise<UpdateStatus | void>) {
  try {
    const status = await action();
    if (status) useUpdates.getState().set(status);
  } catch (error) {
    useUpdates.setState({ actionError: errorMessage(error) });
  }
}

export const updates = {
  check: () => run(() => api.checkForUpdates()),
  download: () => run(() => api.downloadUpdate()),
  cancel: () => run(() => api.cancelUpdateDownload()),
  restart: () => run(() => api.restartToUpdate()),
  skip: (version: string) => run(() => api.skipUpdate(version)),
  setAutoCheck: (on: boolean) => run(() => api.setAutoUpdateCheck(on)),
};

/**
 * Follows the backend's update status for the life of the app. Returns a
 * function that stops listening.
 */
export function watchUpdates(onChange?: (status: UpdateStatus, previous: UpdateStatus) => void): () => void {
  let dispose: (() => void) | undefined;
  const apply = (status: UpdateStatus) => {
    const previous = useUpdates.getState().status;
    useUpdates.getState().set(status);
    onChange?.(status, previous);
  };
  try {
    dispose = Events.On(UPDATE_STATUS_EVENT, (event: { data?: unknown }) => {
      const status = readStatus(event?.data);
      if (status) apply(status);
    });
  } catch (error) {
    console.warn("Could not subscribe to update events", error);
  }
  void api
    .getUpdateStatus()
    .then(apply)
    .catch((error) => console.warn("Could not read the update status", error));
  return () => dispose?.();
}

/** True when a newer version is waiting that the user has not skipped. */
export function hasNewVersion(status: UpdateStatus): boolean {
  const latest = status.latest;
  if (!status.supported || !latest) return false;
  if (status.state === "ready" || status.state === "downloading" || status.state === "verifying" || status.state === "restarting") return true;
  if (status.state !== "available" && !(status.state === "error" && status.errorStage !== "check")) return false;
  return latest.version !== status.skippedVersion;
}

/** "12.4 MB" */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const mb = bytes / (1024 * 1024);
  return `${mb >= 100 ? Math.round(mb) : mb.toFixed(1)} MB`;
}

/** 0–100, or null while the size is unknown. */
export function downloadPercent(status: UpdateStatus): number | null {
  const progress = status.progress;
  if (!progress || !progress.total) return null;
  return Math.max(0, Math.min(100, Math.round((progress.written / progress.total) * 100)));
}

/** "Checked 5 minutes ago" style wording for the last successful check. */
export function lastCheckedLabel(iso: string | undefined, now = Date.now()): string {
  if (!iso) return "Not checked yet";
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return "Not checked yet";
  const minutes = Math.round((now - then) / 60000);
  if (minutes < 1) return "Checked just now";
  if (minutes < 60) return `Checked ${minutes} ${minutes === 1 ? "minute" : "minutes"} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `Checked ${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `Checked ${days} ${days === 1 ? "day" : "days"} ago`;
  return `Checked on ${new Date(then).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })}`;
}

export type NoteBlock = { kind: "heading" | "item" | "text"; text: string };

/**
 * Release notes as plain blocks: headings, list items and paragraphs, with
 * Markdown emphasis, code ticks and link targets removed. Nothing is rendered
 * as HTML, so a release body can never inject markup.
 */
export function releaseNoteBlocks(notes: string, limit = 40): NoteBlock[] {
  const blocks: NoteBlock[] = [];
  let paragraph: string[] = [];
  let fenced = false;
  const flush = () => {
    if (paragraph.length) blocks.push({ kind: "text", text: paragraph.join(" ") });
    paragraph = [];
  };
  for (const raw of notes.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trim();
    if (line.startsWith("```")) {
      flush();
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    if (!line || /^(-{3,}|\*{3,}|_{3,})$/.test(line)) {
      flush();
      continue;
    }
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    const item = /^(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      blocks.push({ kind: "heading", text: plain(heading[1]) });
    } else if (item) {
      flush();
      blocks.push({ kind: "item", text: plain(item[1]) });
    } else {
      paragraph.push(plain(line));
    }
  }
  flush();
  return blocks.filter((block) => block.text).slice(0, limit);
}

function plain(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[^\w*])[*_]([^*_]+)[*_](?=[^\w*]|$)/g, "$1$2")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^\[[ xX]\]\s+/, "")
    .trim();
}

/** "Dec 1, 2026" */
export function releaseDate(iso: string | undefined): string {
  if (!iso) return "";
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return "";
  return new Date(time).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

export type UpdateNotice = { message: string; kind: "info" | "success" | "error"; action: "details" | "restart" };

/**
 * The toast, if any, for a change in update status: a newly found version, a
 * download that finished, or one that failed. Each version is announced once
 * per session; `announced` records it.
 */
export function updateNotice(status: UpdateStatus, previous: UpdateStatus, announced: Set<string>): UpdateNotice | null {
  const latest = status.latest;
  if (!status.supported || !latest) return null;
  const version = latest.version;
  const wasDownloading = previous.state === "downloading" || previous.state === "verifying";
  if (wasDownloading && status.state === "ready") {
    return { message: `Noteral ${version} is downloaded. Restart to finish updating.`, kind: "success", action: "restart" };
  }
  if (wasDownloading && status.state === "error") {
    return { message: status.error || "The update could not be downloaded.", kind: "error", action: "details" };
  }
  if (status.state === "available" && previous.state !== "available" && version !== status.skippedVersion && !announced.has(version)) {
    announced.add(version);
    return { message: `Noteral ${version} is available.`, kind: "info", action: "details" };
  }
  return null;
}
