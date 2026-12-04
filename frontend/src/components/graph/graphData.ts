// Pure graph building for the graph view: which pages become nodes, which
// links become edges, and the neighbourhood around a focused page. Nothing
// here touches React, the DOM or the canvas, so it is tested on its own.

export interface GraphPage {
  id: string;
  title: string;
  kind: string;
  parentId: string;
  icon?: string;
}

export interface GraphEdgeInput {
  source: string;
  target: string;
}

/** How a node is drawn: a page is a dot, a folder a ring, a collection a square. */
export type GraphNodeKind = "page" | "folder" | "database";

export interface GraphNode {
  id: string;
  title: string;
  kind: GraphNodeKind;
  parentId: string;
  icon?: string;
  /** Page links in or out, among the nodes shown. Sizes pages. */
  links: number;
  /** Every shown edge, containment included. Sizes folders and collections. */
  degree: number;
  /** Hops from the focused page; 0 for the focus itself, -1 without a focus. */
  hops: number;
  /** World-space radius set by the caller (e.g. sized by a number property); overrides the link-count size. */
  radius?: number;
}

export interface GraphLink {
  source: string;
  target: string;
  /** "link" is a page link; "contains" joins a folder or collection to an item in it. */
  kind: "link" | "contains";
  /** Both pages link to each other; drawn once. */
  mutual: boolean;
}

/** Which page links a focus follows: both ways, only links into a page, or only links out of it. */
export type GraphDirection = "both" | "in" | "out";

export interface GraphFilter {
  showOrphans: boolean;
  showFolders: boolean;
  showCollections: boolean;
  /** Restrict to this page and its neighbours within `depth` hops. */
  focusId?: string;
  depth?: number;
  /** With a focus: follow links in, out or both ways. Containment is followed either way. */
  direction?: GraphDirection;
  /** Only this folder (or page) and everything under it. */
  scopeId?: string;
}

export interface GraphModel {
  nodes: GraphNode[];
  links: GraphLink[];
  /** Undirected adjacency over the shown links. */
  neighbors: Map<string, Set<string>>;
  /** Page-to-page links shown (containment not counted). */
  linkCount: number;
  /** Pages shown with no link at all. */
  orphanCount: number;
}

export const defaultFilter: GraphFilter = { showOrphans: true, showFolders: false, showCollections: true };

export function nodeKind(kind: string): GraphNodeKind {
  if (kind === "folder") return "folder";
  if (kind === "database") return "database";
  return "page";
}

export function displayTitle(title: string): string {
  const text = title.trim();
  return text || "Untitled";
}

function addNeighbor(map: Map<string, Set<string>>, a: string, b: string) {
  let set = map.get(a);
  if (!set) {
    set = new Set();
    map.set(a, set);
  }
  set.add(b);
}

/**
 * Breadth-first hops from `start` over `neighbors`, up to `depth` hops.
 * Returns id -> hop count, the start included at 0.
 */
export function neighborhood(neighbors: Map<string, Set<string>>, start: string, depth: number): Map<string, number> {
  const hops = new Map<string, number>([[start, 0]]);
  let frontier = [start];
  for (let level = 1; level <= depth && frontier.length > 0; level++) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const other of neighbors.get(id) ?? []) {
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
 * Builds the nodes and edges to draw from the workspace's pages and its
 * page links. Links to pages that are not in `pages` (trashed, missing) are
 * dropped; a link both ways is one edge marked mutual.
 */
export function buildGraph(pages: GraphPage[], edges: GraphEdgeInput[], filter: GraphFilter): GraphModel {
  const byId = new Map<string, GraphPage>();
  for (const page of pages) byId.set(page.id, page);
  const focus = filter.focusId && byId.has(filter.focusId) ? filter.focusId : undefined;

  const scope = filter.scopeId && byId.has(filter.scopeId) ? descendants(pages, filter.scopeId) : null;
  const kindShown = (page: GraphPage) => {
    if (page.id === focus) return true;
    if (scope && !scope.has(page.id)) return false;
    const kind = nodeKind(page.kind);
    if (kind === "folder") return filter.showFolders;
    if (kind === "database") return filter.showCollections;
    return true;
  };
  const shown = new Set<string>();
  for (const page of pages) if (kindShown(page)) shown.add(page.id);

  // Page links, deduplicated; a pair linked both ways becomes one mutual edge.
  const linkKey = new Map<string, GraphLink>();
  for (const edge of edges) {
    const { source, target } = edge;
    if (source === target || !shown.has(source) || !shown.has(target)) continue;
    const forward = `${source}\u0000${target}`;
    const backward = `${target}\u0000${source}`;
    if (linkKey.has(forward)) continue;
    const reverse = linkKey.get(backward);
    if (reverse) {
      reverse.mutual = true;
      continue;
    }
    linkKey.set(forward, { source, target, kind: "link", mutual: false });
  }
  const links: GraphLink[] = [...linkKey.values()];

  // Containment: a shown folder or collection to each shown item directly in it.
  for (const page of pages) {
    if (!shown.has(page.id) || !page.parentId || !shown.has(page.parentId)) continue;
    const parent = byId.get(page.parentId);
    if (!parent || nodeKind(parent.kind) === "page") continue;
    links.push({ source: parent.id, target: page.id, kind: "contains", mutual: false });
  }

  const neighbors = new Map<string, Set<string>>();
  for (const link of links) {
    addNeighbor(neighbors, link.source, link.target);
    addNeighbor(neighbors, link.target, link.source);
  }

  let keep: Map<string, number> | null = null;
  const direction = filter.direction ?? "both";
  if (focus) {
    let walk = neighbors;
    if (direction !== "both") {
      walk = new Map();
      for (const link of links) {
        const forward = link.kind === "contains" || link.mutual || direction === "out";
        const backward = link.kind === "contains" || link.mutual || direction === "in";
        if (forward) addNeighbor(walk, link.source, link.target);
        if (backward) addNeighbor(walk, link.target, link.source);
      }
    }
    keep = neighborhood(walk, focus, Math.max(0, filter.depth ?? 1));
  }

  const linkTotals = new Map<string, number>();
  const degreeTotals = new Map<string, number>();
  const visibleLinks = keep ? links.filter((link) => keep.has(link.source) && keep.has(link.target)) : links;
  for (const link of visibleLinks) {
    degreeTotals.set(link.source, (degreeTotals.get(link.source) ?? 0) + 1);
    degreeTotals.set(link.target, (degreeTotals.get(link.target) ?? 0) + 1);
    if (link.kind === "link") {
      linkTotals.set(link.source, (linkTotals.get(link.source) ?? 0) + 1);
      linkTotals.set(link.target, (linkTotals.get(link.target) ?? 0) + 1);
    }
  }

  const nodes: GraphNode[] = [];
  let orphanCount = 0;
  for (const page of pages) {
    if (!shown.has(page.id)) continue;
    if (keep && !keep.has(page.id)) continue;
    const degree = degreeTotals.get(page.id) ?? 0;
    const isOrphan = degree === 0;
    if (isOrphan && !keep && !filter.showOrphans) continue;
    if (isOrphan) orphanCount++;
    nodes.push({
      id: page.id,
      title: displayTitle(page.title),
      kind: nodeKind(page.kind),
      parentId: page.parentId,
      icon: page.icon,
      links: linkTotals.get(page.id) ?? 0,
      degree,
      hops: keep ? (keep.get(page.id) ?? -1) : -1,
    });
  }

  const finalNeighbors = keep ? new Map<string, Set<string>>() : neighbors;
  if (keep) {
    for (const link of visibleLinks) {
      addNeighbor(finalNeighbors, link.source, link.target);
      addNeighbor(finalNeighbors, link.target, link.source);
    }
  }

  return {
    nodes,
    links: visibleLinks,
    neighbors: finalNeighbors,
    linkCount: visibleLinks.reduce((total, link) => total + (link.kind === "link" ? 1 : 0), 0),
    orphanCount,
  };
}

function fold(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/**
 * Nodes whose title contains every word of `query` (case and accent
 * insensitive), best first: exact title, then prefix, then the rest.
 */
export function matchNodes(nodes: GraphNode[], query: string): string[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const whole = words.join(" ");
  const scored: { id: string; score: number; title: string }[] = [];
  for (const node of nodes) {
    const title = fold(node.title);
    if (!words.every((word) => title.includes(word))) continue;
    const score = title === whole ? 0 : title.startsWith(whole) ? 1 : 2;
    scored.push({ id: node.id, score, title });
  }
  scored.sort((a, b) => a.score - b.score || a.title.length - b.title.length || a.title.localeCompare(b.title));
  return scored.map((entry) => entry.id);
}

/** World-space radius of a node: grows with its links, gently, and is capped. */
export function nodeRadius(node: Pick<GraphNode, "kind" | "links" | "degree" | "radius">): number {
  if (typeof node.radius === "number" && Number.isFinite(node.radius) && node.radius > 0) return node.radius;
  const count = node.kind === "page" ? node.links : node.degree;
  return Math.min(15, 3.6 + Math.sqrt(count) * 1.7);
}

/** `rootId` and every item under it. */
export function descendants(pages: GraphPage[], rootId: string): Set<string> {
  const children = new Map<string, string[]>();
  for (const page of pages) {
    if (!page.parentId) continue;
    const list = children.get(page.parentId);
    if (list) list.push(page.id);
    else children.set(page.parentId, [page.id]);
  }
  const out = new Set<string>([rootId]);
  const stack = [rootId];
  while (stack.length > 0) {
    const id = stack.pop() as string;
    for (const child of children.get(id) ?? []) {
      if (out.has(child)) continue;
      out.add(child);
      stack.push(child);
    }
  }
  return out;
}

/** The ancestors of `id`, outermost first, without `id` itself. Stops at a cycle or a missing parent. */
export function ancestorTrail(byId: ReadonlyMap<string, GraphPage>, id: string): GraphPage[] {
  const trail: GraphPage[] = [];
  const seen = new Set<string>([id]);
  let parentId = byId.get(id)?.parentId ?? "";
  while (parentId && !seen.has(parentId)) {
    const parent = byId.get(parentId);
    if (!parent) break;
    trail.unshift(parent);
    seen.add(parentId);
    parentId = parent.parentId;
  }
  return trail;
}

export interface PageLinks {
  /** Page id -> pages it links to. */
  outgoing: Map<string, string[]>;
  /** Page id -> pages linking to it. */
  incoming: Map<string, string[]>;
}

/** Every page link between existing pages, both ways, without self links or duplicates. Independent of what the canvas shows. */
export function pageLinks(pages: GraphPage[], edges: GraphEdgeInput[]): PageLinks {
  const known = new Set(pages.map((page) => page.id));
  const outgoing = new Map<string, string[]>();
  const incoming = new Map<string, string[]>();
  const seen = new Set<string>();
  for (const { source, target } of edges) {
    if (source === target || !known.has(source) || !known.has(target)) continue;
    const key = `${source}\u0000${target}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const out = outgoing.get(source);
    if (out) out.push(target);
    else outgoing.set(source, [target]);
    const into = incoming.get(target);
    if (into) into.push(source);
    else incoming.set(target, [source]);
  }
  return { outgoing, incoming };
}

/** How nodes are coloured: all alike, by kind, or by the top-level item they live under. */
export type GraphColorBy = "none" | "kind" | "folder";

/** The app's option tones (styles/database.css `--tone-<name>-fg`) used for colour groups, in order. Red is left out: it reads as the accent. */
export const GRAPH_TONE_NAMES = ["blue", "green", "purple", "yellow", "pink", "brown", "orange", "gray"] as const;

/** Number of distinct tones a colouring can use; the rest of the groups share the neutral colour. */
export const GRAPH_TONES = GRAPH_TONE_NAMES.length;

/**
 * Every tone the canvas can draw, by index. The first GRAPH_TONES are the colour-group tones; red follows so callers
 * that colour by an option's own colour (database select options) can use every option colour.
 */
export const CANVAS_TONE_NAMES = [...GRAPH_TONE_NAMES, "red"] as const;

/** The CSS colour of a tone index, for swatches drawn in the DOM. */
export function toneColor(tone: number): string {
  return tone >= 0 ? `var(--tone-${CANVAS_TONE_NAMES[tone % CANVAS_TONE_NAMES.length]}-fg)` : "var(--text-muted)";
}

export interface GraphColorGroup {
  key: string;
  label: string;
  /** Nodes shown in this group. */
  count: number;
  /** Index into the tone palette, or -1 for the neutral node colour. */
  tone: number;
  /** The folder or page the group is named after, when there is one. */
  pageId?: string;
}

export interface GraphColoring {
  groups: GraphColorGroup[];
  /** Node id -> tone index; nodes without one use the neutral colour. */
  tones: Map<string, number>;
}

const KIND_LABELS: Record<GraphNodeKind, string> = { page: "Pages", folder: "Folders", database: "Collections" };

/**
 * Groups the shown nodes for colouring. "kind" gives pages, folders and
 * collections a tone each. "folder" groups by the top-level item a node lives
 * under; the largest groups (two nodes or more) get a tone, the rest are
 * gathered as "Other" in the neutral colour.
 */
export function colorGroups(pages: GraphPage[], nodes: GraphNode[], mode: GraphColorBy): GraphColoring {
  const tones = new Map<string, number>();
  if (mode === "none" || nodes.length === 0) return { groups: [], tones };
  if (mode === "kind") {
    const order: GraphNodeKind[] = ["page", "folder", "database"];
    const counts = new Map<GraphNodeKind, number>();
    for (const node of nodes) counts.set(node.kind, (counts.get(node.kind) ?? 0) + 1);
    const groups: GraphColorGroup[] = [];
    order.forEach((kind, tone) => {
      const count = counts.get(kind) ?? 0;
      if (count > 0) groups.push({ key: kind, label: KIND_LABELS[kind], count, tone });
    });
    for (const node of nodes) tones.set(node.id, order.indexOf(node.kind));
    return { groups, tones };
  }
  const byId = new Map<string, GraphPage>();
  for (const page of pages) byId.set(page.id, page);
  const rootOf = (id: string) => ancestorTrail(byId, id)[0]?.id ?? id;
  const members = new Map<string, string[]>();
  for (const node of nodes) {
    const root = rootOf(node.id);
    const list = members.get(root);
    if (list) list.push(node.id);
    else members.set(root, [node.id]);
  }
  const ranked = [...members.entries()]
    .map(([root, ids]) => ({ root, ids, title: displayTitle(byId.get(root)?.title ?? "") }))
    .sort((a, b) => b.ids.length - a.ids.length || a.title.localeCompare(b.title));
  const groups: GraphColorGroup[] = [];
  let other = 0;
  for (const entry of ranked) {
    if (groups.length < GRAPH_TONES && entry.ids.length >= 2) {
      const tone = groups.length;
      groups.push({ key: entry.root, label: entry.title, count: entry.ids.length, tone, pageId: entry.root });
      for (const id of entry.ids) tones.set(id, tone);
    } else other += entry.ids.length;
  }
  if (other > 0 && groups.length > 0) groups.push({ key: "", label: "Other", count: other, tone: -1 });
  return { groups, tones };
}

/** The direction after toggling incoming or outgoing links; one side always stays on. */
export function toggleDirection(current: GraphDirection, side: "in" | "out"): GraphDirection {
  const other = side === "in" ? "out" : "in";
  const showIn = current !== "out";
  const showOut = current !== "in";
  const on = side === "in" ? showIn : showOut;
  if (!on) return "both";
  // Turning a side off leaves only the other one.
  return (side === "in" ? showOut : showIn) ? other : current;
}
