/**
 * canvas.build: the assistant describes structure ("these ideas hang off that one",
 * "these cards belong together") and this turns it into ordinary cards, lines and
 * frames. The layout is ours, so results land tidy and never on top of existing work.
 * Also the canvas's AI menu: requests sent to the sidebar assistant.
 */
import { newId, type CanvasDoc, type CanvasEdge, type CanvasNode, type CardColor, type Point, type Rect, type ShapeKind, type Tone, SHAPES, TONES, cleanColor, rectOf, readingOrder, unionRect } from "./canvasModel";

export type AiLayout = "mindmap" | "flow" | "grid" | "columns" | "timeline";
export const AI_LAYOUTS: AiLayout[] = ["mindmap", "flow", "grid", "columns", "timeline"];

export type AiKind = "note" | "card" | "shape" | "todo";

/** A new card the model asked for. `parent` names a new card's key or an existing card's id. */
export interface AiCard {
  key: string;
  kind: AiKind;
  text: string;
  color?: CardColor;
  parent?: string;
  /** The label of the frame (column) this card belongs in. */
  group?: string;
  /** Shape cards: the outline. */
  shape?: ShapeKind;
}

export interface AiLink {
  from: string;
  to: string;
  label?: string;
}

/** A frame around existing cards (organizing). */
export interface AiGroup {
  label: string;
  cards: string[];
  color?: Tone;
}

export interface AiPlan {
  layout: AiLayout;
  cards: AiCard[];
  links: AiLink[];
  updates: { id: string; text: string }[];
  groups: AiGroup[];
  /** A short line for the person: what was done or the answer to a question. */
  reply?: string;
}

export interface CanvasAiAction {
  id: string;
  label: string;
  /** The request sent to the assistant. */
  prompt: string;
  /** Prefill the composer for the user to finish (it needs a topic) instead of sending. */
  draft?: boolean;
  /** Works on the selected cards. */
  selection: boolean;
}

/** The canvas's AI menu. Requests go to the sidebar assistant, which uses canvas.read and canvas.build. */
export const CANVAS_AI_ACTIONS: CanvasAiAction[] = [
  { id: "brainstorm", label: "Brainstorm ideas…", selection: false, draft: true, prompt: "On the open canvas, brainstorm 8–12 specific ideas as sticky notes about " },
  { id: "mindmap", label: "Mind map…", selection: false, draft: true, prompt: "On the open canvas, make a mind map of " },
  { id: "flow", label: "Flowchart…", selection: false, draft: true, prompt: "On the open canvas, draw a flowchart of the process for " },
  { id: "kanban", label: "Plan as a board…", selection: false, draft: true, prompt: "On the open canvas, plan the work as a board with To do, Doing and Done columns of to-do cards for " },
  { id: "timeline", label: "Timeline…", selection: false, draft: true, prompt: "On the open canvas, lay out a timeline of milestones for " },
  { id: "swot", label: "SWOT analysis…", selection: false, draft: true, prompt: "On the open canvas, do a SWOT analysis of " },
  { id: "template", label: "Make a template…", selection: false, draft: true, prompt: "Make me a reusable canvas template (save it to my templates with canvas.saveTemplate, using layout, cards and links like canvas.build) for " },
  { id: "summarize-all", label: "Summarize the canvas", selection: false, prompt: "Summarize the open canvas: add one card next to its cards with a bold one-line takeaway and the key points as bullets." },
  { id: "organize-all", label: "Organize into groups", selection: false, prompt: "Sort the cards on the open canvas into a few themed groups (frames). Don't add or remove cards." },
  { id: "connect-all", label: "Find connections", selection: false, prompt: "Find meaningful relationships between cards on the open canvas that aren't linked yet and draw labelled lines between them (at most 12)." },
  { id: "next-all", label: "Suggest next steps", selection: false, prompt: "Read the open canvas and add a to-do card with the 3–6 most useful next steps." },
  { id: "expand", label: "Expand ideas", selection: true, prompt: "Expand each selected card on the canvas with 3–5 specific follow-up ideas hanging off it." },
  { id: "summarize", label: "Summarize", selection: true, prompt: "Summarize the selected cards on the canvas in one new card: a bold one-line takeaway, then bullets." },
  { id: "organize", label: "Organize into groups", selection: true, prompt: "Sort the selected cards on the canvas into themed groups (frames). Don't add or remove cards." },
  { id: "todo", label: "Turn into to-dos", selection: true, prompt: "Turn the selected cards on the canvas into one to-do card of concrete tasks, each starting with a verb." },
  { id: "rewrite", label: "Improve writing", selection: true, prompt: "Rewrite the text of each selected card on the canvas to be clearer and tighter, keeping its meaning, language and Markdown." },
  { id: "connect", label: "Find connections", selection: true, prompt: "Find relationships between the selected cards on the canvas and draw labelled lines between them." },
  { id: "save-template", label: "Save as a template", selection: true, prompt: "Save the selected cards on the canvas as a reusable template with canvas.saveTemplate: give it a short name and a one-line description that fit what they are, and turn specific content into general placeholders only if I ask." },
  { id: "questions", label: "What's missing?", selection: true, prompt: "Point out 3–5 gaps, open questions or risks in the selected cards on the canvas, as pink notes hanging off the cards they concern." },
];

/** What "Make a template with AI…" puts in the assistant box: the user finishes the sentence. */
export const TEMPLATE_AI_PROMPT = CANVAS_AI_ACTIONS.find((a) => a.id === "template")!.prompt;

const KIND_ALIASES: Record<string, AiKind> = { note: "note", sticky: "note", card: "card", text: "card", shape: "shape", step: "shape", todo: "todo", task: "todo", checklist: "todo" };

// ---------------------------------------------------------------------------
// What the assistant sends

const str = (v: unknown, max = 4000) => (typeof v === "string" ? v.slice(0, max) : typeof v === "number" ? String(v) : "");
const cardColor = (v: unknown): CardColor | undefined => cleanColor(typeof v === "string" ? v.trim().toLowerCase() : v);
const tone = (v: unknown): Tone | undefined => (typeof v === "string" && (TONES as string[]).includes(v.toLowerCase()) && v.toLowerCase() !== "default" ? (v.toLowerCase() as Tone) : undefined);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** canvas.build's arguments as a plan, or null when there is nothing in them to do. */
export function planFrom(raw: unknown): AiPlan | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const v = raw as Record<string, unknown>;
  const layout = (AI_LAYOUTS as string[]).includes(str(v.layout)) ? (str(v.layout) as AiLayout) : "grid";
  const keys = new Set<string>();
  const cards: AiCard[] = [];
  for (const item of list(v.cards).slice(0, 80)) {
    if (!item || typeof item !== "object") continue;
    const c = item as Record<string, unknown>;
    const body = str(c.text).trim();
    if (!body) continue;
    let key = str(c.key, 40).trim() || `k${cards.length + 1}`;
    while (keys.has(key)) key = `${key}_`;
    keys.add(key);
    const shape = (SHAPES as string[]).includes(str(c.shape).toLowerCase()) ? (str(c.shape).toLowerCase() as ShapeKind) : undefined;
    const kind = shape ? "shape" : (KIND_ALIASES[str(c.kind).toLowerCase()] ?? "note");
    const card: AiCard = { key, kind, text: body };
    if (shape) card.shape = shape;
    const color = cardColor(c.color);
    if (color) card.color = color;
    const parent = str(c.parent, 40).trim();
    if (parent) card.parent = parent;
    const group = str(c.group, 80).trim();
    if (group) card.group = group;
    cards.push(card);
  }
  const links = list(v.links)
    .slice(0, 200)
    .map((item) => (item && typeof item === "object" ? (item as Record<string, unknown>) : null))
    .filter((l): l is Record<string, unknown> => !!l && !!str(l.from) && !!str(l.to))
    .map((l) => ({ from: str(l.from, 40).trim(), to: str(l.to, 40).trim(), ...(str(l.label, 60).trim() ? { label: str(l.label, 60).trim() } : {}) }));
  const updates = list(v.updates)
    .map((item) => (item && typeof item === "object" ? (item as Record<string, unknown>) : null))
    .filter((u): u is Record<string, unknown> => !!u && !!str(u.id) && !!str(u.text).trim())
    .map((u) => ({ id: str(u.id, 40).trim(), text: str(u.text).trim() }));
  const groups = list(v.groups)
    .slice(0, 20)
    .map((item) => (item && typeof item === "object" ? (item as Record<string, unknown>) : null))
    .filter((g): g is Record<string, unknown> => !!g && list(g.cards).length > 0)
    .map((g) => ({ label: str(g.label, 80).trim() || "Group", cards: list(g.cards).map((c) => str(c, 40).trim()).filter(Boolean), ...(tone(g.color) ? { color: tone(g.color) } : {}) }));
  const reply = str(v.reply, 600).trim();
  if (!cards.length && !links.length && !updates.length && !groups.length && !reply) return null;
  return { layout, cards, links, updates, groups, ...(reply ? { reply } : {}) };
}

// ---------------------------------------------------------------------------
// Turning a plan into cards

const WIDTH: Record<AiKind, number> = { note: 200, card: 280, shape: 200, todo: 280 };
const GAP = 40;

/** A height that fits the text: the canvas grows cards that outgrow it anyway. */
export function fitHeight(kind: AiKind, text: string): number {
  const chars = Math.max(12, Math.floor((WIDTH[kind] - 32) / 7.4));
  const lines = text.split("\n").reduce((sum, line) => sum + Math.max(1, Math.ceil(line.replace(/[*_`#>]/g, "").length / chars)), 0);
  const min = kind === "note" ? 130 : kind === "shape" ? 90 : 100;
  const max = kind === "shape" ? 160 : 560;
  return Math.max(min, Math.min(max, Math.round((lines * 22 + 34) / 10) * 10));
}

function draftNode(card: AiCard): CanvasNode {
  const width = WIDTH[card.kind];
  const height = fitHeight(card.kind, card.text);
  const base = { id: newId("n"), x: 0, y: 0, width, height };
  const color: CardColor | undefined = card.color;
  switch (card.kind) {
    case "note":
      return { ...base, type: "note", text: card.text, color: color ?? "yellow" };
    case "shape":
      return { ...base, type: "shape", shape: card.shape ?? "rounded", text: card.text, ...(color ? { color } : {}), ...(card.shape && card.shape !== "rounded" && card.shape !== "rect" ? { width: base.width + 20, height: Math.max(base.height, card.shape === "triangle" || card.shape === "diamond" ? 130 : base.height) } : {}) };
    case "todo": {
      const text = /- \[[ x]\]/i.test(card.text) ? card.text : card.text.split("\n").filter(Boolean).map((line) => `- [ ] ${line.replace(/^[-*]\s+/, "")}`).join("\n");
      return { ...base, type: "text", text, height: fitHeight("todo", text), ...(color ? { color } : {}) };
    }
    default:
      return { ...base, type: "text", text: card.text, ...(color ? { color } : {}) };
  }
}

export interface PlanResult {
  doc: CanvasDoc;
  /** New and changed cards, to select and show. */
  touched: string[];
  /** Each new card's key → its id. */
  ids: Record<string, string>;
  /** Ids the plan named that aren't on the canvas. */
  skipped: string[];
  added: number;
  updated: number;
  linked: number;
  grouped: number;
}

export interface PlanPlacement {
  /** Where a free block of this size fits (top-left), in world units. */
  freeSpot: (size: { width: number; height: number }) => Point;
}

/** Lays a tree out left to right: each subtree gets the height its leaves need. */
function layoutTree(roots: string[], children: Map<string, string[]>, size: Map<string, Rect>, origin: Point, gapX = 90, gapY = 24) {
  const placed = new Map<string, Point>();
  const span = (id: string, seen = new Set<string>()): number => {
    if (seen.has(id)) return size.get(id)!.height;
    seen.add(id);
    const kids = children.get(id) ?? [];
    const own = size.get(id)!.height;
    if (!kids.length) return own;
    const total = kids.reduce((sum, kid) => sum + span(kid, seen), 0) + gapY * (kids.length - 1);
    return Math.max(own, total);
  };
  const place = (id: string, x: number, top: number, depthX: number[], depth: number, seen: Set<string>) => {
    if (seen.has(id)) return;
    seen.add(id);
    const rect = size.get(id)!;
    const height = span(id);
    placed.set(id, { x, y: Math.round(top + height / 2 - rect.height / 2) });
    const kids = children.get(id) ?? [];
    let y = top + (height - (kids.reduce((s, k) => s + span(k), 0) + gapY * (kids.length - 1))) / 2;
    const nextX = x + (depthX[depth] ?? rect.width) + gapX;
    for (const kid of kids) {
      place(kid, nextX, y, depthX, depth + 1, seen);
      y += span(kid) + gapY;
    }
  };
  // Column widths by depth, so siblings line up.
  const depthX: number[] = [];
  const measure = (id: string, depth: number, seen: Set<string>) => {
    if (seen.has(id)) return;
    seen.add(id);
    depthX[depth] = Math.max(depthX[depth] ?? 0, size.get(id)!.width);
    for (const kid of children.get(id) ?? []) measure(kid, depth + 1, seen);
  };
  const seenMeasure = new Set<string>();
  roots.forEach((root) => measure(root, 0, seenMeasure));
  let top = origin.y;
  const seen = new Set<string>();
  for (const root of roots) {
    place(root, origin.x, top, depthX, 0, seen);
    top += span(root) + gapY * 2;
  }
  return placed;
}

/** Applies a plan as one change. Returns null when nothing in it applies. */
export function applyPlan(doc: CanvasDoc, plan: AiPlan, placement: PlanPlacement): PlanResult | null {
  const known = new Set(doc.nodes.map((n) => n.id));
  const skipped = new Set<string>();
  const real = (ref: string) => {
    if (known.has(ref)) return ref;
    skipped.add(ref);
    return undefined;
  };
  let nodes = doc.nodes.slice();
  const edges: CanvasEdge[] = doc.edges.slice();
  const touched: string[] = [];

  // Changes to existing cards.
  let updated = 0;
  for (const update of plan.updates) {
    const id = real(update.id);
    const at = id ? nodes.findIndex((n) => n.id === id) : -1;
    if (at < 0) continue;
    const node = nodes[at];
    if (node.locked || !(node.type === "text" || node.type === "note" || node.type === "shape")) continue;
    if ((node.text ?? "") === update.text) continue;
    const height = node.type === "shape" ? node.height : Math.max(node.height, fitHeight(node.type === "note" ? "note" : "card", update.text));
    nodes[at] = { ...node, text: update.text, height };
    touched.push(node.id);
    updated++;
  }

  // New cards.
  const keyToId = new Map<string, string>();
  const fresh: CanvasNode[] = [];
  for (const card of plan.cards) {
    const node = draftNode(card);
    keyToId.set(card.key, node.id);
    fresh.push(node);
  }
  const ref = (key: string) => keyToId.get(key) ?? real(key);
  const ids: Record<string, string> = Object.fromEntries(keyToId);
  const groupOfId = new Map(plan.cards.map((card) => [keyToId.get(card.key)!, card.group]));
  const freshById = new Map(fresh.map((n) => [n.id, n]));
  const sizeOf = new Map<string, Rect>(fresh.map((n) => [n.id, rectOf(n)]));
  const freshEdges: CanvasEdge[] = [];
  const link = (from: string, to: string, label?: string) => {
    if (from === to) return;
    if ([...edges, ...freshEdges].some((e) => (e.fromNode === from && e.toNode === to) || (e.fromNode === to && e.toNode === from))) return;
    freshEdges.push({ id: newId("e"), fromNode: from, toNode: to, ...(label ? { label } : {}) });
  };

  if (fresh.length) {
    const existingParents = new Map<string, string[]>();
    const children = new Map<string, string[]>();
    const roots: string[] = [];
    for (const card of plan.cards) {
      const id = keyToId.get(card.key)!;
      const parent = card.parent ? ref(card.parent) : undefined;
      if (parent && parent !== id && freshById.has(parent)) {
        children.set(parent, [...(children.get(parent) ?? []), id]);
      } else if (parent && parent !== id) {
        existingParents.set(parent, [...(existingParents.get(parent) ?? []), id]);
      } else {
        roots.push(id);
      }
      if (parent && parent !== id) link(parent, id);
    }

    const place = (id: string, p: Point) => {
      const node = freshById.get(id)!;
      node.x = Math.round(p.x);
      node.y = Math.round(p.y);
    };

    // Cards hanging off existing cards grow out to the right of them.
    const blocked: Rect[] = nodes.filter((n) => n.type !== "draw").map(rectOf);
    for (const [parentId, kids] of existingParents) {
      const parent = nodes.find((n) => n.id === parentId);
      if (!parent) continue;
      const placed = layoutTree(kids, children, sizeOf, { x: 0, y: 0 });
      const ids = [...placed.keys()];
      const box = unionRect(ids.map((id) => ({ ...sizeOf.get(id)!, ...placed.get(id)! })))!;
      let dx = parent.x + parent.width + 90;
      let dy = parent.y + parent.height / 2 - box.height / 2;
      // Step down until the branch is clear of other cards.
      for (let tries = 0; tries < 30; tries++) {
        const area = { x: dx - 12, y: dy - 12, width: box.width + 24, height: box.height + 24 };
        if (!blocked.some((r) => r.x < area.x + area.width && r.x + r.width > area.x && r.y < area.y + area.height && r.y + r.height > area.y)) break;
        dy += 60;
      }
      for (const id of ids) place(id, { x: placed.get(id)!.x + dx, y: placed.get(id)!.y + dy });
      blocked.push({ x: dx, y: dy, width: box.width, height: box.height });
    }

    // Everything else is laid out as one block, then dropped where there is room.
    const loose = new Set<string>();
    const collect = (id: string) => {
      if (loose.has(id)) return;
      loose.add(id);
      for (const kid of children.get(id) ?? []) collect(kid);
    };
    roots.forEach(collect);
    const local = new Map<string, Point>();
    const order = [...loose];
    if (order.length) {
      const layout = plan.layout;
      if (layout === "mindmap" || (layout === "flow" && children.size === 0 && plan.links.length === 0)) {
        layoutMindmap(roots, children, sizeOf, local);
      } else if (layout === "flow") {
        layoutFlow(order, children, plan.links.map((l) => [ref(l.from), ref(l.to)] as const), sizeOf, local);
      } else if (layout === "columns") {
        layoutColumns(order, (id) => groupOfId.get(id), sizeOf, local, (n) => nodes.push(n));
      } else if (layout === "timeline") {
        let x = 0;
        for (const id of order) {
          const s = sizeOf.get(id)!;
          local.set(id, { x, y: -s.height / 2 });
          x += s.width + GAP + 20;
        }
      } else {
        layoutGrid(order, sizeOf, local);
      }
      const frames = nodes.filter((n) => n.type === "group" && local.has(n.id));
      const box = unionRect([...local].map(([id, p]) => ({ ...(sizeOf.get(id) ?? { width: 0, height: 0 }), x: p.x, y: p.y })))!;
      const spot = placement.freeSpot({ width: box.width, height: box.height });
      const dx = spot.x - box.x;
      const dy = spot.y - box.y;
      for (const [id, p] of local) {
        const target = { x: p.x + dx, y: p.y + dy };
        if (freshById.has(id)) place(id, target);
        else {
          const at = nodes.findIndex((n) => n.id === id);
          if (at >= 0) nodes[at] = { ...nodes[at], x: Math.round(target.x), y: Math.round(target.y) };
        }
      }
      for (const frame of frames) touched.push(frame.id);
    }
  }

  // Explicit links (between new cards, existing cards, or both).
  for (const l of plan.links) {
    const from = ref(l.from);
    const to = ref(l.to);
    if (from && to) link(from, to, l.label);
  }
  // Timelines read left to right even when the model forgot the links.
  if (plan.layout === "timeline" && fresh.length > 1 && !freshEdges.some((e) => freshById.has(e.fromNode) && freshById.has(e.toNode))) {
    const ordered = fresh.slice().sort((a, b) => a.x - b.x);
    for (let i = 1; i < ordered.length; i++) link(ordered[i - 1].id, ordered[i].id);
  }

  // Frames around existing cards.
  let grouped = 0;
  const frameNodes: CanvasNode[] = [];
  const claimed = new Set<string>();
  const sets = plan.groups
    .map((g) => ({ ...g, ids: g.cards.map(real).filter((id): id is string => !!id && !claimed.has(id) && (claimed.add(id), true)) }))
    .filter((g) => g.ids.length);
  if (sets.length) {
    const members = sets.flatMap((g) => g.ids.map((id) => nodes.find((n) => n.id === id)!)).filter(Boolean);
    const start = unionRect(members.map(rectOf)) ?? { x: 0, y: 0, width: 0, height: 0 };
    let x = start.x;
    const pad = 28;
    for (const g of sets) {
      const cards = readingOrder(g.ids.map((id) => nodes.find((n) => n.id === id)!).filter(Boolean));
      const width = Math.max(...cards.map((c) => c.width)) + pad * 2;
      let y = start.y + pad + 16;
      for (const card of cards) {
        const at = nodes.findIndex((n) => n.id === card.id);
        nodes[at] = { ...nodes[at], x: Math.round(x + pad), y: Math.round(y) };
        y += card.height + 20;
        touched.push(card.id);
      }
      const frame: CanvasNode = { id: newId("g"), type: "group", x: Math.round(x), y: Math.round(start.y), width: Math.round(width), height: Math.round(y - start.y + pad - 20), label: g.label, ...(g.color ? { color: g.color } : {}) };
      frameNodes.push(frame);
      x += width + GAP;
      grouped++;
    }
  }

  nodes = [...frameNodes, ...nodes, ...fresh];
  const allEdges = [...edges, ...freshEdges];
  for (const n of fresh) touched.push(n.id);
  const result: PlanResult = {
    doc: { ...doc, nodes, edges: allEdges },
    touched: [...new Set(touched)],
    ids,
    skipped: [...skipped],
    added: fresh.length,
    updated,
    linked: freshEdges.length,
    grouped,
  };
  if (!result.added && !result.updated && !result.linked && !result.grouped) return null;
  return result;
}

function layoutGrid(ids: string[], size: Map<string, Rect>, out: Map<string, Point>) {
  const columns = Math.max(1, Math.min(4, Math.ceil(Math.sqrt(ids.length))));
  const colWidth = Math.max(...ids.map((id) => size.get(id)!.width));
  const rowHeights: number[] = [];
  ids.forEach((id, i) => {
    const row = Math.floor(i / columns);
    rowHeights[row] = Math.max(rowHeights[row] ?? 0, size.get(id)!.height);
  });
  ids.forEach((id, i) => {
    const row = Math.floor(i / columns);
    const y = rowHeights.slice(0, row).reduce((s, h) => s + h + GAP, 0);
    out.set(id, { x: (i % columns) * (colWidth + GAP), y });
  });
}

function layoutMindmap(roots: string[], children: Map<string, string[]>, size: Map<string, Rect>, out: Map<string, Point>) {
  // One root with many branches: half the branches go left, half right.
  if (roots.length === 1 && (children.get(roots[0])?.length ?? 0) >= 4) {
    const root = roots[0];
    const kids = children.get(root)!;
    const right = kids.filter((_, i) => i % 2 === 0);
    const left = kids.filter((_, i) => i % 2 === 1);
    const r = size.get(root)!;
    out.set(root, { x: -r.width / 2, y: -r.height / 2 });
    const rightTree = layoutTree(right, children, size, { x: 0, y: 0 });
    const rightBox = unionRect([...rightTree].map(([id, p]) => ({ ...size.get(id)!, ...p })))!;
    for (const [id, p] of rightTree) out.set(id, { x: p.x + r.width / 2 + 90, y: p.y - rightBox.y - rightBox.height / 2 });
    const leftTree = layoutTree(left, children, size, { x: 0, y: 0 });
    const leftBox = unionRect([...leftTree].map(([id, p]) => ({ ...size.get(id)!, ...p })));
    if (leftBox) {
      // Mirror: deeper levels further left.
      for (const [id, p] of leftTree) {
        const s = size.get(id)!;
        out.set(id, { x: -(p.x - leftBox.x) - s.width - r.width / 2 - 90, y: p.y - leftBox.y - leftBox.height / 2 });
      }
    }
    return;
  }
  for (const [id, p] of layoutTree(roots, children, size, { x: 0, y: 0 })) out.set(id, p);
}

function layoutFlow(ids: string[], children: Map<string, string[]>, links: (readonly [string | undefined, string | undefined])[], size: Map<string, Rect>, out: Map<string, Point>) {
  const inSet = new Set(ids);
  const next = new Map<string, string[]>();
  const add = (a?: string, b?: string) => {
    if (!a || !b || !inSet.has(a) || !inSet.has(b) || a === b) return;
    next.set(a, [...(next.get(a) ?? []), b]);
  };
  for (const [a, kids] of children) for (const b of kids) add(a, b);
  for (const [a, b] of links) add(a, b);
  // Longest-path levels, ignoring back edges (loops).
  const level = new Map<string, number>();
  const visiting = new Set<string>();
  const depth = (id: string): number => {
    if (level.has(id)) return level.get(id)!;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    let best = 0;
    for (const [a, kids] of next) if (kids.includes(id) && !visiting.has(a)) best = Math.max(best, depth(a) + 1);
    visiting.delete(id);
    level.set(id, best);
    return best;
  };
  ids.forEach(depth);
  const rows = new Map<number, string[]>();
  for (const id of ids) rows.set(level.get(id)!, [...(rows.get(level.get(id)!) ?? []), id]);
  let y = 0;
  for (const row of [...rows.keys()].sort((a, b) => a - b)) {
    const items = rows.get(row)!;
    const width = items.reduce((s, id) => s + size.get(id)!.width, 0) + GAP * (items.length - 1);
    let x = -width / 2;
    const height = Math.max(...items.map((id) => size.get(id)!.height));
    for (const id of items) {
      const s = size.get(id)!;
      out.set(id, { x, y: y + (height - s.height) / 2 });
      x += s.width + GAP;
    }
    y += height + 70;
  }
}

function layoutColumns(ids: string[], groupOf: (id: string) => string | undefined, size: Map<string, Rect>, out: Map<string, Point>, addFrame: (node: CanvasNode) => void) {
  const columns = new Map<string, string[]>();
  for (const id of ids) {
    const label = groupOf(id) ?? "Ideas";
    columns.set(label, [...(columns.get(label) ?? []), id]);
  }
  const pad = 24;
  let x = 0;
  const colors: Tone[] = ["gray", "blue", "green", "purple", "orange", "pink"];
  let index = 0;
  for (const [label, items] of columns) {
    const width = Math.max(...items.map((id) => size.get(id)!.width)) + pad * 2;
    let y = pad + 20;
    for (const id of items) {
      out.set(id, { x: x + pad, y });
      y += size.get(id)!.height + 16;
    }
    const frame: CanvasNode = { id: newId("g"), type: "group", x, y: 0, width, height: y + pad - 16, label, color: colors[index++ % colors.length] };
    size.set(frame.id, rectOf(frame));
    out.set(frame.id, { x, y: 0 });
    addFrame(frame);
    x += width + GAP;
  }
}

/** The one-line result shown after a run. */
export function planSummary(result: PlanResult | null, reply?: string): string {
  if (!result) return reply || "Nothing to change.";
  const parts: string[] = [];
  if (result.added) parts.push(`${result.added} ${result.added === 1 ? "card" : "cards"} added`);
  if (result.updated) parts.push(`${result.updated} rewritten`);
  if (result.grouped) parts.push(`${result.grouped} ${result.grouped === 1 ? "group" : "groups"}`);
  if (result.linked) parts.push(`${result.linked} ${result.linked === 1 ? "link" : "links"}`);
  const done = parts.join(" · ");
  return reply ? `${reply} (${done})` : done.charAt(0).toUpperCase() + done.slice(1);
}
