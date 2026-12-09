// Terminal-wide state: whether this build offers a terminal, the saved
// preferences, and each tab's live title and folder for the tab strip.

import { create } from "zustand";
import { SaveTerminalSettings, TerminalStatus } from "../../bindings/noteral/internal/service/appservice";
import type { TerminalStatus as Status } from "../../bindings/noteral/internal/service/models";

export type CursorStyle = "bar" | "block" | "underline";

export interface TerminalPrefs {
  fontSize: number;
  cursorStyle: CursorStyle;
  cursorBlink: boolean;
  /** Copy text as soon as it is selected, as in many Linux terminals. */
  copyOnSelect: boolean;
  scrollback: number;
}

export const DEFAULT_PREFS: TerminalPrefs = {
  fontSize: 13,
  cursorStyle: "bar",
  cursorBlink: true,
  copyOnSelect: false,
  scrollback: 10_000,
};

export const MIN_FONT_SIZE = 9;
export const MAX_FONT_SIZE = 28;

/** Saved preferences, with anything missing or out of range set to its default. */
export function readPrefs(raw: unknown): TerminalPrefs {
  const value = raw && typeof raw === "object" ? (raw as Partial<TerminalPrefs>) : {};
  const fontSize = Number(value.fontSize);
  const scrollback = Number(value.scrollback);
  return {
    fontSize: Number.isFinite(fontSize) ? Math.round(Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, fontSize))) : DEFAULT_PREFS.fontSize,
    cursorStyle: value.cursorStyle === "block" || value.cursorStyle === "underline" || value.cursorStyle === "bar" ? value.cursorStyle : DEFAULT_PREFS.cursorStyle,
    cursorBlink: typeof value.cursorBlink === "boolean" ? value.cursorBlink : DEFAULT_PREFS.cursorBlink,
    copyOnSelect: typeof value.copyOnSelect === "boolean" ? value.copyOnSelect : DEFAULT_PREFS.copyOnSelect,
    scrollback: Number.isFinite(scrollback) ? Math.round(Math.min(100_000, Math.max(1_000, scrollback))) : DEFAULT_PREFS.scrollback,
  };
}

export interface TerminalTabState {
  /** The title the shell set (OSC 0/2), if any. */
  title?: string;
  /** The folder the shell reported (OSC 7), else where it started. */
  cwd?: string;
  shell?: string;
  exited?: boolean;
}

interface TerminalStore {
  status: Status | null;
  prefs: TerminalPrefs;
  tabs: Record<string, TerminalTabState>;
  load: () => Promise<Status>;
  setPrefs: (patch: Partial<TerminalPrefs>) => void;
  patchTab: (tabId: string, patch: Partial<TerminalTabState>) => void;
  dropTab: (tabId: string) => void;
}

let loading: Promise<Status> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | undefined;

export const useTerminalStore = create<TerminalStore>((set, get) => ({
  status: null,
  prefs: DEFAULT_PREFS,
  tabs: {},
  load: () => {
    const known = get().status;
    if (known) return Promise.resolve(known);
    loading ??= TerminalStatus()
      .then((status) => {
        set({ status, prefs: readPrefs(status.settings) });
        return status;
      })
      .catch((error: unknown) => {
        loading = null;
        const status: Status = { enabled: false, reason: error instanceof Error ? error.message : String(error), shell: "", path: "", home: "", os: "", stream: "" };
        set({ status });
        return status;
      });
    return loading;
  },
  setPrefs: (patch) => {
    const prefs = readPrefs({ ...get().prefs, ...patch });
    set({ prefs });
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => void SaveTerminalSettings(prefs).catch(() => undefined), 400);
  },
  patchTab: (tabId, patch) =>
    set((state) => {
      const current = state.tabs[tabId] ?? {};
      if (Object.entries(patch).every(([key, value]) => current[key as keyof TerminalTabState] === value)) return state;
      return { tabs: { ...state.tabs, [tabId]: { ...current, ...patch } } };
    }),
  dropTab: (tabId) =>
    set((state) => {
      if (!(tabId in state.tabs)) return state;
      const tabs = { ...state.tabs };
      delete tabs[tabId];
      return { tabs };
    }),
}));

/** A short folder label: "~" for home, "~/code/app", or the last parts of a long path. */
export function folderLabel(cwd: string | undefined, home: string | undefined): string {
  if (!cwd) return "";
  let path = cwd;
  if (home && (path === home || path.startsWith(home.endsWith("/") || home.endsWith("\\") ? home : home + "/") || path.startsWith(home + "\\"))) {
    path = "~" + path.slice(home.length);
  }
  return path;
}

/** The label for a terminal tab. */
export function terminalTabTitle(state: TerminalTabState | undefined, home: string | undefined): string {
  if (state?.title?.trim()) return state.title.trim();
  const folder = folderLabel(state?.cwd, home);
  if (folder && state?.shell) return `${state.shell}: ${folder}`;
  return state?.shell || "Terminal";
}

/** The folder in an OSC 7 report (file://host/path), or null. */
export function parseOsc7(data: string): string | null {
  const m = /^file:\/\/[^/]*(\/.*)$/.exec(data.trim());
  if (!m) return null;
  try {
    let path = decodeURIComponent(m[1]);
    // file:///C:/Users/… on Windows.
    if (/^\/[A-Za-z]:\//.test(path)) path = path.slice(1).replace(/\//g, "\\");
    return path;
  } catch {
    return null;
  }
}
