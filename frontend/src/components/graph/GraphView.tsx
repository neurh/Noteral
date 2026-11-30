// The workspace graph, as a tab: every page and how they link, with search,
// filters, colour groups, a focus mode that narrows it to one page's
// neighbourhood, and an inspector for the selected page.

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  CircleHelp,
  Columns2,
  Crosshair,
  ListFilter,
  Minus,
  PanelRight,
  Plus,
  RefreshCw,
  Scan,
  Search,
  Shuffle,
  SlidersHorizontal,
  Snowflake,
  X,
} from "lucide-react";
import { paneList, paneOfTab } from "../../lib/panes";
import { popups, type PopupMenuItem } from "../../lib/popups";
import { useAppStore } from "../../store";
import { KindIcon } from "../KindIcon";
import { PageIcon } from "../PageIcon";
import { GraphCanvas, useGraphModel, type GraphCanvasHandle } from "./GraphCanvas";
import {
  ancestorTrail,
  colorGroups,
  displayTitle,
  matchNodes,
  pageLinks,
  type GraphColorBy,
  type GraphPage,
} from "./graphData";
import { refreshLinkGraph, useGraphUi, useLinkGraph, type GraphLabelMode } from "./graphState";
import { GraphLegend } from "./GraphLegend";
import "../../styles/graph.css";

function plural(count: number, one: string, many: string) {
  return `${count.toLocaleString()} ${count === 1 ? one : many}`;
}

const KIND_NAMES: Record<string, string> = { page: "Page", folder: "Folder", database: "Collection" };
const COLOR_LABELS: Record<GraphColorBy, string> = { none: "One colour", kind: "Kind", folder: "Top folder" };
const LABEL_LABELS: Record<GraphLabelMode, string> = { auto: "Labels as you zoom", all: "Every label", none: "No labels" };
const depths = [1, 2, 3, 4] as const;

const SHORTCUTS: [string, string][] = [
  ["/", "Find a page"],
  ["↑ ↓", "Step through matches"],
  ["Enter", "Open the match or the selected page"],
  ["Shift Enter", "Focus on it"],
  ["Double‑click", "Open a page"],
  ["Right‑click", "Page actions"],
  ["F", "Fit to screen"],
  ["+ −", "Zoom in or out"],
  ["1–4", "Focus depth"],
  ["L", "Cycle labels"],
  ["A", "Arrows"],
  ["C", "Cycle colours"],
  ["R", "Re-run the layout"],
  ["Space", "Freeze or unfreeze"],
  ["I", "Show or hide the inspector"],
  ["Esc", "Clear search, selection, then focus"],
];

export interface GraphViewProps {
  /** The pane the tab is in, for "Open to the side". */
  paneId: string;
  active: boolean;
}

export function GraphView({ paneId, active }: GraphViewProps) {
  const pages = useAppStore((s) => s.pages);
  const activePageId = useAppStore((s) => s.activePageId);
  const selectPage = useAppStore((s) => s.selectPage);
  const workspaceName = useAppStore((s) => s.workspace?.name ?? "");
  const prefs = useGraphUi();
  const { showOrphans, showFolders, showCollections, depth, colorBy, labels, arrows, spacing, frozen, showInspector, setPrefs } = prefs;
  const focusRequest = useGraphUi((s) => s.focusRequest);
  const [focusId, setFocusId] = useState(() => useGraphUi.getState().takePendingFocus());
  const [selectedId, setSelectedId] = useState(focusId);
  const [scopeId, setScopeId] = useState("");
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const [group, setGroup] = useState<string | null>(null);
  const [help, setHelp] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const canvas = useRef<GraphCanvasHandle>(null);
  const root = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  // openGraph(pageId) while the tab is already open: focus that page now.
  useEffect(() => {
    if (!focusRequest) return;
    const next = useGraphUi.getState().takePendingFocus();
    if (!next) return;
    setFocusId(next);
    setSelectedId(next);
    setQuery("");
    setGroup(null);
  }, [focusRequest]);

  const byId = useMemo(() => {
    const map = new Map<string, GraphPage>();
    for (const page of pages) if (!page.deletedAt) map.set(page.id, { id: page.id, title: page.title, kind: page.kind, parentId: page.parentId, icon: page.icon });
    return map;
  }, [pages]);
  const graphPages = useMemo(() => [...byId.values()], [byId]);

  const focusPage = focusId ? byId.get(focusId) : undefined;
  const scopePage = scopeId ? byId.get(scopeId) : undefined;
  // A focused or scoped page that was trashed drops back to the whole graph.
  useEffect(() => {
    if (focusId && !focusPage) setFocusId("");
    if (scopeId && !scopePage) setScopeId("");
    if (selectedId && !byId.has(selectedId)) setSelectedId("");
  }, [focusId, focusPage, scopeId, scopePage, selectedId, byId]);

  const { model, loaded, error } = useGraphModel({
    showOrphans,
    showFolders,
    showCollections,
    focusId: focusPage ? focusId : undefined,
    depth,
    scopeId: scopePage ? scopeId : undefined,
  });
  const { edges } = useLinkGraph();
  const links = useMemo(() => pageLinks(graphPages, edges), [graphPages, edges]);
  const coloring = useMemo(() => colorGroups(graphPages, model.nodes, colorBy), [graphPages, model.nodes, colorBy]);
  const shownIds = useMemo(() => new Set(model.nodes.map((node) => node.id)), [model.nodes]);

  const matches = useMemo(() => matchNodes(model.nodes, query), [model.nodes, query]);
  const current = matches.length ? matches[Math.min(cursor, matches.length - 1)] : "";
  useEffect(() => setCursor(0), [query]);
  const highlight = useMemo(() => {
    if (query.trim()) return new Set(matches);
    if (group === null) return undefined;
    const ids = new Set<string>();
    for (const node of model.nodes) {
      const tone = coloring.tones.get(node.id);
      const key = coloring.groups.find((item) => item.tone === (tone ?? -1))?.key;
      if (key === group) ids.add(node.id);
    }
    return ids;
  }, [query, matches, group, model.nodes, coloring]);
  // A colouring change can drop the called-out group.
  useEffect(() => {
    if (group !== null && !coloring.groups.some((item) => item.key === group)) setGroup(null);
  }, [group, coloring.groups]);

  const openPage = useCallback((pageId: string) => void selectPage(pageId), [selectPage]);
  const openToSide = useCallback(
    (pageId: string) => {
      const store = useAppStore.getState();
      if (paneOfTab(store.layout, pageId)) {
        void store.selectPage(pageId);
        return;
      }
      const other = paneList(store.layout).find((pane) => pane.id !== paneId);
      if (other) store.focusPane(other.id);
      else store.splitPane(paneId, "right");
      void useAppStore.getState().selectPage(pageId);
    },
    [paneId],
  );
  const focusOn = useCallback((pageId: string) => {
    setFocusId(pageId);
    setSelectedId(pageId);
    setQuery("");
    setGroup(null);
  }, []);
  const select = useCallback((pageId: string, center = false) => {
    setSelectedId(pageId);
    if (center && pageId) canvas.current?.centerOn(pageId);
  }, []);

  const step = (delta: number) => {
    if (!matches.length) return;
    const next = (Math.min(cursor, matches.length - 1) + delta + matches.length) % matches.length;
    setCursor(next);
    setSelectedId(matches[next]);
    canvas.current?.centerOn(matches[next]);
  };
  // The first match is the selection while typing.
  useEffect(() => {
    if (current) setSelectedId(current);
  }, [current]);

  const refresh = async () => {
    setRefreshing(true);
    try {
      await refreshLinkGraph();
    } finally {
      setRefreshing(false);
    }
  };

  const nodeMenu = (pageId: string) => {
    const title = displayTitle(byId.get(pageId)?.title ?? "");
    setSelectedId(pageId);
    const items: PopupMenuItem[] = [
      { type: "header", label: title },
      { label: "Open", icon: "file-text", hint: "Double-click", run: () => openPage(pageId) },
      { label: "Open to the side", icon: "columns-2", run: () => openToSide(pageId) },
      { type: "separator" },
      { label: focusId === pageId ? "Focused here" : "Focus on this page", icon: "crosshair", disabled: focusId === pageId, run: () => focusOn(pageId) },
      { label: "Centre", icon: "locate-fixed", run: () => canvas.current?.centerOn(pageId) },
    ];
    void popups.menu({ items, width: 220 });
  };

  const filterItems = (): PopupMenuItem[] => {
    const folders = graphPages
      .filter((page) => !page.parentId && page.kind === "folder")
      .sort((a, b) => displayTitle(a.title).localeCompare(displayTitle(b.title)));
    return [
      { type: "header", label: "Show" },
      { label: "Orphans", description: "Pages with no links", checked: showOrphans, keepOpen: true, run: () => setPrefs({ showOrphans: !useGraphUi.getState().showOrphans }) },
      { label: "Folders", description: "Joined to what they hold", checked: showFolders, keepOpen: true, run: () => setPrefs({ showFolders: !useGraphUi.getState().showFolders }) },
      { label: "Collections", description: "Databases, joined to their rows", checked: showCollections, keepOpen: true, run: () => setPrefs({ showCollections: !useGraphUi.getState().showCollections }) },
      ...(folders.length
        ? ([
            { type: "header", label: "In" },
            { label: "All pages", checked: !scopeId, run: () => setScopeId("") },
            ...folders.slice(0, 40).map<PopupMenuItem>((page) => ({ label: displayTitle(page.title), icon: page.icon || "folder", checked: scopeId === page.id, run: () => setScopeId(page.id) })),
          ] as PopupMenuItem[])
        : []),
    ];
  };

  const displayItems = (): PopupMenuItem[] => [
    { type: "header", label: "Colour by" },
    ...(["folder", "kind", "none"] as GraphColorBy[]).map<PopupMenuItem>((mode) => ({ label: COLOR_LABELS[mode], checked: colorBy === mode, run: () => setPrefs({ colorBy: mode }) })),
    { type: "header", label: "Labels" },
    ...(["auto", "all", "none"] as GraphLabelMode[]).map<PopupMenuItem>((mode) => ({ label: LABEL_LABELS[mode], checked: labels === mode, run: () => setPrefs({ labels: mode }) })),
    { type: "separator" },
    { label: "Arrows on links", checked: arrows, hint: "A", run: () => setPrefs({ arrows: !arrows }) },
    { label: "Inspector", checked: showInspector, hint: "I", run: () => setPrefs({ showInspector: !showInspector }) },
  ];

  const clearOne = (): boolean => {
    if (help) setHelp(false);
    else if (query) setQuery("");
    else if (group !== null) setGroup(null);
    else if (selectedId && selectedId !== focusId) setSelectedId("");
    else if (focusId) {
      setFocusId("");
      setSelectedId("");
    } else return false;
    return true;
  };

  const onSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape" && query) {
      event.preventDefault();
      event.stopPropagation();
      setQuery("");
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      step(1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      step(-1);
    } else if (event.key === "Enter" && current) {
      event.preventDefault();
      if (event.shiftKey) focusOn(current);
      else openPage(current);
    }
  };

  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest("input, textarea, select, [contenteditable='true']")) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const key = event.key;
    let handled = true;
    if (key === "/") searchRef.current?.focus();
    else if (key === "?") setHelp((open) => !open);
    else if (key === "Escape") handled = clearOne();
    else if (key === "f" || key === "F") canvas.current?.fit();
    else if (key === "+" || key === "=") canvas.current?.zoomBy(1.3);
    else if (key === "-" || key === "_") canvas.current?.zoomBy(1 / 1.3);
    else if (key === "l" || key === "L") setPrefs({ labels: labels === "auto" ? "all" : labels === "all" ? "none" : "auto" });
    else if (key === "a" || key === "A") setPrefs({ arrows: !arrows });
    else if (key === "c" || key === "C") setPrefs({ colorBy: colorBy === "folder" ? "kind" : colorBy === "kind" ? "none" : "folder" });
    else if (key === "r" || key === "R") canvas.current?.reheat(event.shiftKey);
    else if (key === " ") setPrefs({ frozen: !frozen });
    else if (key === "i" || key === "I") setPrefs({ showInspector: !showInspector });
    else if (key === "Enter" && selectedId) {
      if (event.shiftKey) focusOn(selectedId);
      else openPage(selectedId);
    } else if (focusPage && /^[1-4]$/.test(key)) setPrefs({ depth: Number(key) });
    else handled = false;
    if (handled) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  // Take keyboard focus when the tab is shown, so its shortcuts work at once.
  useEffect(() => {
    if (active && document.activeElement === document.body) root.current?.focus({ preventScroll: true });
  }, [active]);

  const activeTitle = activePageId ? byId.get(activePageId)?.title : undefined;
  const empty = loaded && model.nodes.length === 0;
  const noLinks = loaded && !error && model.nodes.length > 0 && model.linkCount === 0 && !focusPage;
  // Folders are structure, not pages; collections count as pages.
  const pageCount = model.nodes.filter((node) => node.kind !== "folder").length;
  const filtersOff = (showOrphans ? 0 : 1) + (showFolders ? 1 : 0) + (showCollections ? 0 : 1) + (scopeId ? 1 : 0);

  return (
    <div
      ref={root}
      className={`graph-view${active ? " active" : ""}${showInspector ? " has-inspector" : ""}${selectedId && byId.has(selectedId) ? " has-selection" : ""}`}
      tabIndex={-1}
      onKeyDown={onKey}
      aria-hidden={!active}
      aria-label="Graph"
      role="region"
    >
      <header className="graph-toolbar">
        <div className="graph-heading">
          <h1 className="graph-title">Graph</h1>
          <p className="graph-counts" aria-live="polite">
            {loaded ? (
              <>
                <span>{plural(pageCount, "page", "pages")}</span>
                <span>{plural(model.linkCount, "link", "links")}</span>
                {model.orphanCount ? <span>{plural(model.orphanCount, "orphan", "orphans")}</span> : null}
              </>
            ) : (
              <span>Loading links…</span>
            )}
            {workspaceName ? <span className="graph-workspace">{workspaceName}</span> : null}
          </p>
        </div>
        <label className="graph-search">
          <Search size={14} aria-hidden="true" />
          <input
            ref={searchRef}
            type="search"
            value={query}
            placeholder="Find a page"
            aria-label="Find a page in the graph"
            aria-describedby="graph-search-status"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onSearchKey}
            spellCheck={false}
          />
          {query ? (
            <span id="graph-search-status" className="graph-search-status">
              {matches.length ? `${Math.min(cursor, matches.length - 1) + 1} of ${matches.length}` : "No match"}
            </span>
          ) : (
            <kbd id="graph-search-status" className="graph-search-key" title="Press / to search">
              /
            </kbd>
          )}
        </label>
        <div className="graph-actions">
          <div className="graph-filters" role="group" aria-label="Show in graph">
            <FilterChip label="Orphans" title="Pages with no links" on={showOrphans} onToggle={() => setPrefs({ showOrphans: !showOrphans })} />
            <FilterChip label="Folders" title="Folders, joined to what they hold" on={showFolders} onToggle={() => setPrefs({ showFolders: !showFolders })} />
            <FilterChip label="Collections" title="Databases, joined to their rows" on={showCollections} onToggle={() => setPrefs({ showCollections: !showCollections })} />
          </div>
          <MenuButton
            className="graph-menu-scope"
            icon={<ListFilter size={14} />}
            label={scopePage ? displayTitle(scopePage.title) : "All pages"}
            compactLabel="Filters"
            badge={filtersOff}
            title="Filter the graph"
            items={filterItems}
            on={Boolean(scopePage)}
          />
          <MenuButton icon={<SlidersHorizontal size={14} />} label={COLOR_LABELS[colorBy]} title="Colours, labels and arrows" items={displayItems} />
          <span className="graph-toolbar-divider" aria-hidden="true" />
          <button
            type="button"
            className={`icon-button graph-refresh${refreshing ? " is-busy" : ""}`}
            onClick={() => void refresh()}
            aria-label="Reload links"
            title="Reload links"
            disabled={refreshing}
          >
            <RefreshCw size={14} />
          </button>
          <button
            type="button"
            className={`icon-button${showInspector ? " is-on" : ""}`}
            onClick={() => setPrefs({ showInspector: !showInspector })}
            aria-pressed={showInspector}
            aria-label="Inspector"
            title="Inspector (I)"
          >
            <PanelRight size={15} />
          </button>
          <button type="button" className={`icon-button${help ? " is-on" : ""}`} onClick={() => setHelp((open) => !open)} aria-pressed={help} aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)">
            <CircleHelp size={15} />
          </button>
        </div>
      </header>

      <div className="graph-body">
        <div className="graph-stage" onPointerDown={() => root.current?.focus({ preventScroll: true })}>
          <GraphCanvas
            ref={canvas}
            model={model}
            focusPageId={focusPage ? focusId : undefined}
            depth={depth}
            highlightIds={highlight}
            selectedId={selectedId || undefined}
            emphasizeSelected={!query.trim() && group === null}
            tones={coloring.tones}
            labels={labels}
            arrows={arrows}
            spacing={spacing}
            frozen={frozen}
            onSelect={(id) => select(id)}
            onOpen={openPage}
            onContext={nodeMenu}
          />

          <div className="graph-focusbar" role="group" aria-label="Focus">
            {focusPage ? (
              <>
                <Crosshair size={13} className="graph-focusbar-icon" aria-hidden="true" />
                <span className="graph-focus-label">
                  Around <strong>{displayTitle(focusPage.title)}</strong>
                </span>
                <div className="segmented graph-depth" role="group" aria-label="Hops shown">
                  {depths.map((value) => (
                    <button
                      key={value}
                      type="button"
                      className={value === depth ? "active" : ""}
                      aria-pressed={value === depth}
                      title={`${value} ${value === 1 ? "hop" : "hops"} out`}
                      onClick={() => setPrefs({ depth: value })}
                    >
                      {value}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="icon-button tiny"
                  onClick={() => {
                    setFocusId("");
                    canvas.current?.fit();
                  }}
                  aria-label="Show all pages"
                  title="Show all pages (Esc)"
                >
                  <X size={13} />
                </button>
              </>
            ) : activePageId && activeTitle !== undefined ? (
              <button type="button" className="graph-focus-button" onClick={() => focusOn(activePageId)}>
                <Crosshair size={13} aria-hidden="true" />
                <span>
                  Focus on <strong>{displayTitle(activeTitle)}</strong>
                </span>
              </button>
            ) : null}
          </div>

          <div className="graph-zoom" role="group" aria-label="View">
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
              onClick={() => setPrefs({ frozen: !frozen })}
              aria-pressed={frozen}
              aria-label="Freeze the layout"
              title={frozen ? "Unfreeze the layout (Space)" : "Freeze the layout (Space)"}
            >
              <Snowflake size={14} />
            </button>
          </div>

          <GraphLegend
            folders={model.nodes.some((node) => node.kind === "folder")}
            collections={model.nodes.some((node) => node.kind === "database")}
            groups={coloring.groups}
            activeGroup={group}
            onToggleGroup={(key) => setGroup((now) => (now === key ? null : key))}
            hint="Click to select · Double-click to open"
          />

          {error ? (
            <div className="graph-empty" role="status">
              <p className="graph-empty-title">Couldn’t load links</p>
              <p>{error}</p>
              <button type="button" className="graph-empty-action" onClick={() => void refresh()}>
                Try again
              </button>
            </div>
          ) : empty ? (
            <div className="graph-empty" role="status">
              <p className="graph-empty-title">Nothing to show</p>
              <p>
                {scopePage
                  ? `Nothing in ${displayTitle(scopePage.title)} matches these filters.`
                  : showOrphans
                    ? "This workspace has no pages yet."
                    : "No page links yet. Turn on orphans to see every page."}
              </p>
            </div>
          ) : noLinks ? (
            <p className="graph-hint" role="status">
              No links yet. Type <kbd>@</kbd> or <kbd>/link</kbd> in a page to connect it to another.
            </p>
          ) : null}

          {help ? <ShortcutSheet onClose={() => setHelp(false)} /> : null}
        </div>

        {showInspector ? (
          <Inspector
            selectedId={selectedId}
            byId={byId}
            links={links}
            shown={shownIds}
            focusId={focusPage ? focusId : ""}
            nodes={pageCount}
            linkCount={model.linkCount}
            orphanCount={model.orphanCount}
            spacing={spacing}
            onSpacing={(value) => setPrefs({ spacing: value })}
            onSelect={(id) => select(id, true)}
            onOpen={openPage}
            onOpenToSide={openToSide}
            onFocus={focusOn}
            onClose={() => setPrefs({ showInspector: false })}
            onClear={() => setSelectedId("")}
          />
        ) : null}
      </div>
    </div>
  );
}

function FilterChip({ label, title, on, onToggle }: { label: string; title: string; on: boolean; onToggle: () => void }) {
  return (
    <button type="button" className={`graph-chip${on ? " is-on" : ""}`} aria-pressed={on} title={title} onClick={onToggle}>
      <span className="graph-chip-check" aria-hidden="true" />
      {label}
    </button>
  );
}

function MenuButton({
  icon,
  label,
  compactLabel,
  title,
  items,
  badge = 0,
  on = false,
  className = "",
}: {
  icon: ReactNode;
  label: string;
  compactLabel?: string;
  title: string;
  items: () => PopupMenuItem[];
  badge?: number;
  on?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={`graph-menu-button${on ? " is-on" : ""} ${className}`}
      title={title}
      aria-haspopup="menu"
      onClick={(event) => void popups.menuAt(event.currentTarget, items(), { width: 240 })}
    >
      {icon}
      <span className="graph-menu-label">{label}</span>
      {compactLabel ? <span className="graph-menu-label-compact">{compactLabel}</span> : null}
      {badge > 0 ? <span className="graph-menu-badge">{badge}</span> : null}
      <ChevronDown size={13} className="graph-menu-caret" aria-hidden="true" />
    </button>
  );
}

function ShortcutSheet({ onClose }: { onClose: () => void }) {
  return (
    <div className="graph-help" role="dialog" aria-label="Keyboard shortcuts">
      <div className="graph-help-head">
        <h2>Shortcuts</h2>
        <button type="button" className="icon-button tiny" onClick={onClose} aria-label="Close shortcuts">
          <X size={13} />
        </button>
      </div>
      <dl>
        {SHORTCUTS.map(([keys, what]) => (
          <div key={keys} className="graph-help-row">
            <dt>
              {keys.split(" ").map((part) => (
                <kbd key={part}>{part}</kbd>
              ))}
            </dt>
            <dd>{what}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

interface InspectorProps {
  selectedId: string;
  byId: Map<string, GraphPage>;
  links: { outgoing: Map<string, string[]>; incoming: Map<string, string[]> };
  shown: Set<string>;
  focusId: string;
  nodes: number;
  linkCount: number;
  orphanCount: number;
  spacing: number;
  onSpacing: (value: number) => void;
  onSelect: (id: string) => void;
  onOpen: (id: string) => void;
  onOpenToSide: (id: string) => void;
  onFocus: (id: string) => void;
  onClose: () => void;
  onClear: () => void;
}

function Inspector(props: InspectorProps) {
  const { selectedId, byId, links, shown, focusId, onSelect, onOpen, onOpenToSide, onFocus, onClose, onClear } = props;
  const page = selectedId ? byId.get(selectedId) : undefined;

  const byTitle = (ids: string[]) =>
    ids
      .map((id) => byId.get(id))
      .filter((item): item is GraphPage => Boolean(item))
      .sort((a, b) => displayTitle(a.title).localeCompare(displayTitle(b.title)));

  const ranked = useMemo(() => {
    const score = new Map<string, number>();
    for (const [id, list] of links.incoming) score.set(id, (score.get(id) ?? 0) + list.length);
    for (const [id, list] of links.outgoing) score.set(id, (score.get(id) ?? 0) + list.length);
    return [...score.entries()]
      .filter(([id]) => shown.has(id))
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([id, count]) => ({ page: byId.get(id), count }))
      .filter((entry): entry is { page: GraphPage; count: number } => Boolean(entry.page));
  }, [links, shown, byId]);

  return (
    <aside className="graph-inspector" aria-label="Inspector">
      <div className="graph-inspector-head">
        <span className="graph-inspector-kicker">{page ? "Selected" : "Overview"}</span>
        {page ? (
          <button type="button" className="icon-button tiny" onClick={onClear} aria-label="Clear the selection" title="Clear the selection (Esc)">
            <X size={13} />
          </button>
        ) : (
          <button type="button" className="icon-button tiny" onClick={onClose} aria-label="Hide the inspector" title="Hide the inspector (I)">
            <X size={13} />
          </button>
        )}
      </div>
      <div className="graph-inspector-scroll">
        {page ? (
          <PageDetails
            page={page}
            byId={byId}
            outgoing={byTitle(links.outgoing.get(page.id) ?? [])}
            incoming={byTitle(links.incoming.get(page.id) ?? [])}
            shown={shown}
            focused={focusId === page.id}
            onSelect={onSelect}
            onOpen={onOpen}
            onOpenToSide={onOpenToSide}
            onFocus={onFocus}
          />
        ) : (
          <>
            <dl className="graph-stats">
              <div>
                <dt>Pages</dt>
                <dd>{props.nodes.toLocaleString()}</dd>
              </div>
              <div>
                <dt>Links</dt>
                <dd>{props.linkCount.toLocaleString()}</dd>
              </div>
              <div>
                <dt>Orphans</dt>
                <dd>{props.orphanCount.toLocaleString()}</dd>
              </div>
            </dl>
            {ranked.length ? (
              <section className="graph-inspector-section">
                <h3>Most linked</h3>
                <ul className="graph-page-list">
                  {ranked.map(({ page: item, count }) => (
                    <li key={item.id}>
                      <PageRow page={item} hint={count.toLocaleString()} onSelect={onSelect} onOpen={onOpen} />
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            <p className="graph-inspector-tip">Click a page to see what it links to and what links back.</p>
          </>
        )}
        <section className="graph-inspector-section graph-layout-controls">
          <h3>Layout</h3>
          <label className="graph-slider">
            <span>Spacing</span>
            <input
              type="range"
              min={0.6}
              max={2}
              step={0.1}
              value={props.spacing}
              onChange={(event) => props.onSpacing(Number(event.target.value))}
              aria-valuetext={`${Math.round(props.spacing * 100)}%`}
            />
            <output>{Math.round(props.spacing * 100)}%</output>
          </label>
        </section>
      </div>
    </aside>
  );
}

function PageDetails({
  page,
  byId,
  outgoing,
  incoming,
  shown,
  focused,
  onSelect,
  onOpen,
  onOpenToSide,
  onFocus,
}: {
  page: GraphPage;
  byId: Map<string, GraphPage>;
  outgoing: GraphPage[];
  incoming: GraphPage[];
  shown: Set<string>;
  focused: boolean;
  onSelect: (id: string) => void;
  onOpen: (id: string) => void;
  onOpenToSide: (id: string) => void;
  onFocus: (id: string) => void;
}) {
  const trail = ancestorTrail(byId, page.id);
  const kind = page.kind === "folder" || page.kind === "database" ? page.kind : "page";
  return (
    <>
      <div className="graph-selected">
        <span className="graph-selected-icon" aria-hidden="true">
          <PageIcon value={page.icon} size={18} fallback={<KindIcon page={page} size={17} />} />
        </span>
        <div className="graph-selected-text">
          <h2 className="graph-selected-title">{displayTitle(page.title)}</h2>
          <p className="graph-selected-path">
            <span>{KIND_NAMES[kind]}</span>
            {trail.length ? (
              <>
                <span aria-hidden="true">·</span>
                {trail.map((item, index) => (
                  <span key={item.id} className="graph-trail-item">
                    {index > 0 ? <span aria-hidden="true">/</span> : null}
                    <button type="button" onClick={() => onSelect(item.id)} title={`Select ${displayTitle(item.title)}`}>
                      {displayTitle(item.title)}
                    </button>
                  </span>
                ))}
              </>
            ) : null}
          </p>
        </div>
      </div>
      <div className="graph-selected-actions">
        <button type="button" className="graph-action is-primary" onClick={() => onOpen(page.id)}>
          Open
        </button>
        <button type="button" className="graph-action" onClick={() => onOpenToSide(page.id)} title="Open to the side">
          <Columns2 size={13} aria-hidden="true" />
          To the side
        </button>
        <button type="button" className="graph-action" onClick={() => onFocus(page.id)} disabled={focused} title="Show only this page and its neighbours">
          <Crosshair size={13} aria-hidden="true" />
          {focused ? "Focused" : "Focus"}
        </button>
      </div>
      <dl className="graph-stats">
        <div>
          <dt>Links out</dt>
          <dd>{outgoing.length.toLocaleString()}</dd>
        </div>
        <div>
          <dt>Links in</dt>
          <dd>{incoming.length.toLocaleString()}</dd>
        </div>
      </dl>
      <LinkList title="Links to" icon={<ArrowRight size={12} />} pages={outgoing} shown={shown} empty="Links nowhere yet." onSelect={onSelect} onOpen={onOpen} />
      <LinkList title="Linked from" icon={<ArrowLeft size={12} />} pages={incoming} shown={shown} empty="Nothing links here yet." onSelect={onSelect} onOpen={onOpen} />
    </>
  );
}

function LinkList({
  title,
  icon,
  pages,
  shown,
  empty,
  onSelect,
  onOpen,
}: {
  title: string;
  icon: ReactNode;
  pages: GraphPage[];
  shown: Set<string>;
  empty: string;
  onSelect: (id: string) => void;
  onOpen: (id: string) => void;
}) {
  return (
    <section className="graph-inspector-section">
      <h3>
        {icon}
        {title}
        <span className="graph-section-count">{pages.length.toLocaleString()}</span>
      </h3>
      {pages.length ? (
        <ul className="graph-page-list">
          {pages.map((item) => (
            <li key={item.id}>
              <PageRow page={item} dim={!shown.has(item.id)} onSelect={onSelect} onOpen={onOpen} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="graph-inspector-empty">{empty}</p>
      )}
    </section>
  );
}

function PageRow({ page, hint, dim = false, onSelect, onOpen }: { page: GraphPage; hint?: string; dim?: boolean; onSelect: (id: string) => void; onOpen: (id: string) => void }) {
  return (
    <button
      type="button"
      className={`graph-page-row${dim ? " is-hidden" : ""}`}
      onClick={() => (dim ? onOpen(page.id) : onSelect(page.id))}
      onDoubleClick={() => onOpen(page.id)}
      title={dim ? "Not in the graph with these filters. Click to open." : "Click to select · Double-click to open"}
    >
      <span className="graph-page-row-icon" aria-hidden="true">
        <PageIcon value={page.icon} size={14} fallback={<KindIcon page={page} size={13} />} />
      </span>
      <span className="graph-page-row-title">{displayTitle(page.title)}</span>
      {hint ? <span className="graph-page-row-hint">{hint}</span> : null}
    </button>
  );
}
