// Graph view of a database: rows are nodes, relations and page links are edges.
// Pure logic (config resolution, edges, colours, sizes, search) so it can be tested
// without a canvas; DbGraphView.tsx draws the result with the workspace graph engine.

import { isNumberProperty } from "../../lib/chartData";
import {
  TITLE_ID,
  cellText,
  cellValue,
  hasOptions,
  relationIds,
  type DatabaseRow,
  type DatabaseSchema,
  type DatabaseView,
  type GraphLabels,
  type OptionColor,
  type Property,
  type SelectOption,
} from "../../lib/database";
import { CANVAS_TONE_NAMES, type GraphColorGroup, type GraphLink, type GraphModel, type GraphNode } from "../graph/graphData";

export const GRAPH_INLINE_HEIGHT = 420;
export const GRAPH_MIN_HEIGHT = 240;
export const GRAPH_MAX_HEIGHT = 900;
/** Prefix of the hub node ids made for "group by" options. Page ids never start with it. */
export const HUB_PREFIX = "hub:";

export type GraphSizeMode = "connections" | "uniform";

/** Every graph setting, filled in and checked against the schema. */
export interface ResolvedGraphConfig {
  /** Relation property ids that draw edges (only ones that exist). */
  relations: string[];
  pageLinks: boolean;
  outside: boolean;
  /** Option property id, or "" for no colour. */
  colorBy: string;
  /** "connections", "uniform", or a number property id. */
  sizeBy: string;
  /** Option property id, or "" for no hubs. */
  groupBy: string;
  /** Property id shown as the label (TITLE_ID for the title). */
  label: string;
  labels: GraphLabels;
  orphans: boolean;
  arrows: boolean;
  spacing: number;
  height: number;
  /** A height was chosen. Page databases then use it instead of filling the pane. */
  fixedHeight: boolean;
}

/** The layout settings' size presets. Page databases also offer "fill" (no height): the rest of the pane. */
export const GRAPH_SIZES = [
  { id: "small", name: "S", title: "Small", height: 300 },
  { id: "medium", name: "M", title: "Medium", height: GRAPH_INLINE_HEIGHT },
  { id: "large", name: "L", title: "Large", height: 640 },
] as const;

/** The preset a height matches, if any. */
export function graphSizeOf(config: Pick<ResolvedGraphConfig, "height" | "fixedHeight">, inline: boolean): string {
  if (!config.fixedHeight && !inline) return "fill";
  return GRAPH_SIZES.find((size) => size.height === config.height)?.id ?? "";
}

/** Properties whose options can colour or group nodes. */
export function graphOptionProperties(schema: DatabaseSchema): Property[] {
  return schema.properties.filter((p) => hasOptions(p.type));
}

/** Relation properties (edges between rows, or out to another database). */
export function graphRelationProperties(schema: DatabaseSchema): Property[] {
  return schema.properties.filter((p) => p.type === "relation");
}

/** Properties that can size nodes. */
export function graphNumberProperties(schema: DatabaseSchema): Property[] {
  return schema.properties.filter((p) => isNumberProperty(p));
}

/** Properties that can label nodes: anything with a text form, title first. */
export function graphLabelProperties(schema: DatabaseSchema): Property[] {
  return [{ id: TITLE_ID, name: schema.titleName || "Name", type: "text" }, ...schema.properties.filter((p) => p.type !== "button")];
}

function clamp(value: number, min: number, max: number) {
  return value < min ? min : value > max ? max : value;
}

/** The view's graph settings with defaults, dropping anything that no longer fits the schema. */
export function graphConfigOf(view: Pick<DatabaseView, "graph">, schema: DatabaseSchema): ResolvedGraphConfig {
  const raw = view.graph ?? {};
  const byId = new Map(schema.properties.map((p) => [p.id, p]));
  const isOption = (id: unknown): id is string => typeof id === "string" && !!byId.get(id) && hasOptions(byId.get(id)!.type);
  const relationProps = graphRelationProperties(schema).map((p) => p.id);
  const relations = Array.isArray(raw.relations) ? relationProps.filter((id) => raw.relations!.includes(id)) : relationProps;
  const firstOption = schema.properties.find((p) => p.type === "status" || p.type === "select")?.id ?? "";
  const colorBy = raw.colorBy === undefined ? firstOption : isOption(raw.colorBy) ? raw.colorBy : "";
  const groupBy = isOption(raw.groupBy) ? raw.groupBy : "";
  const sizeBy =
    raw.sizeBy === "uniform" || raw.sizeBy === "connections" ? raw.sizeBy : typeof raw.sizeBy === "string" && isNumberProperty(byId.get(raw.sizeBy)) ? raw.sizeBy : "connections";
  const label = typeof raw.label === "string" && (raw.label === TITLE_ID || (byId.has(raw.label) && byId.get(raw.label)!.type !== "button")) ? raw.label : TITLE_ID;
  const labels: GraphLabels = raw.labels === "all" || raw.labels === "none" ? raw.labels : "auto";
  const spacing = typeof raw.spacing === "number" && Number.isFinite(raw.spacing) ? clamp(raw.spacing, 0.5, 2) : 1;
  const fixedHeight = typeof raw.height === "number" && Number.isFinite(raw.height);
  const height = fixedHeight ? Math.round(clamp(raw.height!, GRAPH_MIN_HEIGHT, GRAPH_MAX_HEIGHT)) : GRAPH_INLINE_HEIGHT;
  return {
    relations,
    pageLinks: raw.pageLinks !== false,
    outside: raw.outside !== false,
    colorBy,
    sizeBy,
    groupBy,
    label,
    labels,
    orphans: raw.orphans !== false,
    arrows: raw.arrows === true,
    spacing,
    height,
    fixedHeight,
  };
}

/** Canvas tone index of an option colour; the default (uncoloured) option uses the neutral node colour (-1). */
export function optionTone(color: OptionColor | undefined): number {
  if (!color || color === "default") return -1;
  return (CANVAS_TONE_NAMES as readonly string[]).indexOf(color);
}

/** The options a row has for an option property, in the property's option order. */
export function rowOptions(row: DatabaseRow, property: Property): SelectOption[] {
  const options = property.options ?? [];
  if (!options.length) return [];
  const value = cellValue(row, property);
  const ids = Array.isArray(value) ? value : typeof value === "string" && value ? [value] : [];
  if (!ids.length) return [];
  return options.filter((option) => ids.includes(option.id));
}

/** Number of a numeric cell (formulas and rollups included), or undefined. */
export function rowNumber(row: DatabaseRow, property: Property): number | undefined {
  const value = cellValue(row, property);
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
  return undefined;
}

export const SIZE_MIN = 3.6;
export const SIZE_MAX = 15;
/** Rows without a value when sizing by a number: a small dot, below the smallest value. */
export const SIZE_EMPTY = 2.8;
export const SIZE_UNIFORM = 5.2;

/**
 * Radius for each value on a square-root scale between SIZE_MIN and SIZE_MAX, so the
 * area grows with the value. Equal values sit in the middle; missing ones get SIZE_EMPTY.
 */
export function sizeScale(values: (number | undefined)[]): number[] {
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (v === undefined) continue;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return values.map((v) => {
    if (v === undefined) return SIZE_EMPTY;
    if (!(max > min)) return (SIZE_MIN + SIZE_MAX) / 2 - 2;
    return SIZE_MIN + Math.sqrt((v - min) / (max - min)) * (SIZE_MAX - SIZE_MIN);
  });
}

export interface PageLinkInput {
  source: string;
  target: string;
}

export interface OutsidePage {
  title: string;
  icon?: string;
}

export interface RowGraphInput {
  /** Rows the view shows (after its filters, sorts and search). */
  rows: DatabaseRow[];
  schema: DatabaseSchema;
  config: ResolvedGraphConfig;
  /** Page links in the workspace: source links to (or mentions) target. */
  pageLinks?: readonly PageLinkInput[];
  /** Every row of this database, shown or not: rows the filters hide never come back as outside nodes. */
  databaseRowIds?: ReadonlySet<string>;
  /** A page outside the database, or undefined when it is gone (trashed, deleted). */
  lookup?: (id: string) => OutsidePage | undefined;
}

export type RowGraphNodeKind = "row" | "outside" | "hub";

export interface RowGraph {
  model: GraphModel;
  /** Node id -> canvas tone index. */
  tones: Map<string, number>;
  /** Legend entries for the colour property: one per option used, plus "No value" (key ""). */
  colorGroups: GraphColorGroup[];
  kinds: Map<string, RowGraphNodeKind>;
  /** Hub node id -> option id. */
  hubOption: Map<string, string>;
  /** pairKey(a, b) -> what joins the pair (relation names, PAGE_LINK_VIA). */
  via: Map<string, string[]>;
  /** Text searched by find, lower case, per node. */
  searchText: Map<string, string>;
  /** Edges drawn from relations and from page links (a pair joined by both counts in each). */
  relationEdges: number;
  pageLinkEdges: number;
  /** Rows with no relation or page link to another node shown. */
  orphanRows: number;
  /** Of those, how many are hidden by "show unconnected rows" being off. */
  hiddenOrphans: number;
  /** Rows shown. */
  rowCount: number;
  outsideCount: number;
}

interface PairEdge {
  source: string;
  target: string;
  forward: boolean;
  backward: boolean;
  relation: boolean;
  link: boolean;
  /** What joins the pair: relation property names, and PAGE_LINK_VIA for a link or mention. */
  via: Set<string>;
}

/** The `via` entry of a page link or mention. */
export const PAGE_LINK_VIA = "Page link";

/** Key of an unordered node pair, for RowGraph.via. */
export function pairKey(a: string, b: string): string {
  return a < b ? `${a}\u0001${b}` : `${b}\u0001${a}`;
}

/** Builds the graph of a database view. */
export function buildRowGraph(input: RowGraphInput): RowGraph {
  const { rows, schema, config } = input;
  const byId = new Map(schema.properties.map((p) => [p.id, p]));
  const shown = new Map(rows.map((row) => [row.id, row]));
  const dbRows = input.databaseRowIds;
  const outside = new Map<string, OutsidePage>();
  const pairs = new Map<string, PairEdge>();

  const addEdge = (from: string, to: string, origin: "relation" | "link", via: string) => {
    if (from === to) return;
    const key = pairKey(from, to);
    let edge = pairs.get(key);
    if (!edge) {
      edge = { source: from, target: to, forward: false, backward: false, relation: false, link: false, via: new Set() };
      pairs.set(key, edge);
    }
    edge.via.add(via);
    if (edge.source === from) edge.forward = true;
    else edge.backward = true;
    if (origin === "relation") edge.relation = true;
    else edge.link = true;
  };

  // Relations: row -> each related page. Shown rows join directly; pages outside the database become faint nodes.
  const relationProps = config.relations.map((id) => byId.get(id)).filter((p): p is Property => !!p && p.type === "relation");
  for (const row of rows) {
    for (const property of relationProps) {
      for (const id of relationIds(row.values[property.id])) {
        if (shown.has(id)) {
          addEdge(row.id, id, "relation", property.name || "Relation");
          continue;
        }
        if (!config.outside || dbRows?.has(id)) continue;
        let page = outside.get(id);
        if (!page) {
          page = input.lookup?.(id);
          if (!page) continue;
          outside.set(id, page);
        }
        addEdge(row.id, id, "relation", property.name || "Relation");
      }
    }
  }

  // Page links and mentions between rows shown.
  if (config.pageLinks && input.pageLinks) {
    for (const link of input.pageLinks) if (shown.has(link.source) && shown.has(link.target)) addEdge(link.source, link.target, "link", PAGE_LINK_VIA);
  }

  const linkCount = new Map<string, number>();
  let relationEdges = 0;
  let pageLinkEdges = 0;
  for (const edge of pairs.values()) {
    linkCount.set(edge.source, (linkCount.get(edge.source) ?? 0) + 1);
    linkCount.set(edge.target, (linkCount.get(edge.target) ?? 0) + 1);
    if (edge.relation) relationEdges++;
    if (edge.link) pageLinkEdges++;
  }

  let orphanRows = 0;
  let hiddenOrphans = 0;
  const visibleRows: DatabaseRow[] = [];
  for (const row of rows) {
    if (!linkCount.get(row.id)) {
      orphanRows++;
      if (!config.orphans) {
        hiddenOrphans++;
        continue;
      }
    }
    visibleRows.push(row);
  }

  // Node sizes.
  const radius = new Map<string, number>();
  if (config.sizeBy === "uniform") {
    for (const row of visibleRows) radius.set(row.id, SIZE_UNIFORM);
  } else if (config.sizeBy !== "connections") {
    const property = byId.get(config.sizeBy);
    if (property) {
      const sizes = sizeScale(visibleRows.map((row) => rowNumber(row, property)));
      visibleRows.forEach((row, i) => radius.set(row.id, sizes[i]));
    }
  }

  const labelProperty = config.label === TITLE_ID ? undefined : byId.get(config.label);
  const nodes: GraphNode[] = [];
  const kinds = new Map<string, RowGraphNodeKind>();
  const searchText = new Map<string, string>();
  for (const row of visibleRows) {
    const title = row.meta.title.trim() || "Untitled";
    const label = labelProperty ? cellText(row, labelProperty).trim() : "";
    const node: GraphNode = { id: row.id, title: label || title, kind: "page", parentId: "", icon: row.meta.icon, links: linkCount.get(row.id) ?? 0, degree: linkCount.get(row.id) ?? 0, hops: -1 };
    const r = radius.get(row.id);
    if (r !== undefined) node.radius = r;
    nodes.push(node);
    kinds.set(row.id, "row");
    searchText.set(row.id, label && label !== title ? `${title}\n${label}`.toLowerCase() : title.toLowerCase());
  }
  for (const [id, page] of outside) {
    const title = page.title.trim() || "Untitled";
    // hops 2: drawn a little fainter than the rows, so the database's own pages lead.
    nodes.push({ id, title, kind: "page", parentId: "", icon: page.icon, links: linkCount.get(id) ?? 0, degree: linkCount.get(id) ?? 0, hops: 2 });
    kinds.set(id, "outside");
    searchText.set(id, title.toLowerCase());
  }

  const present = new Set(nodes.map((n) => n.id));
  const links: GraphLink[] = [];
  for (const edge of pairs.values()) {
    if (!present.has(edge.source) || !present.has(edge.target)) continue;
    // Direction only where it is one way: a two-way relation (or links both ways) is mutual.
    const mutual = edge.forward && edge.backward;
    links.push(edge.forward ? { source: edge.source, target: edge.target, kind: "link", mutual } : { source: edge.target, target: edge.source, kind: "link", mutual });
  }
  const linkTotal = links.length;
  const via = new Map<string, string[]>();
  for (const [key, edge] of pairs) if (present.has(edge.source) && present.has(edge.target)) via.set(key, [...edge.via]);

  // Group hubs: one ring per option, joined to its rows with a dashed line.
  const hubOption = new Map<string, string>();
  const tones = new Map<string, number>();
  const groupProperty = config.groupBy ? byId.get(config.groupBy) : undefined;
  if (groupProperty) {
    const members = new Map<string, number>();
    const hubLinks: GraphLink[] = [];
    for (const row of visibleRows) {
      for (const option of rowOptions(row, groupProperty)) {
        const hub = HUB_PREFIX + option.id;
        members.set(option.id, (members.get(option.id) ?? 0) + 1);
        hubLinks.push({ source: hub, target: row.id, kind: "contains", mutual: false });
      }
    }
    for (const option of groupProperty.options ?? []) {
      const count = members.get(option.id);
      if (!count) continue;
      const hub = HUB_PREFIX + option.id;
      nodes.push({ id: hub, title: option.name.trim() || "Untitled", kind: "folder", parentId: "", links: 0, degree: count, hops: -1 });
      kinds.set(hub, "hub");
      hubOption.set(hub, option.id);
      searchText.set(hub, option.name.toLowerCase());
      const tone = optionTone(option.color);
      if (tone >= 0) tones.set(hub, tone);
    }
    links.push(...hubLinks);
  }

  // Colours: a row takes its first option's colour.
  const colorGroups: GraphColorGroup[] = [];
  const colorProperty = config.colorBy ? byId.get(config.colorBy) : undefined;
  if (colorProperty) {
    const counts = new Map<string, number>();
    let none = 0;
    for (const row of visibleRows) {
      const options = rowOptions(row, colorProperty);
      if (!options.length) none++;
      for (const option of options) counts.set(option.id, (counts.get(option.id) ?? 0) + 1);
      const tone = optionTone(options[0]?.color);
      if (tone >= 0) tones.set(row.id, tone);
    }
    for (const option of colorProperty.options ?? []) {
      const count = counts.get(option.id);
      if (count) colorGroups.push({ key: option.id, label: option.name.trim() || "Untitled", count, tone: optionTone(option.color) });
    }
    if (none && colorGroups.length) colorGroups.push({ key: "", label: `No ${colorProperty.name || "value"}`, count: none, tone: -1 });
  }

  const neighbors = new Map<string, Set<string>>();
  for (const node of nodes) neighbors.set(node.id, new Set());
  for (const link of links) {
    neighbors.get(link.source)?.add(link.target);
    neighbors.get(link.target)?.add(link.source);
  }
  for (const node of nodes) if (node.kind === "folder") node.degree = neighbors.get(node.id)?.size ?? 0;
  for (const node of nodes) if (node.kind === "page") node.degree = neighbors.get(node.id)?.size ?? 0;

  return {
    model: { nodes, links, neighbors, linkCount: linkTotal, orphanCount: visibleRows.filter((row) => !linkCount.get(row.id)).length },
    tones,
    colorGroups,
    kinds,
    hubOption,
    via,
    searchText,
    relationEdges,
    pageLinkEdges,
    orphanRows,
    hiddenOrphans,
    rowCount: visibleRows.length,
    outsideCount: outside.size,
  };
}

/** Node ids matching a find query (every word must appear in the title or label), rows first. */
export function findNodes(graph: Pick<RowGraph, "searchText" | "kinds">, query: string): string[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const rank: Record<RowGraphNodeKind, number> = { row: 0, hub: 1, outside: 2 };
  const out: { id: string; rank: number; starts: boolean }[] = [];
  for (const [id, text] of graph.searchText) {
    if (!words.every((word) => text.includes(word))) continue;
    out.push({ id, rank: rank[graph.kinds.get(id) ?? "row"], starts: text.startsWith(words[0]) });
  }
  out.sort((a, b) => a.rank - b.rank || Number(b.starts) - Number(a.starts));
  return out.map((entry) => entry.id);
}

/** Rows that carry an option (a legend entry); key "" = rows with no option of that property. */
export function rowsWithOption(rows: DatabaseRow[], property: Property, optionId: string): Set<string> {
  const out = new Set<string>();
  for (const row of rows) {
    const options = rowOptions(row, property);
    if (optionId === "" ? options.length === 0 : options.some((o) => o.id === optionId)) out.add(row.id);
  }
  return out;
}

/**
 * Hops from `start` over the shown edges, up to `depth`: the node ids of a local
 * graph. A group hub is reached but not walked through (it joins every row of its
 * group), unless the walk starts at it.
 */
export function localHops(model: Pick<GraphModel, "neighbors">, kinds: ReadonlyMap<string, RowGraphNodeKind>, start: string, depth: number): Map<string, number> {
  const hops = new Map<string, number>([[start, 0]]);
  let frontier = [start];
  for (let level = 1; level <= depth && frontier.length > 0; level++) {
    const next: string[] = [];
    for (const id of frontier) {
      if (id !== start && kinds.get(id) === "hub") continue;
      for (const other of model.neighbors.get(id) ?? []) {
        if (hops.has(other)) continue;
        hops.set(other, level);
        next.push(other);
      }
    }
    frontier = next;
  }
  return hops;
}

/**
 * The model narrowed to some nodes (a local graph, or with nodes hidden). Node sizes
 * keep their whole-graph values so nothing jumps; `hops` marks distance from a focus.
 */
export function narrowModel(model: GraphModel, keep: (id: string) => boolean, hops?: ReadonlyMap<string, number>): GraphModel {
  const nodes = model.nodes.filter((node) => keep(node.id)).map((node) => ({ ...node, hops: hops?.get(node.id) ?? -1 }));
  const ids = new Set(nodes.map((node) => node.id));
  const links = model.links.filter((link) => ids.has(link.source) && ids.has(link.target));
  const neighbors = new Map<string, Set<string>>(nodes.map((node) => [node.id, new Set<string>()]));
  const linked = new Set<string>();
  let linkCount = 0;
  for (const link of links) {
    neighbors.get(link.source)?.add(link.target);
    neighbors.get(link.target)?.add(link.source);
    if (link.kind !== "link") continue;
    linkCount++;
    linked.add(link.source);
    linked.add(link.target);
  }
  const orphanCount = nodes.filter((node) => node.kind === "page" && !linked.has(node.id)).length;
  return { nodes, links, neighbors, linkCount, orphanCount };
}

/**
 * The node to move to from `from` with an arrow key: the closest one within 60° of
 * the direction, distance weighted by how far off the axis it lies. Neighbours win
 * ties a little, so arrows tend to walk along edges.
 */
export function nodeInDirection(
  ids: readonly string[],
  from: string,
  direction: { x: number; y: number },
  position: (id: string) => { x: number; y: number } | undefined,
  neighbours?: ReadonlySet<string>,
): string | undefined {
  const origin = position(from);
  if (!origin) return undefined;
  let best: string | undefined;
  let bestScore = Infinity;
  for (const id of ids) {
    if (id === from) continue;
    const at = position(id);
    if (!at) continue;
    const dx = at.x - origin.x;
    const dy = at.y - origin.y;
    const distance = Math.hypot(dx, dy);
    if (distance < 1e-6) continue;
    const along = (dx * direction.x + dy * direction.y) / distance;
    if (along < 0.5) continue;
    const score = (distance * (2 - along)) * (neighbours?.has(id) ? 0.8 : 1);
    if (score < bestScore) {
      bestScore = score;
      best = id;
    }
  }
  return best;
}
