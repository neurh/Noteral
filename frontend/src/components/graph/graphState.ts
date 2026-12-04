// Shared state for the graph view: the viewer's preferences (kept in
// localStorage, a per-viewer convenience), a request to focus a page when the
// graph tab opens, and the workspace's link graph fetched from the backend.

import { useEffect } from "react";
import { create } from "zustand";
import { api } from "../../lib/api";
import { useAppStore } from "../../store";
import type { GraphColorBy, GraphDirection, GraphEdgeInput } from "./graphData";

const PREFS_KEY = "noteral.graph.prefs";

export type GraphLabelMode = "auto" | "all" | "none";

export interface GraphPrefs {
  showOrphans: boolean;
  showFolders: boolean;
  showCollections: boolean;
  /** Hops shown around a focused page in the graph tab. */
  depth: number;
  /** Hops shown in the sidebar's local graph. */
  localDepth: number;
  /** Which links the sidebar's local graph follows. */
  localDirection: GraphDirection;
  colorBy: GraphColorBy;
  labels: GraphLabelMode;
  arrows: boolean;
  /** Link distance and repulsion, as a multiple of the default (0.6 to 2). */
  spacing: number;
  /** Stop the layout where it is; dragging still moves nodes. */
  frozen: boolean;
  /** The inspector panel beside the canvas. */
  showInspector: boolean;
}

export const defaultGraphPrefs: GraphPrefs = {
  showOrphans: true,
  showFolders: false,
  showCollections: true,
  depth: 2,
  localDepth: 1,
  localDirection: "both",
  colorBy: "folder",
  labels: "auto",
  arrows: false,
  spacing: 1,
  frozen: false,
  showInspector: true,
};

const PREF_KEYS = Object.keys(defaultGraphPrefs) as (keyof GraphPrefs)[];

function clampDepth(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(4, Math.max(1, Math.round(value))) : fallback;
}

function oneOf<T extends string>(value: unknown, options: readonly T[], fallback: T): T {
  return typeof value === "string" && (options as readonly string[]).includes(value) ? (value as T) : fallback;
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

/** Validates stored prefs field by field: a bad or missing value falls back to its default. */
export function normalizeGraphPrefs(value: Partial<Record<keyof GraphPrefs, unknown>> | null | undefined): GraphPrefs {
  const d = defaultGraphPrefs;
  const v = value ?? {};
  const spacing = typeof v.spacing === "number" && Number.isFinite(v.spacing) ? Math.min(2, Math.max(0.6, v.spacing)) : d.spacing;
  return {
    showOrphans: bool(v.showOrphans, d.showOrphans),
    showFolders: bool(v.showFolders, d.showFolders),
    showCollections: bool(v.showCollections, d.showCollections),
    depth: clampDepth(v.depth, d.depth),
    localDepth: Math.min(3, clampDepth(v.localDepth, d.localDepth)),
    localDirection: oneOf(v.localDirection, ["both", "in", "out"] as const, d.localDirection),
    colorBy: oneOf(v.colorBy, ["none", "kind", "folder"] as const, d.colorBy),
    labels: oneOf(v.labels, ["auto", "all", "none"] as const, d.labels),
    arrows: bool(v.arrows, d.arrows),
    spacing: Math.round(spacing * 20) / 20,
    frozen: bool(v.frozen, d.frozen),
    showInspector: bool(v.showInspector, d.showInspector),
  };
}

function loadPrefs(): GraphPrefs {
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    return normalizeGraphPrefs(raw ? (JSON.parse(raw) as Partial<GraphPrefs>) : null);
  } catch {
    return defaultGraphPrefs;
  }
}

interface GraphUiState extends GraphPrefs {
  /** Page to focus in the graph tab; set by openGraph, taken by the view. */
  pendingFocus: string;
  /** Bumped by every openGraph call with a page, so the same page can be asked for twice. */
  focusRequest: number;
  setPrefs: (patch: Partial<GraphPrefs>) => void;
  takePendingFocus: () => string;
}

export const useGraphUi = create<GraphUiState>((set, get) => ({
  ...loadPrefs(),
  pendingFocus: "",
  focusRequest: 0,
  setPrefs: (patch) => {
    set(patch);
    const state = get();
    const prefs: Partial<GraphPrefs> = {};
    for (const key of PREF_KEYS) (prefs as Record<string, unknown>)[key] = state[key];
    try {
      window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // Private windows and blocked storage: the preference just won't stick.
    }
  },
  takePendingFocus: () => {
    const focus = get().pendingFocus;
    if (focus) set({ pendingFocus: "" });
    return focus;
  },
}));

/**
 * Opens the workspace graph tab, or focuses it when it is already open in any
 * pane. With a page, the graph focuses that page's neighbourhood; without one
 * it keeps whatever the tab was showing.
 */
export function openGraph(focusPageId?: string) {
  if (focusPageId) useGraphUi.setState((state) => ({ pendingFocus: focusPageId, focusRequest: state.focusRequest + 1 }));
  useAppStore.getState().openGraphTab();
}

interface LinkGraphState {
  workspaceId: string;
  edges: GraphEdgeInput[];
  loaded: boolean;
  error: string;
  /** Signature of the page list the edges were fetched for. */
  signature: string;
}

const noEdges: GraphEdgeInput[] = [];

export const useLinkGraphStore = create<LinkGraphState>(() => ({ workspaceId: "", edges: noEdges, loaded: false, error: "", signature: "" }));

let inflight: { key: string; promise: Promise<void> } | null = null;

/** The same links in the same order. */
export function sameEdges(a: readonly GraphEdgeInput[], b: readonly GraphEdgeInput[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i].source !== b[i].source || a[i].target !== b[i].target) return false;
  return true;
}

async function fetchEdges(workspaceId: string, signature: string) {
  const key = `${workspaceId}|${signature}`;
  if (inflight?.key === key) return inflight.promise;
  const promise = (async () => {
    try {
      const graph = await api.getLinkGraph(workspaceId);
      if (useAppStore.getState().workspace?.id !== workspaceId) return;
      const fresh = (graph?.edges ?? []).map((edge) => ({ source: edge.source, target: edge.target }));
      // Most saves don't change any link: keep the same array so the graph isn't rebuilt (and its layout re-run).
      const current = useLinkGraphStore.getState();
      const edges = current.workspaceId === workspaceId && sameEdges(current.edges, fresh) ? current.edges : fresh;
      useLinkGraphStore.setState({ workspaceId, edges, loaded: true, error: "", signature });
    } catch (error) {
      useLinkGraphStore.setState({ workspaceId, loaded: true, error: error instanceof Error ? error.message : String(error), signature });
    } finally {
      if (inflight?.key === key) inflight = null;
    }
  })();
  inflight = { key, promise };
  return promise;
}

/** Fetches the active workspace's links again now, e.g. from a refresh button. */
export function refreshLinkGraph(): Promise<void> {
  const workspaceId = useAppStore.getState().workspace?.id ?? "";
  if (!workspaceId) return Promise.resolve();
  const current = useLinkGraphStore.getState();
  const signature = current.workspaceId === workspaceId ? current.signature : "";
  inflight = null;
  return fetchEdges(workspaceId, signature);
}

/**
 * Page links for the active workspace. Links are written when a page is saved,
 * so the edges are refetched (debounced) whenever the page list changes: a
 * page added, trashed, restored or saved bumps the signature.
 */
export function useLinkGraph(enabled = true): LinkGraphState {
  const workspaceId = useAppStore((s) => s.workspace?.id ?? "");
  const signature = useAppStore((s) => {
    let latest = "";
    for (const page of s.pages) if (page.updatedAt > latest) latest = page.updatedAt;
    return `${s.pages.length}:${latest}`;
  });
  const state = useLinkGraphStore();

  useEffect(() => {
    if (!enabled || !workspaceId) return;
    const current = useLinkGraphStore.getState();
    if (current.workspaceId === workspaceId && current.signature === signature && current.loaded) return;
    if (current.workspaceId !== workspaceId) {
      // Another workspace: drop its edges at once and load without waiting.
      useLinkGraphStore.setState({ workspaceId, edges: noEdges, loaded: false, error: "", signature: "" });
      void fetchEdges(workspaceId, signature);
      return;
    }
    const timer = setTimeout(() => void fetchEdges(workspaceId, signature), current.loaded ? 400 : 0);
    return () => clearTimeout(timer);
  }, [enabled, workspaceId, signature]);

  return state.workspaceId === workspaceId ? state : { workspaceId, edges: noEdges, loaded: false, error: "", signature: "" };
}
