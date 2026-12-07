// Graph view of a database: each row is a node; relations, page links and mentions are
// the edges; option colours tint the nodes and a number property can size them. Drawn
// with the workspace graph engine (components/graph) so both graphs look and move alike.
//
// A click opens the row (the view's open mode), a right click offers the rest: open
// elsewhere, focus on the row's neighbourhood (a local graph, 1–3 hops), centre, hide.
// The keyboard walks the graph with the arrow keys.

import { Crosshair, Eye, Minus, Plus, Scan, Search, Settings2, Shuffle, Snowflake, Waypoints, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import type { DatabaseRow, DatabaseView, OpenMode } from "../../lib/database";
import { popups, type PopupMenuItem } from "../../lib/popups";
import { openRowIn } from "../../lib/rowPeek";
import "../../styles/database-graph.css";
import { GraphCanvas, type GraphCanvasHandle } from "../graph/GraphCanvas";
import { GraphLegend } from "../graph/GraphLegend";
import { useLinkGraph } from "../graph/graphState";
import { buildRowGraph, findNodes, graphConfigOf, localHops, narrowModel, nodeInDirection, rowsWithOption } from "./graphViewData";
import { usePaneHeight } from "./paneHeight";
import { livePage } from "./relationData";
import type { DatabaseApi } from "./useDatabase";

export interface DbGraphViewProps {
  db: DatabaseApi;
  view: DatabaseView;
  /** Rows after the view's filters, sorts and search. */
  rows: DatabaseRow[];
  /** Inline databases use the configured height; page databases fill the pane. */
  inline?: boolean;
  /** Opens the view settings at the graph options. */
  onOpenSettings?: (anchor?: HTMLElement) => void;
  /** Adds a row (and opens it); offered when the view has none. */
  onAddRow?: () => void;
}

const MOD_KEY = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? "⌘" : "Ctrl";
/** Hops a local graph can reach. */
const DEPTHS = [1, 2, 3] as const;
/** Two clicks on one node this close together open it once. */
const REOPEN_MS = 500;
const ARROWS: Record<string, { x: number; y: number }> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};

function plural(count: number, one: string, many: string) {
  return `${count.toLocaleString()} ${count === 1 ? one : many}`;
}

export function DbGraphView({ db, view, rows, inline = false, onOpenSettings, onAddRow }: DbGraphViewProps) {
  const { schema } = db;
  const config = useMemo(() => graphConfigOf(view, schema), [view, schema]);
  const links = useLinkGraph(config.pageLinks);
  const databaseRowIds = useMemo(() => new Set(db.rows.map((row) => row.id)), [db.rows]);
  const graph = useMemo(
    () =>
      buildRowGraph({
        rows,
        schema,
        config,
        pageLinks: config.pageLinks ? links.edges : undefined,
        databaseRowIds,
        lookup: (id) => {
          const page = livePage(id);
          return page ? { title: page.title, icon: page.icon } : undefined;
        },
      }),
    [rows, schema, config, links.edges, databaseRowIds],
  );

  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const fill = !inline && !config.fixedHeight;
  const paneHeight = usePaneHeight(rootRef, fill, 320);
  const height = fill ? (paneHeight ?? 520) : config.height;

  const canvas = useRef<GraphCanvasHandle>(null);
  const [selected, setSelected] = useState("");
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const [group, setGroup] = useState<string | null>(null);
  const [frozen, setFrozen] = useState(false);
  const [focusId, setFocusId] = useState("");
  const [depth, setDepth] = useState(1);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const [hint, setHint] = useState(false);
  const hintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastOpen = useRef({ id: "", at: 0 });
  const findRef = useRef<HTMLInputElement>(null);

  const present = graph.kinds;
  // A row filtered away (or a deleted page) drops its selection and focus.
  useEffect(() => {
    if (selected && !present.has(selected)) setSelected("");
    if (focusId && !present.has(focusId)) setFocusId("");
  }, [present, selected, focusId]);
  // A colour property change makes the old call-out meaningless.
  useEffect(() => setGroup(null), [config.colorBy]);
  useEffect(() => () => {
    if (hintTimer.current) clearTimeout(hintTimer.current);
  }, []);

  const focused = focusId && present.has(focusId) && !hidden.has(focusId) ? focusId : "";
  // What is drawn: the whole graph, or the focus's neighbourhood, less what was hidden.
  const shown = useMemo(() => {
    const hops = focused ? localHops(graph.model, graph.kinds, focused, depth) : undefined;
    if (!hops && hidden.size === 0) return graph.model;
    return narrowModel(graph.model, (id) => !hidden.has(id) && (!hops || hops.has(id)), hops);
  }, [graph, focused, depth, hidden]);
  const shownIds = useMemo(() => new Set(shown.nodes.map((node) => node.id)), [shown]);
  const hiddenCount = useMemo(() => [...hidden].filter((id) => present.has(id)).length, [hidden, present]);

  const matches = useMemo(() => findNodes(graph, query).filter((id) => shownIds.has(id)), [graph, query, shownIds]);
  const current = matches.length ? matches[Math.min(cursor, matches.length - 1)] : "";
  const colorProperty = config.colorBy ? schema.properties.find((p) => p.id === config.colorBy) : undefined;
  const highlightIds = useMemo<ReadonlySet<string> | undefined>(() => {
    if (query.trim()) return new Set(matches);
    if (group !== null && colorProperty) return rowsWithOption(rows, colorProperty, group);
    return undefined;
  }, [query, matches, group, colorProperty, rows]);

  const nodeTitle = useCallback((id: string) => shown.nodes.find((node) => node.id === id)?.title || graph.model.nodes.find((node) => node.id === id)?.title || "Untitled", [shown, graph]);

  /** Opens a row the view's way (`mode` overrides it); a page outside the database opens like a row. */
  const openNode = useCallback(
    (id: string, mode?: OpenMode) => {
      const kind = graph.kinds.get(id);
      if (kind !== "row" && kind !== "outside") return;
      if (!mode) {
        // The second click of a double click is not a second open.
        const now = Date.now();
        if (lastOpen.current.id === id && now - lastOpen.current.at < REOPEN_MS) return;
        lastOpen.current = { id, at: now };
      }
      if (kind === "row" && !mode) db.openRow(id);
      else void openRowIn(mode ?? view.openIn ?? "modal", id);
    },
    [graph, db, view.openIn],
  );

  const focusOn = useCallback((id: string) => {
    setFocusId(id);
    setSelected(id);
    setQuery("");
    setGroup(null);
  }, []);

  const clearFocus = useCallback(() => {
    setFocusId("");
    canvas.current?.fit();
  }, []);

  const hide = useCallback((id: string) => {
    setHidden((now) => new Set(now).add(id));
    setSelected((now) => (now === id ? "" : now));
    setFocusId((now) => (now === id ? "" : now));
  }, []);

  // A click on a row opens it; a click on a group hub lights its rows up (a second click lets go).
  const onClickNode = useCallback(
    (id: string) => {
      if (graph.kinds.get(id) === "hub") {
        setSelected((now) => (now === id ? "" : id));
        return;
      }
      setSelected(id);
      openNode(id);
    },
    [graph, openNode],
  );

  const nodeMenu = (id: string, anchor?: HTMLElement) => {
    const kind = graph.kinds.get(id);
    if (!kind) return;
    setSelected(id);
    const title = nodeTitle(id);
    const mode = view.openIn ?? "modal";
    const openable = kind !== "hub";
    const items: PopupMenuItem[] = [
      { type: "header", label: title },
      ...(openable
        ? ([
            { label: "Open", icon: "file-text", hint: "Click", run: () => openNode(id, kind === "row" ? undefined : mode) },
            ...(mode !== "tab" ? [{ label: "Open in new tab", icon: "app-window", run: () => openNode(id, "tab") }] : []),
            ...(mode !== "side" ? [{ label: "Open in side peek", icon: "panel-right", run: () => openNode(id, "side") }] : []),
            { type: "separator" },
          ] as PopupMenuItem[])
        : []),
      {
        label: focused === id ? "Focused here" : kind === "hub" ? "Focus on this group" : "Focus on this row",
        icon: "crosshair",
        hint: "⇧ Enter",
        disabled: focused === id,
        run: () => focusOn(id),
      },
      { label: "Centre", icon: "locate-fixed", run: () => canvas.current?.centerOn(id) },
      { label: "Hide from graph", icon: "eye-off", hint: "H", run: () => hide(id) },
    ];
    if (anchor) void popups.menuAt(anchor, items, { width: 230 });
    else void popups.menu({ items, width: 230 });
  };

  const select = (id: string) => {
    setSelected(id);
    canvas.current?.centerOn(id);
  };

  const step = (delta: number) => {
    if (!matches.length) return;
    const next = (Math.min(cursor, matches.length - 1) + delta + matches.length) % matches.length;
    setCursor(next);
    select(matches[next]);
  };

  /** Arrow keys: from the selection to the nearest node that way; from nothing, the best-connected row. */
  const walk = (direction: { x: number; y: number }) => {
    const ids = shown.nodes.map((node) => node.id);
    const from = selected && shownIds.has(selected) ? selected : current;
    if (!from) {
      const start = [...shown.nodes].sort((a, b) => b.degree - a.degree)[0];
      if (start) select(start.id);
      return;
    }
    const position = (id: string) => canvas.current?.positionOf(id);
    const next = nodeInDirection(ids, from, direction, position, shown.neighbors.get(from));
    if (next) select(next);
  };

  /** Esc steps back one thing at a time: find, colour call-out, selection, then focus. */
  const clearOne = (): boolean => {
    if (query) setQuery("");
    else if (group !== null) setGroup(null);
    else if (selected && selected !== focused) setSelected("");
    else if (focused) {
      setSelected("");
      clearFocus();
    } else return false;
    return true;
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest("input, select, textarea, button, a, [contenteditable='true']")) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const key = event.key;
    const active = selected && shownIds.has(selected) ? selected : "";
    if (ARROWS[key]) walk(ARROWS[key]);
    else if (key === "+" || key === "=") canvas.current?.zoomBy(1.3);
    else if (key === "-" || key === "_") canvas.current?.zoomBy(1 / 1.3);
    else if (key === "f" || key === "F" || key === "0") canvas.current?.fit();
    else if (key === "r" || key === "R") canvas.current?.reheat(true);
    else if (key === " ") setFrozen((now) => !now);
    else if (key === "/") findRef.current?.focus();
    else if (key === "Escape") {
      if (!clearOne()) return;
    } else if (key === "Enter" && active) {
      if (event.shiftKey) focusOn(active);
      else openNode(active, graph.kinds.get(active) === "row" ? undefined : (view.openIn ?? "modal"));
    } else if ((key === "h" || key === "H") && active) hide(active);
    else if ((key === "ContextMenu" || (key === "F10" && event.shiftKey)) && active) nodeMenu(active, stageRef.current ?? undefined);
    else if (focused && /^[1-3]$/.test(key)) setDepth(Number(key));
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  const onWheel = (event: React.WheelEvent) => {
    if (!inline || event.ctrlKey || event.metaKey) return;
    setHint(true);
    if (hintTimer.current) clearTimeout(hintTimer.current);
    hintTimer.current = setTimeout(() => setHint(false), 1400);
  };

  const filtered = rows.length < db.rows.length;

  if (!rows.length) {
    return (
      <div ref={rootRef} className={`db-graph ${inline ? "is-inline" : ""}`}>
        <div className="db-empty-state db-graph-empty" style={{ minHeight: Math.min(height, 260) }}>
          <Waypoints size={22} strokeWidth={1.6} />
          <p>{filtered || db.rows.length ? "No rows match this view’s filters." : "No rows yet. Each row becomes a node, joined to the rows it relates to or links."}</p>
          {onAddRow && !filtered && !db.rows.length ? (
            <button type="button" className="db-ghost" onClick={onAddRow}>
              <Plus size={14} />
              New row
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  const allHidden = graph.rowCount === 0 && graph.outsideCount === 0;
  let rowCount = 0;
  let outsideCount = 0;
  for (const node of shown.nodes) {
    const kind = graph.kinds.get(node.id);
    if (kind === "row") rowCount++;
    else if (kind === "outside") outsideCount++;
  }
  const connections = shown.linkCount;
  const hubs = shown.nodes.length - rowCount - outsideCount;
  const compact = inline && height < 320;

  return (
    <div ref={rootRef} className={`db-graph ${inline ? "is-inline" : ""}`} onKeyDown={onKeyDown}>
      <div className="db-graph-head">
        <div className="db-graph-counts" aria-live="polite">
          <span>{plural(rowCount, "row", "rows")}</span>
          <span>{plural(connections, "connection", "connections")}</span>
          {outsideCount ? <span>{plural(outsideCount, "related page", "related pages")}</span> : null}
          {hubs ? <span>{plural(hubs, "group", "groups")}</span> : null}
          {graph.hiddenOrphans && !focused ? <span className="is-faint">{plural(graph.hiddenOrphans, "unconnected row", "unconnected rows")} hidden</span> : null}
          {hiddenCount ? (
            <span>
              <button type="button" className="db-graph-unhide" onClick={() => setHidden(new Set())} title="Show the nodes you hid">
                <Eye size={12} aria-hidden="true" />
                Show {hiddenCount.toLocaleString()} hidden
              </button>
            </span>
          ) : null}
        </div>
        <div className="db-graph-tools">
          <label className="db-graph-find">
            <Search size={13} aria-hidden="true" />
            <input
              ref={findRef}
              type="search"
              value={query}
              placeholder="Find in graph"
              aria-label="Find in graph"
              onChange={(event) => {
                setQuery(event.target.value);
                setCursor(0);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  if (event.shiftKey && current) focusOn(current);
                  else if (current && selected === current && !event.altKey) step(1);
                  else step(0);
                } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                  event.preventDefault();
                  step(event.key === "ArrowDown" ? 1 : -1);
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  if (query) setQuery("");
                  else event.currentTarget.blur();
                }
              }}
            />
            {query.trim() ? (
              <span className="db-graph-find-status" aria-live="polite">
                {matches.length ? `${Math.min(cursor, matches.length - 1) + 1}/${matches.length}` : "None"}
              </span>
            ) : null}
            {query ? (
              <button type="button" className="icon-button tiny" aria-label="Clear find" onClick={() => setQuery("")}>
                <X size={12} />
              </button>
            ) : null}
          </label>
          {onOpenSettings ? (
            <button type="button" className="db-graph-tool" aria-label="Graph options" title="Graph options" onClick={(event) => onOpenSettings(event.currentTarget)}>
              <Settings2 size={14} />
            </button>
          ) : null}
        </div>
      </div>

      <div
        ref={stageRef}
        className="db-graph-stage"
        style={{ height }}
        tabIndex={0}
        aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight Enter Shift+Enter H + - F R Space / Escape"
        onWheel={onWheel}
        onPointerDown={() => stageRef.current?.focus({ preventScroll: true })}
      >
        {allHidden ? (
          <div className="db-graph-notice is-centered">
            <p>Every row shown is unconnected, and unconnected rows are hidden.</p>
            {onOpenSettings ? (
              <button type="button" className="db-ghost" onClick={(event) => onOpenSettings(event.currentTarget)}>
                <Settings2 size={14} />
                Graph options
              </button>
            ) : null}
          </div>
        ) : (
          <GraphCanvas
            ref={canvas}
            model={shown}
            tones={graph.tones}
            labels={config.labels}
            arrows={config.arrows}
            spacing={config.spacing}
            frozen={frozen}
            focusPageId={focused || undefined}
            depth={depth}
            onOpen={onClickNode}
            onContext={(id) => nodeMenu(id)}
            onBackgroundClick={() => setSelected("")}
            emphasizeSelected
            highlightIds={highlightIds}
            selectedId={selected || current || undefined}
            wheel={inline ? "modifier" : "zoom"}
            compact={compact}
            fitKey={`${view.id}|${config.groupBy}|${config.orphans}`}
            aria-label={`Graph of ${plural(rowCount, "row", "rows")} and ${plural(connections, "connection", "connections")}`}
          />
        )}

        {focused ? (
          <div className="graph-focusbar db-graph-focusbar" role="group" aria-label="Focus">
            <Crosshair size={13} className="graph-focusbar-icon" aria-hidden="true" />
            <span className="graph-focus-label">
              Around <strong>{nodeTitle(focused)}</strong>
            </span>
            <div className="segmented graph-depth" role="group" aria-label="Hops shown">
              {DEPTHS.map((value) => (
                <button
                  key={value}
                  type="button"
                  className={value === depth ? "active" : ""}
                  aria-pressed={value === depth}
                  title={`${value} ${value === 1 ? "hop" : "hops"} out (${value})`}
                  onClick={() => setDepth(value)}
                >
                  {value}
                </button>
              ))}
            </div>
            <button type="button" className="icon-button tiny" onClick={clearFocus} aria-label="Show the whole graph" title="Show the whole graph (Esc)">
              <X size={13} />
            </button>
          </div>
        ) : null}

        {!allHidden ? (
          <div className="graph-zoom db-graph-zoom" role="group" aria-label="View">
            <button type="button" className="icon-button" onClick={() => canvas.current?.zoomBy(1.3)} aria-label="Zoom in" title="Zoom in (+)">
              <Plus size={15} />
            </button>
            <button type="button" className="icon-button" onClick={() => canvas.current?.zoomBy(1 / 1.3)} aria-label="Zoom out" title="Zoom out (−)">
              <Minus size={15} />
            </button>
            <button type="button" className="icon-button" onClick={() => canvas.current?.fit()} aria-label="Fit to screen" title="Fit to screen (F)">
              <Scan size={14} />
            </button>
            <span className="graph-zoom-divider" aria-hidden="true" />
            <button type="button" className="icon-button" onClick={() => canvas.current?.reheat(true)} aria-label="Re-run the layout" title="Re-run the layout (R)">
              <Shuffle size={14} />
            </button>
            <button
              type="button"
              className={`icon-button${frozen ? " is-on" : ""}`}
              onClick={() => setFrozen((now) => !now)}
              aria-pressed={frozen}
              aria-label="Freeze the layout"
              title={frozen ? "Unfreeze the layout (Space)" : "Freeze the layout: dragged nodes stay put (Space)"}
            >
              <Snowflake size={14} />
            </button>
          </div>
        ) : null}

        {!allHidden ? (
          <GraphLegend
            folders={hubs > 0}
            collections={false}
            pageLabel="Row"
            folderLabel={schema.properties.find((p) => p.id === config.groupBy)?.name || "Group"}
            groups={graph.colorGroups}
            groupsLabel={colorProperty?.name || "Colours"}
            activeGroup={group}
            onToggleGroup={(key) => setGroup((now) => (now === key ? null : key))}
            hint={compact ? undefined : "Click to open · Right-click for more"}
          />
        ) : null}

        {hint ? (
          <div className="db-graph-hint" role="status">
            Hold {MOD_KEY} and scroll to zoom
          </div>
        ) : null}
      </div>
    </div>
  );
}
