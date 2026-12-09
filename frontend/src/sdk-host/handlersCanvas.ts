/**
 * canvas.* — custom card types (contributions, like node types) and reading or changing an
 * open canvas. Changes go through the canvas editor's own history (components/canvas/
 * canvasBridge), so each call is one undo step and saves like the user's own edits.
 */
import { canvasHost, waitForCanvasHost } from "../components/canvas/canvasBridge";
import type { CanvasHost } from "../components/canvas/canvasBridge";
import { DEFAULT_SIZE, MIN_SIZE, SHAPES, cleanColor, clipOf, emptyCanvas, newId, nodeById, removeItems, updateNodes, type ShapeKind } from "../components/canvas/canvasModel";
import type { CanvasDoc, CanvasEdge, CanvasNode } from "../components/canvas/canvasModel";
import { CARD_SIZE, LIMITS, TYPE_ID, contributions, normalizeCardType, upsert } from "../lib/contributions";
import type { CardTypeDef, ContributionOwner } from "../lib/contributions";
import { displayTitle, kindOfMeta, requireMeta, store } from "./handlers";
import type { CallContext } from "./handlers";
import { contributionTarget, editSet, ownerInfo, ownerOf, typeClash } from "./handlersUi";
import type { CanvasBuildResult, CanvasCardInfo, CanvasCardInput, CanvasCardPatch, CanvasInfo, CanvasLinkInfo, CanvasTemplateInfo, CardTypeInfo } from "./types";
import { findTemplate, loadUserTemplates, templateEntries, userTemplates } from "../components/canvas/canvasUserTemplates";
import { applyPlan, planFrom } from "../components/canvas/canvasAi";
import { parsePageIcon } from "../components/PageIcon";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Params = Record<string, any>;
type Handler = (params: Params, ctx: CallContext) => unknown;

/** Largest custom card data, as JSON. */
export const CARD_DATA_MAX = 256 * 1024;
const MAX_SIZE = 10_000;
const ADD_KINDS = new Set<CanvasCardInput["type"]>(["text", "note", "shape", "page", "link", "embed", "image", "group", "custom", "icon"]);

/** An icon sticker's value, normalized ("🚀" → "emoji:🚀", "rocket" → "lucide:rocket"). */
function iconOf(value: unknown, what: string): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === "" || value === null) return null;
  const parsed = typeof value === "string" ? parsePageIcon(value) : null;
  if (!parsed) throw new Error(`${what} must be "emoji:<emoji>", "lucide:<icon-name>" (optionally ":#rrggbb") or an emoji.`);
  if (parsed.kind === "emoji") return `emoji:${parsed.char}`;
  if (parsed.kind === "lucide") return `lucide:${parsed.name}${parsed.color ? `:${parsed.color}` : ""}`;
  return (value as string).trim();
}

// ── card types ────────────────────────────────────────────────────────────

export function cardTypeInfo(def: CardTypeDef, owner: ContributionOwner): CardTypeInfo {
  return {
    type: def.type,
    title: def.title,
    ...(def.description ? { description: def.description } : {}),
    ...(def.icon ? { icon: def.icon } : {}),
    width: def.width ?? CARD_SIZE.width,
    height: def.height ?? CARD_SIZE.height,
    resizable: def.resizable !== false,
    keepRatio: def.keepRatio === true,
    owner: ownerInfo(owner),
  };
}

// ── finding the canvas ────────────────────────────────────────────────────

async function hostFor(pageId: unknown): Promise<CanvasHost> {
  if (typeof pageId === "string" && pageId) {
    const meta = requireMeta(pageId, "Canvas");
    if (meta.kind !== "canvas") throw new Error(`"${displayTitle(pageId)}" is a ${kindOfMeta(meta)}, not a canvas.`);
    if (meta.deletedAt) throw new Error(`"${displayTitle(pageId)}" is in the trash. Restore it first.`);
    const open = canvasHost(pageId);
    if (open) return open;
    await store().selectPage(pageId);
    const host = await waitForCanvasHost(pageId);
    if (!host) throw new Error(`The canvas "${displayTitle(pageId)}" did not open. Open it with navigation.openPage and try again.`);
    return host;
  }
  const host = canvasHost();
  if (!host) throw new Error('No canvas is open. Open one with navigation.openPage, or pass pageId (pages.list shows canvases as kind "canvas").');
  return host;
}

// ── validation ────────────────────────────────────────────────────────────

function finiteOr(value: unknown, what: string): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${what} must be a finite number.`);
  return Math.round(value);
}

function sizeOf(value: unknown, min: number, what: string): number | undefined {
  const n = finiteOr(value, what);
  return n === undefined ? undefined : Math.max(min, Math.min(MAX_SIZE, n));
}

function colorOf(value: unknown): CanvasNode["color"] | null | undefined {
  if (value === undefined) return undefined;
  if (value === "" || value === null || value === "default") return null;
  const color = cleanColor(value);
  if (!color) throw new Error(`"${String(value)}" is not a card color. Use a tone (gray, brown, orange, yellow, green, blue, purple, pink, red) or #rrggbb.`);
  return color;
}

function textOf(value: unknown, max: number, what: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw new Error(`${what} must be a string.`);
  if (value.length > max) throw new Error(`${what} is longer than ${max} characters.`);
  return value;
}

function urlOf(value: unknown): string | undefined {
  const url = textOf(value, 2000, "url")?.trim();
  if (url === undefined || url === "") return url;
  if (/^\s*(javascript|vbscript|file):/i.test(url)) throw new Error(`"${url.slice(0, 80)}" is not a web address (https://…).`);
  return url;
}

/** A JSON object up to CARD_DATA_MAX, cloned. */
export function cardDataOf(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Card data must be a JSON object, e.g. { value: 1 }.");
  let text: string | undefined;
  try {
    text = JSON.stringify(value);
  } catch {
    throw new Error("Card data must be plain JSON (no cycles, functions or BigInts).");
  }
  if (!text) throw new Error("Card data must be a JSON object.");
  if (text.length > CARD_DATA_MAX) throw new Error(`Card data is larger than ${CARD_DATA_MAX / 1024} KB.`);
  return JSON.parse(text) as Record<string, unknown>;
}

function requireNode(doc: CanvasDoc, id: unknown, pageId: string): CanvasNode {
  const node = typeof id === "string" ? nodeById(doc, id) : undefined;
  if (!node) throw new Error(`No card "${String(id)}" on "${displayTitle(pageId)}". canvas.read lists its cards.`);
  return node;
}

function setOrClear<K extends keyof CanvasNode>(out: Partial<CanvasNode>, key: K, value: CanvasNode[K] | "" | null | undefined) {
  if (value === undefined) return;
  out[key] = (value === "" || value === null ? undefined : value) as CanvasNode[K];
}

// ── reading ───────────────────────────────────────────────────────────────

function shapeOf(value: unknown, field: string): ShapeKind {
  if (typeof value === "string" && (SHAPES as string[]).includes(value)) return value as ShapeKind;
  throw new Error(`${field} must be one of ${SHAPES.join(", ")}.`);
}

function cardInfo(node: CanvasNode): CanvasCardInfo {
  const info: CanvasCardInfo = { id: node.id, type: node.type, x: node.x, y: node.y, width: node.width, height: node.height };
  if (node.text !== undefined) info.text = node.text;
  if (node.type === "shape") info.shape = node.shape ?? "rounded";
  if (node.color) info.color = node.color;
  if (node.pageId) info.pageId = node.pageId;
  if (node.url) info.url = node.url;
  if (node.title) info.title = node.title;
  if (node.label) info.label = node.label;
  if (node.icon) info.icon = node.icon;
  if (node.locked) info.locked = true;
  if (node.cardType) info.cardType = node.cardType;
  if (node.data) info.data = node.data;
  return info;
}

function linkInfo(edge: CanvasEdge): CanvasLinkInfo {
  return { id: edge.id, from: edge.fromNode, to: edge.toNode, ...(edge.label ? { label: edge.label } : {}), ...(edge.color ? { color: edge.color } : {}) };
}

// ── adding ────────────────────────────────────────────────────────────────

interface Planned {
  type: CanvasNode["type"];
  x?: number;
  y?: number;
  width: number;
  height: number;
  extra: Partial<CanvasNode>;
}

function plan(input: unknown, index: number): Planned {
  if (!input || typeof input !== "object") throw new Error(`cards[${index}] must be an object.`);
  const card = input as Partial<CanvasCardInput> & Record<string, unknown>;
  const type = card.type;
  if (!type || !ADD_KINDS.has(type)) throw new Error(`cards[${index}].type must be one of ${[...ADD_KINDS].join(", ")}.`);
  const extra: Partial<CanvasNode> = {};
  let width = DEFAULT_SIZE[type].width;
  let height = DEFAULT_SIZE[type].height;

  const text = textOf(card.text, 20_000, `cards[${index}].text`);
  if (text !== undefined) extra.text = text;
  const title = textOf(card.title, 300, `cards[${index}].title`);
  if (title) extra.title = title;
  const label = textOf(card.label, 200, `cards[${index}].label`);
  if (label) extra.label = label;
  const url = urlOf(card.url);
  if (url) extra.url = url;
  const color = colorOf(card.color);
  if (color) extra.color = color;
  if (card.shape !== undefined) {
    if (type !== "shape") throw new Error(`cards[${index}]: shape is only for shape cards.`);
    extra.shape = shapeOf(card.shape, `cards[${index}].shape`);
  }

  if (type === "page") {
    if (typeof card.pageId !== "string" || !card.pageId) throw new Error(`cards[${index}]: page cards need a pageId.`);
    const meta = requireMeta(card.pageId);
    if (meta.deletedAt) throw new Error(`"${displayTitle(meta.id)}" is in the trash.`);
    extra.pageId = meta.id;
  }
  if ((type === "link" || type === "embed" || type === "image") && !url) throw new Error(`cards[${index}]: ${type} cards need a url.`);
  const icon = iconOf(card.icon, `cards[${index}].icon`);
  if (type === "icon") {
    if (!icon) throw new Error(`cards[${index}]: icon cards need an icon, like "emoji:🚀" or "lucide:rocket".`);
    extra.icon = icon;
  } else if (icon) throw new Error(`cards[${index}]: icon is only for icon cards.`);
  if (type === "custom") {
    const def = typeof card.cardType === "string" ? contributions.current().cardTypeMap.get(card.cardType) : undefined;
    if (!def) {
      const known = contributions.current().cardTypes.map((item) => item.type).join(", ") || "none";
      throw new Error(`cards[${index}]: no card type "${String(card.cardType ?? "")}". Registered: ${known}. Add one with canvas.registerCardType.`);
    }
    extra.cardType = def.type;
    const seed = card.data !== undefined ? card.data : def.defaultData;
    extra.data = seed === undefined || seed === null ? {} : cardDataOf(seed);
    width = def.width ?? CARD_SIZE.width;
    height = def.height ?? CARD_SIZE.height;
  } else if (card.cardType !== undefined || card.data !== undefined) {
    throw new Error(`cards[${index}]: cardType and data are only for custom cards.`);
  }

  width = sizeOf(card.width, MIN_SIZE[type].width, `cards[${index}].width`) ?? width;
  height = sizeOf(card.height, MIN_SIZE[type].height, `cards[${index}].height`) ?? height;
  const x = finiteOr(card.x, `cards[${index}].x`);
  const y = finiteOr(card.y, `cards[${index}].y`);
  if ((x === undefined) !== (y === undefined)) throw new Error(`cards[${index}]: give both x and y, or neither.`);
  return { type, x, y, width, height, extra };
}

/** Cards without a position go in a row at a free spot near the middle of the view. */
function place(host: CanvasHost, planned: Planned[]): CanvasNode[] {
  const GAP = 40;
  const loose = planned.filter((item) => item.x === undefined);
  let cursor = { x: 0, y: 0 };
  if (loose.length) {
    const rowWidth = loose.reduce((sum, item) => sum + item.width, 0) + GAP * (loose.length - 1);
    const rowHeight = Math.max(...loose.map((item) => item.height));
    cursor = host.freeSpot(rowWidth, rowHeight);
  }
  return planned.map((item) => {
    let x = item.x;
    let y = item.y;
    if (x === undefined || y === undefined) {
      x = Math.round(cursor.x);
      y = Math.round(cursor.y);
      cursor = { x: cursor.x + item.width + GAP, y: cursor.y };
    }
    const size = { width: item.width, height: item.height };
    const node = host.makeNode(item.type, { x: x + item.width / 2, y: y + item.height / 2 }, { ...item.extra, ...size });
    return { ...node, ...item.extra, x, y, ...size, id: node.id || newId("n") };
  });
}

// ── handlers ──────────────────────────────────────────────────────────────

export const CANVAS_HANDLERS: Record<string, Handler> = {
  "canvas.registerCardType": async (p, ctx) => {
    if (!TYPE_ID.test(String(p.type ?? ""))) throw new Error('Card type ids are lowercase letters, digits, dots, dashes and underscores (max 64), e.g. "acme.counter".');
    if (p.defaultData !== undefined && p.defaultData !== null) cardDataOf(p.defaultData);
    const def = normalizeCardType(p);
    if (!def) throw new Error("A card type needs a type, a title and html.");
    const target = contributionTarget(ctx, p.layer);
    const owner = ownerOf(target);
    typeClash("cardTypes", def.type, owner);
    await editSet(target, ctx, (set) => {
      set.cardTypes = upsert(set.cardTypes ?? [], def, (item) => item.type, LIMITS.cardTypes, "card types");
    });
    return cardTypeInfo(def, owner);
  },
  "canvas.unregisterCardType": async (p, ctx) => {
    const target = contributionTarget(ctx, p.layer);
    let found = false;
    await editSet(target, ctx, (set) => {
      const list = set.cardTypes ?? [];
      found = list.some((item) => item.type === p.type);
      set.cardTypes = list.filter((item) => item.type !== p.type);
    });
    if (!found) throw new Error(`No card type "${p.type}" here. canvas.listCardTypes shows every type and its owner.`);
  },
  "canvas.listCardTypes": (): CardTypeInfo[] => contributions.current().cardTypes.map((def) => cardTypeInfo(def, def.owner)),

  "canvas.read": async (p): Promise<CanvasInfo> => {
    const host = await hostFor(p.pageId);
    const doc = host.read();
    const ids = new Set(doc.nodes.map((node) => node.id));
    return { pageId: host.pageId, title: displayTitle(host.pageId), cards: doc.nodes.map(cardInfo), links: doc.edges.map(linkInfo), selected: host.selection().filter((id) => ids.has(id)) };
  },

  "canvas.build": async (p): Promise<CanvasBuildResult> => {
    const plan = planFrom(p);
    if (!plan || (!plan.cards.length && !plan.links.length && !plan.updates.length && !plan.groups.length)) throw new Error("Nothing to build: give cards, links, updates or groups.");
    const host = await hostFor(p.pageId);
    const before = host.read();
    const result = applyPlan(before, plan, { freeSpot: (size) => host.freeSpot(size.width, size.height) });
    if (!result) {
      const missing = plan.updates.map((u) => u.id).concat(plan.groups.flatMap((g) => g.cards)).filter((id) => !before.nodes.some((n) => n.id === id));
      throw new Error(missing.length ? `Not on "${displayTitle(host.pageId)}": ${missing.slice(0, 5).join(", ")}. canvas.read lists its card ids.` : "Nothing changed: the cards already say that, or the ones named are locked.");
    }
    host.apply(() => result.doc);
    if (p.select !== false) host.reveal(result.touched);
    return { ids: result.ids, added: result.added, updated: result.updated, linked: result.linked, grouped: result.grouped, ...(result.skipped.length ? { skipped: result.skipped } : {}) };
  },

  "canvas.addCards": async (p): Promise<string[]> => {
    const inputs: unknown[] = Array.isArray(p.cards) ? p.cards : [];
    if (!inputs.length) throw new Error("Give at least one card.");
    if (inputs.length > 100) throw new Error("At most 100 cards per call.");
    const planned = inputs.map(plan);
    const host = await hostFor(p.pageId);
    const nodes = place(host, planned);
    host.apply((doc) => ({ ...doc, nodes: [...doc.nodes, ...nodes] }));
    const ids = nodes.map((node) => node.id);
    if (p.select === true) host.reveal(ids);
    return ids;
  },

  "canvas.updateCard": async (p) => {
    const host = await hostFor(p.pageId);
    const node = requireNode(host.read(), p.id, host.pageId);
    const patch = (p.patch ?? {}) as CanvasCardPatch;
    const out: Partial<CanvasNode> = {};
    setOrClear(out, "text", textOf(patch.text, 20_000, "patch.text"));
    setOrClear(out, "title", textOf(patch.title, 300, "patch.title"));
    setOrClear(out, "label", textOf(patch.label, 200, "patch.label"));
    if (patch.icon !== undefined) {
      if (node.type !== "icon") throw new Error("patch.icon is only for icon cards.");
      const icon = iconOf(patch.icon, "patch.icon");
      if (!icon) throw new Error("An icon card needs an icon.");
      out.icon = icon;
    }
    if (patch.shape !== undefined) {
      if (node.type !== "shape") throw new Error(`"${node.id}" is a ${node.type} card; only shape cards have a shape.`);
      out.shape = shapeOf(patch.shape, "patch.shape");
    }
    setOrClear(out, "url", urlOf(patch.url));
    setOrClear(out, "color", colorOf(patch.color));
    const x = finiteOr(patch.x, "patch.x");
    if (x !== undefined) out.x = x;
    const y = finiteOr(patch.y, "patch.y");
    if (y !== undefined) out.y = y;
    const width = sizeOf(patch.width, MIN_SIZE[node.type].width, "patch.width");
    if (width !== undefined) out.width = width;
    const height = sizeOf(patch.height, MIN_SIZE[node.type].height, "patch.height");
    if (height !== undefined) out.height = height;
    if (patch.locked !== undefined) out.locked = patch.locked === true ? true : undefined;
    if (patch.data !== undefined) {
      if (node.type !== "custom") throw new Error(`"${node.id}" is a ${node.type} card; only custom cards have data.`);
      out.data = cardDataOf(patch.data);
    }
    if (!Object.keys(out).length) return;
    host.apply((doc) => updateNodes(doc, [node.id], out));
  },

  "canvas.removeCards": async (p) => {
    const ids: unknown[] = Array.isArray(p.ids) ? p.ids : [];
    if (!ids.length) return;
    const host = await hostFor(p.pageId);
    const doc = host.read();
    const nodeIds = new Set(doc.nodes.map((node) => node.id));
    const edgeIds = new Set(doc.edges.map((edge) => edge.id));
    const missing = ids.filter((id) => typeof id !== "string" || (!nodeIds.has(id) && !edgeIds.has(id)));
    if (missing.length) throw new Error(`Not on "${displayTitle(host.pageId)}": ${missing.slice(0, 5).map(String).join(", ")}. canvas.read lists its cards and links.`);
    const set = new Set(ids as string[]);
    host.apply((current) => removeItems(current, [...set].filter((id) => nodeIds.has(id)), [...set].filter((id) => edgeIds.has(id))));
  },

  "canvas.connect": async (p): Promise<string> => {
    const host = await hostFor(p.pageId);
    const doc = host.read();
    const from = requireNode(doc, p.from, host.pageId);
    const to = requireNode(doc, p.to, host.pageId);
    if (from.id === to.id) throw new Error("A line needs two different cards.");
    const edge: CanvasEdge = { id: newId("e"), fromNode: from.id, toNode: to.id };
    const label = textOf(p.label, 200, "label")?.trim();
    if (label) edge.label = label;
    const color = colorOf(p.color);
    if (color) edge.color = color;
    host.apply((current) => ({ ...current, edges: [...current.edges, edge] }));
    return edge.id;
  },

  // ── templates ──

  "canvas.listTemplates": async (): Promise<CanvasTemplateInfo[]> => {
    await loadUserTemplates();
    return templateEntries().map((t) => ({ id: t.id, name: t.name, description: t.description, builtIn: t.builtIn, source: t.source, cards: t.cards }));
  },

  "canvas.insertTemplate": async (p): Promise<string[]> => {
    await loadUserTemplates();
    const id = typeof p.template === "string" ? p.template : "";
    if (!findTemplate(id)) throw new Error(`No template "${id}". canvas.listTemplates lists them.`);
    const host = await hostFor(p.pageId);
    if (!host.insertTemplate) throw new Error("This canvas can't take templates.");
    const at = typeof p.x === "number" && typeof p.y === "number" && Number.isFinite(p.x) && Number.isFinite(p.y) ? { x: p.x, y: p.y } : undefined;
    return (await host.insertTemplate(id, at)) ?? [];
  },

  "canvas.saveTemplate": async (p, ctx): Promise<string> => {
    await loadUserTemplates();
    const name = textOf(p.name, 80, "name")?.trim();
    if (!name) throw new Error("Give the template a name.");
    const description = textOf(p.description, 240, "description")?.trim() ?? "";
    const replace = typeof p.id === "string" && p.id ? p.id : undefined;
    const existing = replace ? userTemplates.get().templates.find((t) => t.id === replace) : undefined;
    if (replace && !existing) throw new Error(`No saved template "${replace}". Built-in templates can't be replaced; leave out id to save a new one.`);
    const source = ctx.caller === "assistant" ? "assistant" : "user";
    const hasCards = Array.isArray(p.cards) && p.cards.length > 0;
    const hasIds = Array.isArray(p.cardIds) && p.cardIds.length > 0;

    if (existing && !hasCards && !hasIds) {
      await userTemplates.rename(existing.id, name, p.description === undefined ? undefined : description);
      return existing.id;
    }

    let nodes: CanvasNode[];
    let edges: CanvasEdge[];
    if (hasCards) {
      const plan = planFrom({ layout: p.layout, cards: p.cards, links: p.links });
      if (!plan || !plan.cards.length) throw new Error("Give the template at least one card.");
      const built = applyPlan(emptyCanvas(), plan, { freeSpot: () => ({ x: 0, y: 0 }) });
      if (!built || !built.doc.nodes.length) throw new Error("Give the template at least one card.");
      nodes = built.doc.nodes;
      edges = built.doc.edges;
    } else {
      const host = await hostFor(p.pageId);
      const doc = host.read();
      let ids: string[];
      if (hasIds) {
        const missing = (p.cardIds as unknown[]).filter((id) => typeof id !== "string" || !nodeById(doc, id));
        if (missing.length) throw new Error(`Not on "${displayTitle(host.pageId)}": ${missing.slice(0, 5).join(", ")}. canvas.read lists its card ids.`);
        ids = p.cardIds as string[];
      } else {
        const selected = host.selection();
        ids = selected.length ? selected : doc.nodes.map((n) => n.id);
      }
      if (!ids.length) throw new Error("The canvas is empty: give cardIds or cards.");
      const clip = clipOf(doc, ids);
      nodes = clip.nodes;
      edges = clip.edges;
    }
    return userTemplates.save({ id: existing?.id, name, description, nodes, edges, source });
  },

  "canvas.removeTemplate": async (p): Promise<void> => {
    await loadUserTemplates();
    const id = typeof p.template === "string" ? p.template : "";
    if (!(await userTemplates.remove(id))) throw new Error(findTemplate(id) ? `"${id}" is already hidden.` : `No template "${id}". canvas.listTemplates lists them.`);
  },
};
