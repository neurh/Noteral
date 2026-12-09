/**
 * The user's own canvas templates: made from a selection ("Save as template"), by the
 * assistant (canvas.saveTemplate) or imported. Kept in `<data dir>/canvas-templates.json`
 * so every workspace and every canvas shares them, and backed up with the data folder.
 * Built-in templates (canvasTemplates.ts) can be hidden from the menu here too.
 */
import { useSyncExternalStore } from "react";
import { api } from "../../lib/api";
import { parseClip, type CanvasEdge, type CanvasNode } from "./canvasModel";
import { TEMPLATES, type CanvasTemplate } from "./canvasTemplates";

export interface UserTemplate {
  id: string;
  name: string;
  description?: string;
  /** Cards with positions relative to the template's own top-left corner. */
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  source: "user" | "assistant";
  createdAt: number;
  updatedAt: number;
}

export interface TemplatesDoc {
  version: 1;
  templates: UserTemplate[];
  /** Ids of built-in templates the user removed from the menu. */
  hidden: string[];
}

export const MAX_USER_TEMPLATES = 200;
export const MAX_TEMPLATE_CARDS = 400;
const NAME_MAX = 80;
const DESCRIPTION_MAX = 240;

const empty = (): TemplatesDoc => ({ version: 1, templates: [], hidden: [] });

let state: TemplatesDoc = empty();
let loaded = false;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

/** Moves cards so the box around them starts at 0,0 and drops what a template should not carry. */
export function normalizeTemplateCards(nodes: CanvasNode[], edges: CanvasEdge[]): { nodes: CanvasNode[]; edges: CanvasEdge[] } {
  const clip = parseClip(JSON.stringify({ nodes, edges }));
  if (!clip) return { nodes: [], edges: [] };
  const kept = clip.nodes.slice(0, MAX_TEMPLATE_CARDS);
  const ids = new Set(kept.map((n) => n.id));
  const minX = Math.min(...kept.map((n) => n.x));
  const minY = Math.min(...kept.map((n) => n.y));
  return {
    nodes: kept.map((n) => {
      const { locked: _locked, ...rest } = n;
      return { ...rest, x: Math.round(n.x - minX), y: Math.round(n.y - minY) };
    }),
    edges: clip.edges.filter((e) => ids.has(e.fromNode) && ids.has(e.toNode)),
  };
}

function cleanTemplate(raw: unknown): UserTemplate | null {
  if (!raw || typeof raw !== "object") return null;
  const v = raw as Record<string, unknown>;
  const id = typeof v.id === "string" && /^[\w-]{1,64}$/.test(v.id) ? v.id : null;
  const name = typeof v.name === "string" ? v.name.trim().slice(0, NAME_MAX) : "";
  if (!id || !name) return null;
  const cards = normalizeTemplateCards(Array.isArray(v.nodes) ? (v.nodes as CanvasNode[]) : [], Array.isArray(v.edges) ? (v.edges as CanvasEdge[]) : []);
  if (!cards.nodes.length) return null;
  const now = Date.now();
  const description = typeof v.description === "string" ? v.description.trim().slice(0, DESCRIPTION_MAX) : "";
  return {
    id,
    name,
    ...(description ? { description } : {}),
    nodes: cards.nodes,
    edges: cards.edges,
    source: v.source === "assistant" ? "assistant" : "user",
    createdAt: typeof v.createdAt === "number" ? v.createdAt : now,
    updatedAt: typeof v.updatedAt === "number" ? v.updatedAt : now,
  };
}

export function parseTemplatesDoc(json: string): TemplatesDoc {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return empty();
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return empty();
  const v = raw as Record<string, unknown>;
  const templates: UserTemplate[] = [];
  const seen = new Set<string>();
  for (const item of Array.isArray(v.templates) ? v.templates : []) {
    const template = cleanTemplate(item);
    if (template && !seen.has(template.id) && templates.length < MAX_USER_TEMPLATES) {
      seen.add(template.id);
      templates.push(template);
    }
  }
  const builtIn = new Set(TEMPLATES.map((t) => t.id));
  const hidden = Array.isArray(v.hidden) ? [...new Set(v.hidden.filter((id): id is string => typeof id === "string" && builtIn.has(id)))] : [];
  return { version: 1, templates, hidden };
}

/** Loads the saved templates once; later calls wait for the same load. */
export function loadUserTemplates(): Promise<void> {
  if (loaded) return Promise.resolve();
  if (!loading) {
    loading = api
      .getCanvasTemplates()
      .then((json) => {
        state = parseTemplatesDoc(json);
      })
      .catch(() => {
        state = empty();
      })
      .finally(() => {
        loaded = true;
        loading = null;
        emit();
      });
  }
  return loading;
}

async function commit(next: TemplatesDoc) {
  await loadUserTemplates();
  const previous = state;
  state = next;
  emit();
  try {
    await api.saveCanvasTemplates(JSON.stringify(next));
  } catch (error) {
    state = previous;
    emit();
    throw error;
  }
}

function templateId(): string {
  return `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

export const userTemplates = {
  get: () => state,
  loaded: () => loaded,
  subscribe(listener: () => void) {
    listeners.add(listener);
    void loadUserTemplates();
    return () => {
      listeners.delete(listener);
    };
  },
  /** Saves a new template (or replaces the one with this id). Returns its id. */
  async save(input: { id?: string; name: string; description?: string; nodes: CanvasNode[]; edges: CanvasEdge[]; source?: UserTemplate["source"] }): Promise<string> {
    await loadUserTemplates();
    const name = input.name.trim().slice(0, NAME_MAX);
    if (!name) throw new Error("A template needs a name.");
    const cards = normalizeTemplateCards(input.nodes, input.edges);
    if (!cards.nodes.length) throw new Error("A template needs at least one card.");
    const existing = input.id ? state.templates.find((t) => t.id === input.id) : undefined;
    if (!existing && state.templates.length >= MAX_USER_TEMPLATES) throw new Error(`You can keep up to ${MAX_USER_TEMPLATES} templates. Remove one first.`);
    const now = Date.now();
    const description = input.description?.trim().slice(0, DESCRIPTION_MAX);
    const template: UserTemplate = {
      id: existing?.id ?? templateId(),
      name,
      ...(description ? { description } : {}),
      nodes: cards.nodes,
      edges: cards.edges,
      source: input.source ?? existing?.source ?? "user",
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    const templates = existing ? state.templates.map((t) => (t.id === template.id ? template : t)) : [...state.templates, template];
    await commit({ ...state, templates });
    return template.id;
  },
  async rename(id: string, name: string, description?: string) {
    await loadUserTemplates();
    const clean = name.trim().slice(0, NAME_MAX);
    if (!clean) return;
    await commit({
      ...state,
      templates: state.templates.map((t) => {
        if (t.id !== id) return t;
        const next: UserTemplate = { ...t, name: clean, updatedAt: Date.now() };
        if (description !== undefined) {
          const d = description.trim().slice(0, DESCRIPTION_MAX);
          if (d) next.description = d;
          else delete next.description;
        }
        return next;
      }),
    });
  },
  /** Removes a saved template, or hides a built-in one. Returns false when nothing matched. */
  async remove(id: string): Promise<boolean> {
    await loadUserTemplates();
    if (state.templates.some((t) => t.id === id)) {
      await commit({ ...state, templates: state.templates.filter((t) => t.id !== id) });
      return true;
    }
    if (TEMPLATES.some((t) => t.id === id) && !state.hidden.includes(id)) {
      await commit({ ...state, hidden: [...state.hidden, id] });
      return true;
    }
    return false;
  },
  /** Shows hidden built-in templates again. */
  async restoreBuiltIns() {
    await loadUserTemplates();
    if (state.hidden.length) await commit({ ...state, hidden: [] });
  },
};

export function useUserTemplates(): TemplatesDoc {
  return useSyncExternalStore(userTemplates.subscribe, userTemplates.get, userTemplates.get);
}

/** A template entry for menus and the SDK: built-ins first (minus hidden ones), then the user's. */
export interface TemplateEntry {
  id: string;
  name: string;
  description: string;
  builtIn: boolean;
  source: "builtin" | UserTemplate["source"];
  cards: number;
  build: () => { nodes: CanvasNode[]; edges: CanvasEdge[] };
}

export function userTemplateEntry(t: UserTemplate): TemplateEntry {
  return {
    id: t.id,
    name: t.name,
    description: t.description ?? `${t.nodes.length} card${t.nodes.length === 1 ? "" : "s"}`,
    builtIn: false,
    source: t.source,
    cards: t.nodes.length,
    build: () => structuredClone({ nodes: t.nodes, edges: t.edges }),
  };
}

export function builtInEntry(t: CanvasTemplate): TemplateEntry {
  return { id: t.id, name: t.name, description: t.description, builtIn: true, source: "builtin", cards: t.build().nodes.length, build: t.build };
}

export function templateEntries(doc: TemplatesDoc = state): TemplateEntry[] {
  const hidden = new Set(doc.hidden);
  return [...TEMPLATES.filter((t) => !hidden.has(t.id)).map(builtInEntry), ...doc.templates.map(userTemplateEntry)];
}

export function findTemplate(id: string, doc: TemplatesDoc = state): TemplateEntry | null {
  const user = doc.templates.find((t) => t.id === id);
  if (user) return userTemplateEntry(user);
  const builtIn = TEMPLATES.find((t) => t.id === id);
  return builtIn ? builtInEntry(builtIn) : null;
}
