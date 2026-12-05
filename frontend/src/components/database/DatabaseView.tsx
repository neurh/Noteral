import { Check, ChevronDown, ChevronRight, Copy, Database, Download, GripVertical, Lock, MoreHorizontal, Pencil, Plus, Search, SlidersHorizontal, Smile, Table2, Trash2, X } from "lucide-react";
import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { kindOf, useAppStore } from "../../store";
import {
  NO_GROUP,
  VIEW_TYPES,
  applyView,
  countRules,
  defaultFilter,
  defaultSchema,
  isComputed,
  newView,
  parseSchema,
  propertyById,
  rowsOf,
  seedForView,
  serializeSchema,
  uid,
  valueType,
  type BoardGroup,
  type DatabaseRow,
  type DatabaseView as View,
  type Property,
  type RowValues,
  type ViewType,
} from "../../lib/database";
import { api, errorMessage } from "../../lib/api";
import { csvFileName, toCSV } from "../../lib/databaseCsv";
import { withFormulas } from "../../lib/databaseFormulas";
import { adaptViewTo, moveItem, refsOf, reorderViews, resolveEntries, type ViewRef } from "../../lib/databaseRefs";
import { openRowIn } from "../../lib/rowPeek";
import { defaultTemplateId } from "../../lib/databaseTemplates";
import { NewRowButton } from "./NewRowButton";
import { addRowFromTemplate, createDatabaseTemplate, deleteDatabaseTemplate, duplicateDatabaseTemplate } from "./templateActions";
import { PageIcon } from "../PageIcon";
import { AdvancedFilter } from "./AdvancedFilter";
import { BoardView } from "./BoardView";
import { CalendarView } from "./CalendarView";
import { GalleryView, ListView } from "./Cards";
import { ChartView } from "./ChartView";
import { DbGraphView } from "./DbGraphView";
import { CustomView } from "./CustomView";
import { FilterBar, FilterIcon, PropertyPicker, SortEditor, SortIcon, starterGroup } from "./FilterSort";
import { consumeDragClick, startReorder } from "./dragReorder";
import { OptionChip, ViewGlyph, ViewIcon } from "./parts";
import { Popover } from "./Popover";
import { TableView } from "./TableView";
import { SourcePicker } from "./SourcePicker";
import { ViewSettings, groupablePropertiesFor, type SettingsPage } from "./ViewSettings";
import { updateView } from "./ops";
import { RowHoldContext, groupRowsHeld, useRowHold, useRowHoldApi } from "./rowHold";
import { EMPTY, RowSelectionContext, SELECT_ROWS_EVENT, sameRows, type RowSelectionApi } from "./rowSelection";
import { useRowMarquee } from "./useRowMarquee";
import { popups, type PopupMenuItem } from "../../lib/popups";
import { updateSchemaOf, useDatabase, type DatabaseApi } from "./useDatabase";
import { pageFromState } from "../../lib/pageSelectors";
import { useDatabaseStatus } from "../../lib/databaseStatus";

const IconPickerDialog = lazy(() => import("../IconPickerDialog").then((module) => ({ default: module.IconPickerDialog })));

function storedView(key: string): string | null {
  try {
    return localStorage.getItem(`noteral.db.view.${key}`);
  } catch {
    return null;
  }
}

function storeView(key: string, viewId: string) {
  try {
    localStorage.setItem(`noteral.db.view.${key}`, viewId);
  } catch {
    // Private mode or quota: the choice just isn't remembered.
  }
}

interface DatabaseViewProps {
  databaseId: string;
  /** Embedded in another page as a block (shows its own title row). */
  inline?: boolean;
  /** Distinguishes several embeds of one database when remembering the view. */
  stateKey?: string;
  /** A block's own list of views, possibly from several databases (empty: the database's views). */
  refs?: ViewRef[];
  /** Saves the block's view list; without it the views can't mix sources. */
  onRefsChange?: (refs: ViewRef[]) => void;
  /** Block id that owns views the block creates. */
  ownerId?: string;
}

/** Popups opened from a selection (its menu, a delete confirmation, the undo toast): pressing in them keeps it. */
const KEEPS_ROW_SELECTION = ".popup-menu, .db-popover, .modal-backdrop, .toast-stack";

/** The inline database's own actions: the title bar's "…" menu, and the toolbar's while the title is hidden. */
export function titleMenuItems({ onOpen, onPickIcon, titleShown, onToggleTitle }: { onOpen: () => void; onPickIcon: () => void; titleShown: boolean; onToggleTitle: () => void }): PopupMenuItem[] {
  return [
    { id: "db-open-page", label: "Open as full page", icon: "arrow-up-right", run: onOpen },
    { id: "db-change-icon", label: "Change icon", icon: "smile", run: onPickIcon },
    { type: "separator" },
    { id: "db-toggle-title", label: titleShown ? "Hide title" : "Show title", icon: titleShown ? "eye-off" : "eye", run: onToggleTitle },
  ];
}

interface InlineTitleProps {
  databaseId: string;
  title: string;
  icon: string;
  onPickIcon: () => void;
  onHide: () => void;
}

function InlineTitle({ databaseId, title, icon, onPickIcon, onHide }: InlineTitleProps) {
  const renamePage = useAppStore((state) => state.renamePage);
  const selectPage = useAppStore((state) => state.selectPage);
  const [text, setText] = useState(title);
  useEffect(() => setText(title), [title]);
  const commit = () => {
    const clean = text.trim() || "Untitled";
    if (clean !== title) void renamePage(databaseId, clean);
    else setText(title);
  };
  return (
    <div className="db-inline-title">
      <button type="button" className="db-title-icon db-title-icon-button" aria-label="Change icon" title="Change icon" onClick={onPickIcon}>
        <PageIcon value={icon} size={18} fallback={<Table2 size={17} />} />
      </button>
      <input
        className="db-inline-title-input"
        value={text}
        placeholder="Untitled"
        aria-label="Collection name"
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key === "Escape") {
            setText(title);
            event.currentTarget.blur();
          }
        }}
      />
      <button
        type="button"
        className="icon-button tiny db-inline-open"
        aria-label="Collection actions"
        title="Collection actions"
        aria-haspopup="menu"
        onClick={(event) =>
          void popups.menuAt(event.currentTarget, titleMenuItems({ onOpen: () => void selectPage(databaseId), onPickIcon, titleShown: true, onToggleTitle: onHide }), { width: 210, placement: "bottom-end" })
        }
      >
        <MoreHorizontal size={15} />
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ tabs */

const MORE_WIDTH = 64;
const MORE_WIDTH_SHORT = 44;
const ADD_WIDTH = 30;

/**
 * View tabs that share the header row with the actions. Tabs that don't fit
 * collapse into a "N more" menu; the active tab always stays visible. Tabs
 * (and rows of the "more" menu) drag to reorder.
 */
function ViewTabs({
  views,
  activeId,
  onSelect,
  onMenu,
  onAdd,
  onReorder,
}: {
  views: View[];
  activeId: string;
  onSelect: (id: string) => void;
  onMenu: (view: View, anchor: HTMLElement) => void;
  onAdd: (anchor: HTMLElement) => void;
  onReorder: (id: string, targetId: string, after: boolean) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const measure = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const moreList = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(views.length);
  const [more, setMore] = useState<HTMLElement | null>(null);

  const recompute = useCallback(() => {
    const container = box.current;
    const sizer = measure.current;
    if (!container || !sizer) return;
    const available = container.clientWidth;
    const widths = Array.from(sizer.children).map((child) => (child as HTMLElement).offsetWidth + 2);
    const total = widths.reduce((sum, width) => sum + width, 0);
    if (total + ADD_WIDTH <= available) {
      setFit(views.length);
      return;
    }
    // Matches the container query that shortens "N more" to "+N".
    const db = container.closest(".db") as HTMLElement | null;
    let used = ADD_WIDTH + ((db?.clientWidth ?? 999) <= 520 ? MORE_WIDTH_SHORT : MORE_WIDTH);
    let count = 0;
    for (const width of widths) {
      if (used + width > available) break;
      used += width;
      count++;
    }
    setFit(Math.max(1, count));
  }, [views.length]);

  useLayoutEffect(() => {
    recompute();
  }, [recompute, views]);
  useEffect(() => {
    const container = box.current;
    if (!container) return;
    const observer = new ResizeObserver(() => recompute());
    observer.observe(container);
    return () => observer.disconnect();
  }, [recompute]);

  const activeIndex = Math.max(0, views.findIndex((view) => view.id === activeId));
  let shown = views.slice(0, fit);
  if (activeIndex >= fit) shown = [...views.slice(0, Math.max(0, fit - 1)), views[activeIndex]];
  const shownIds = new Set(shown.map((view) => view.id));
  const hidden = views.filter((view) => !shownIds.has(view.id));
  const canReorder = views.length > 1;

  const tab = (item: View, measuring = false) => (
    <button
      key={item.id}
      type="button"
      role={measuring ? undefined : "tab"}
      tabIndex={measuring ? -1 : undefined}
      aria-selected={measuring ? undefined : item.id === activeId}
      className={`db-tab ${item.id === activeId ? "is-active" : ""}`}
      data-reorder-id={measuring ? undefined : item.id}
      onPointerDown={
        measuring || !canReorder
          ? undefined
          : (event) => row.current && startReorder(event, { axis: "x", container: row.current, id: item.id, onDrop: onReorder })
      }
      onClick={
        measuring
          ? undefined
          : (event) => {
              if (consumeDragClick()) return;
              if (item.id === activeId) onMenu(item, event.currentTarget);
              else onSelect(item.id);
            }
      }
      onContextMenu={
        measuring
          ? undefined
          : (event) => {
              event.preventDefault();
              onMenu(item, event.currentTarget);
            }
      }
      title={item.name}
    >
      <ViewGlyph view={item} />
      <span className="db-tab-name">{item.name}</span>
      {item.id === activeId ? <ChevronDown size={12} className="db-tab-caret" /> : null}
    </button>
  );

  return (
    <div className="db-tabs" ref={box}>
      <div className="db-tabs-measure" ref={measure} aria-hidden>
        {views.map((item) => tab(item, true))}
      </div>
      <div className="db-tabs-row" role="tablist" aria-label="Views" ref={row}>
        {shown.map((item) => tab(item))}
        {hidden.length ? (
          <button type="button" className="db-tab db-tab-more" aria-haspopup="menu" aria-label={`${hidden.length} more views`} onClick={(event) => setMore(event.currentTarget)}>
            <span className="db-tab-more-full">{hidden.length} more</span>
            <span className="db-tab-more-short" aria-hidden>+{hidden.length}</span>
            <ChevronDown size={12} />
          </button>
        ) : null}
        <button type="button" className="icon-button tiny db-add-view" aria-label="Add a view" title="Add a view" onClick={(event) => onAdd(event.currentTarget)}>
          <Plus size={14} />
        </button>
      </div>
      {more ? (
        <Popover anchor={more} onClose={() => setMore(null)} width={230} label="More views">
          <div className="db-menu">
            <div className="db-menu-label">Views</div>
            <div className="db-menu-scroll db-reorder-list" ref={moreList}>
              {views.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`db-menu-item db-view-row ${item.id === activeId ? "is-active" : ""}`}
                  data-reorder-id={item.id}
                  onPointerDown={canReorder ? (event) => moreList.current && startReorder(event, { axis: "y", container: moreList.current, id: item.id, onDrop: onReorder }) : undefined}
                  onClick={() => {
                    if (consumeDragClick()) return;
                    setMore(null);
                    onSelect(item.id);
                  }}
                >
                  {canReorder ? <GripVertical size={13} className="db-view-row-grip" /> : null}
                  <ViewGlyph view={item} />
                  <span className="db-menu-item-text">{item.name}</span>
                  {item.id === activeId ? <Check size={14} className="db-menu-check" /> : null}
                </button>
              ))}
            </div>
            <div className="db-menu-sep" />
            <button
              type="button"
              className="db-menu-item"
              onClick={() => {
                const anchor = more;
                setMore(null);
                onAdd(anchor);
              }}
            >
              <Plus size={14} /> Add a view
            </button>
          </div>
        </Popover>
      ) : null}
    </div>
  );
}

/* --------------------------------------------------------------- groups */

/** Values that put a new row into a group. */
function seedForGroup(property: Property, group: BoardGroup): RowValues {
  const type = valueType(property);
  if (isComputed(property.type)) return {};
  if (type === "checkbox") return { [property.id]: group.id === "true" };
  if (property.type === "relation") return group.id === NO_GROUP ? {} : { [property.id]: [group.id] };
  if (group.id === NO_GROUP) return {};
  if (type === "select" || type === "status") return { [property.id]: group.id };
  if (type === "multiSelect") return { [property.id]: [group.id] };
  return {};
}

const defaultLimit = (inline: boolean) => (inline ? 25 : 50);

/** Shows the first N rows and a "Load more" button. */
function Paged({ rows, limit, children }: { rows: DatabaseRow[]; limit: number; children: (rows: DatabaseRow[]) => ReactNode }) {
  const [shown, setShown] = useState(limit);
  useEffect(() => setShown(limit), [limit]);
  const visible = rows.length > shown ? rows.slice(0, shown) : rows;
  return (
    <>
      {children(visible)}
      {rows.length > shown ? (
        <button type="button" className="db-load-more" onClick={() => setShown((count) => count + limit)}>
          <ChevronDown size={13} /> Load more <span>{rows.length - shown} hidden</span>
        </button>
      ) : null}
    </>
  );
}

function GroupedRows({
  db,
  view,
  rows,
  property,
  limit,
  render,
}: {
  db: DatabaseApi;
  view: View;
  rows: DatabaseRow[];
  property: Property;
  limit: number;
  render: (rows: DatabaseRow[], seed: RowValues) => ReactNode;
}) {
  const { held } = useRowHoldApi();
  const groups = useMemo(() => groupRowsHeld(rows, property, held), [rows, property, held]);
  const hidden = new Set(view.hiddenGroups ?? []);
  const collapsed = new Set(view.collapsedGroups ?? []);
  const visible = groups.filter((group) => !hidden.has(group.id) && !((view.hideEmptyGroups || group.id === NO_GROUP) && !group.rows.length));
  const toggle = (id: string) =>
    updateView(db, view.id, (target) => {
      const next = new Set(target.collapsedGroups ?? []);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      target.collapsedGroups = [...next];
    });
  const hasOptions = ["select", "status", "multiSelect"].includes(valueType(property));
  return (
    <div className="db-groups">
      {visible.map((group) => {
        const isCollapsed = collapsed.has(group.id);
        return (
          <section key={group.id} className={`db-group ${isCollapsed ? "is-collapsed" : ""}`}>
            <button type="button" className="db-group-head" aria-expanded={!isCollapsed} onClick={() => toggle(group.id)}>
              <ChevronRight size={14} className="db-group-chevron" />
              {hasOptions && group.option ? <OptionChip option={group.option} /> : <span className="db-group-name">{group.name}</span>}
              <span className="db-group-count">{group.rows.length}</span>
            </button>
            {isCollapsed ? null : (
              <div className="db-group-body">
                <Paged rows={group.rows} limit={limit}>
                  {(slice) => render(slice, seedForGroup(property, group))}
                </Paged>
              </div>
            )}
          </section>
        );
      })}
      {!visible.length ? <div className="db-count">No groups to show</div> : null}
    </div>
  );
}

/* ----------------------------------------------------------------- view */

const NO_REFS: ViewRef[] = [];

export function DatabaseView({ databaseId, inline = false, stateKey, refs = NO_REFS, onRefsChange, ownerId }: DatabaseViewProps) {
  // Every database this block shows views from.
  const sourceIds = useMemo(() => [...new Set([databaseId, ...refs.map((ref) => ref.db)])], [databaseId, refs]);
  const sourceData = useAppStore(useShallow((state) => sourceIds.map((id) => { const page = pageFromState(state, id); return page && !page.deletedAt ? page.data : null; })));
  const schemas = useMemo(() => new Map(sourceIds.map((id, index) => [id, sourceData[index] === null ? undefined : parseSchema(sourceData[index])])), [sourceIds, sourceData]);
  const { entries, linked } = useMemo(() => resolveEntries(databaseId, refs, schemas), [databaseId, refs, schemas]);

  const key = stateKey ?? databaseId;
  const [viewId, setViewIdState] = useState<string | null>(() => storedView(key));
  const entry = entries.find((item) => item.view.id === viewId) ?? entries[0];
  const source = entry?.source ?? databaseId;
  const base = useDatabase(source);
  const { schema } = base;
  const view: View | undefined = entry ? schema.views.find((item) => item.id === entry.view.id) ?? entry.view : undefined;
  const sourceMeta = base.meta;
  const setViewId = (id: string) => {
    setViewIdState(id);
    storeView(key, id);
  };

  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const [editTitleFor, setEditTitleFor] = useState<string | null>(null);
  const [editRuleId, setEditRuleId] = useState<string | null>(null);
  const [addView, setAddView] = useState<{ anchor: HTMLElement; page: "layouts" | "sources" } | null>(null);
  const [viewMenu, setViewMenu] = useState<{ view: View; anchor: HTMLElement } | null>(null);
  const [settings, setSettings] = useState<{ anchor: HTMLElement; page?: SettingsPage } | null>(null);
  const [iconFor, setIconFor] = useState<{ viewId: string; source: string; anchor: HTMLElement | null } | null>(null);
  const [filterPick, setFilterPick] = useState<HTMLElement | null>(null);
  const [sortAnchor, setSortAnchor] = useState<HTMLElement | null>(null);
  const [advanced, setAdvanced] = useState<HTMLElement | null>(null);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const filterButton = useRef<HTMLButtonElement>(null);
  const workspaceId = useAppStore((state) => state.workspace?.id ?? "");

  const liveRows = useMemo(() => (view ? applyView(base.rows, schema, view, search) : []), [base.rows, schema, view, search]);
  // While a card edits a value in place, the view keeps its layout (see rowHold.ts).
  const { rows, api: rowHold } = useRowHold(liveRows, base.rows);
  // The database's own page reports what it shows to the status bar.
  const viewName = view?.name ?? "";
  const viewType = view?.type ?? "table";
  const propertyCount = schema.properties.length + 1;
  const publishStatus = !inline && source === databaseId && !!view;
  useEffect(() => {
    if (!publishStatus) return;
    useDatabaseStatus.getState().set(databaseId, { shown: rows.length, total: base.rows.length, properties: propertyCount, viewName, viewType });
  }, [publishStatus, databaseId, rows.length, base.rows.length, propertyCount, viewName, viewType]);
  useEffect(() => {
    if (!publishStatus) return;
    return () => useDatabaseStatus.getState().set(databaseId, null);
  }, [publishStatus, databaseId]);
  const openIn = view?.openIn ?? "modal";
  const rowIds = useMemo(() => rows.map((row) => row.id), [rows]);
  // Views open rows through the view's "Open pages in" setting.
  const db: DatabaseApi = useMemo(() => ({ ...base, openRow: (rowId: string) => void openRowIn(openIn, rowId, rowIds) }), [base, openIn, rowIds]);

  // Rows picked by checkbox, marquee or right-click, shared by the view's layouts.
  const [selectedRows, setSelectedRows] = useState<ReadonlySet<string>>(EMPTY);
  const rowSelection: RowSelectionApi = useMemo(() => ({ selected: selectedRows, setSelected: setSelectedRows }), [selectedRows]);
  const selectedRef = useRef(selectedRows);
  selectedRef.current = selectedRows;
  const pickRows = useCallback((ids: string[]) => setSelectedRows((current) => (sameRows(current, ids) ? current : ids.length ? new Set(ids) : EMPTY)), []);
  const [rootEl, setRootEl] = useState<HTMLDivElement | null>(null);
  const viewKey = `${source}:${view?.id ?? ""}`;
  useEffect(() => setSelectedRows(EMPTY), [viewKey]);
  // Rows that leave the view (filtered out, deleted) leave the selection.
  useEffect(() => {
    setSelectedRows((current) => {
      if (!current.size) return current;
      const shown = new Set(rowIds);
      const next = [...current].filter((id) => shown.has(id));
      return next.length === current.size ? current : next.length ? new Set(next) : EMPTY;
    });
  }, [rowIds]);
  useRowMarquee(rootEl, { onSelect: pickRows, getSelected: () => selectedRef.current, enabled: true });
  // The page's marquee picks this database's rows when its box covers only this database.
  useEffect(() => {
    if (!rootEl) return;
    const onPick = (event: Event) => pickRows((event as CustomEvent<string[]>).detail ?? []);
    rootEl.addEventListener(SELECT_ROWS_EVENT, onPick);
    return () => rootEl.removeEventListener(SELECT_ROWS_EVENT, onPick);
  }, [rootEl, pickRows]);
  const hasSelection = selectedRows.size > 0;
  useEffect(() => {
    if (!hasSelection) return;
    // A press anywhere else lets go of the selection; ⌘/Ctrl/Shift-presses in the view add to it.
    const onDown = (event: MouseEvent) => {
      if (event.button !== 0) return;
      const target = event.target instanceof Element ? event.target : null;
      if (!target || target.closest(KEEPS_ROW_SELECTION)) return;
      if (rootEl?.contains(target)) {
        if (target.closest(".db-row-check, .db-selection-bar")) return;
        if (event.shiftKey || event.metaKey || event.ctrlKey) return;
      }
      setSelectedRows(EMPTY);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const focused = document.activeElement;
      // Not while something else has focus (a field, a dialog); the page around the database is fine.
      const elsewhere = focused && focused !== document.body && !rootEl?.contains(focused) && !(rootEl && focused.contains(rootEl));
      if (focused?.closest(KEEPS_ROW_SELECTION) || elsewhere) return;
      setSelectedRows(EMPTY);
    };
    document.addEventListener("mousedown", onDown, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [hasSelection, rootEl]);
  const [pickDatabaseIcon, setPickDatabaseIcon] = useState(false);

  useEffect(() => {
    if (searchOpen) searchRef.current?.focus();
  }, [searchOpen]);

  if (!base.meta) {
    return (
      <div className="db-missing">
        <Database size={16} /> This collection was deleted or moved to trash.
      </div>
    );
  }
  if (!view) return null;
  const current = view;
  const tabViews = entries.map((item) => (item.view.id === current.id ? current : item.view));
  const sourceOf = (id: string) => entries.find((item) => item.view.id === id)?.source ?? source;

  // Saves a view as CSV: its visible columns and the rows it shows. The open
  // view keeps its search; another view is exported as configured.
  async function exportCsv(target: View) {
    const state = useAppStore.getState();
    const from = sourceOf(target.id);
    let data = { schema, rows: base.rows };
    if (from !== source) {
      const raw = pageFromState(state, from);
      data = withFormulas(rowsOf(state.pages, from), parseSchema(raw?.data));
    }
    const exported = data.schema.views.find((item) => item.id === target.id) ?? target;
    const rows = applyView(data.rows, data.schema, exported, target.id === current.id ? search : "");
    const title = pageFromState(state, from)?.title ?? "";
    try {
      const result = await api.saveTextFile("Export view as CSV", csvFileName(title, exported.name), "CSV", "*.csv", toCSV(rows, data.schema, exported));
      if (result?.path) state.notify(`Exported ${rows.length} ${rows.length === 1 ? "row" : "rows"} to ${result.path}`, "success");
    } catch (error) {
      state.notify(errorMessage(error), "error");
    }
  }
  // Blocks can mix sources; the database's own page cannot.
  const canLink = !!onRefsChange;

  // "New" (and a board column's or calendar day's +) starts from the view's default template.
  const defaultTemplate = defaultTemplateId(schema, current, base.templates);
  async function addRow(extra?: RowValues, templateId = defaultTemplate) {
    // The view's filters seed the row (values and title), so it lands inside the view.
    const seed = seedForView(schema, current);
    const meta = templateId
      ? await addRowFromTemplate(source, templateId, seed.values, { extra, fallbackTitle: seed.title })
      : await db.addRow({ ...seed.values, ...(extra ?? {}) }, seed.title);
    if (!meta) return;
    // A row from a template lands in the view like any new row; it doesn't open (that
    // looked like editing the template). The toast names the template and can open it.
    if (current.type === "calendar" || current.type === "chart" || current.type === "graph" || current.type === "custom") db.openRow(meta.id);
    else {
      setEditTitleFor(meta.id);
      const template = templateId ? base.templates.find((row) => row.id === templateId) : undefined;
      if (template) {
        const rowId = meta.id;
        useAppStore.getState().notify(`Added a row from “${template.meta.title.trim() || "Untitled"}”.`, "success", { label: "Open", run: () => db.openRow(rowId) });
      }
    }
  }

  async function newTemplate() {
    const page = await createDatabaseTemplate(source);
    if (page) void openRowIn(openIn, page.id, [page.id]);
  }

  /** Adds a view of `type` reading `from`, at the end of the tabs. */
  /** Any database's schema, including ones this block doesn't show yet. */
  function schemaOf(id: string) {
    if (schemas.has(id)) return schemas.get(id);
    const meta = useAppStore.getState().pages.find((page) => page.id === id && !page.deletedAt);
    return meta?.kind === "database" ? parseSchema(meta.data) : undefined;
  }

  function createView(type: ViewType, from: string) {
    const target = schemaOf(from);
    if (!target) return;
    if (!linked && from === databaseId) {
      // The database's own views: shared with its page and other blocks.
      const fresh = newView(type, target);
      updateSchemaOf(from, (draft) => {
        draft.views.push(fresh);
      });
      setViewId(fresh.id);
      return;
    }
    if (!onRefsChange) return;
    const fresh: View = { ...newView(type, target), owner: ownerId ?? "block" };
    updateSchemaOf(from, (draft) => {
      draft.views.push(fresh);
    });
    onRefsChange([...refsOf(entries), { db: from, view: fresh.id }]);
    setViewId(fresh.id);
  }

  /**
   * Creates a brand new database and adds a table view of it to this block.
   * It lives in the page being edited (the block's host), like a database
   * made from the slash menu.
   */
  async function createSourceView() {
    const state = useAppStore.getState();
    const active = [pageFromState(state, state.activePageId)].find((page) => page && !page.deletedAt);
    const parentId = active && kindOf(active) === "page" ? active.id : pageFromState(state, databaseId)?.parentId ?? "";
    const meta = await state.createItem("database", parentId, { open: false, data: serializeSchema(defaultSchema()) });
    if (meta) createView("table", meta.id);
  }

  function duplicate(id: string) {
    const from = sourceOf(id);
    const copyId = uid("view");
    updateSchemaOf(from, (draft) => {
      const index = draft.views.findIndex((item) => item.id === id);
      if (index < 0) return;
      const original = draft.views[index];
      const copy: View = { ...structuredClone(original), id: copyId, name: `${original.name} copy` };
      if (linked) copy.owner = ownerId ?? "block";
      draft.views.splice(index + 1, 0, copy);
    });
    if (linked && onRefsChange) {
      const next = refsOf(entries);
      const at = next.findIndex((ref) => ref.view === id);
      next.splice(at + 1, 0, { db: from, view: copyId });
      onRefsChange(next);
    }
    setViewId(copyId);
  }

  function remove(id: string) {
    if (entries.length <= 1) return;
    const from = sourceOf(id);
    const next = entries.find((item) => item.view.id !== id);
    if (linked && onRefsChange) {
      const owned = entries.find((item) => item.view.id === id)?.view.owner;
      onRefsChange(refsOf(entries).filter((ref) => ref.view !== id));
      // A view the block made for itself goes with it; shared views stay on the database.
      if (owned) updateSchemaOf(from, (draft) => { draft.views = draft.views.filter((item) => item.id !== id); });
    } else {
      updateSchemaOf(from, (draft) => {
        if (draft.views.length <= 1) return;
        draft.views = draft.views.filter((item) => item.id !== id);
      });
    }
    if (next && id === current.id) setViewId(next.view.id);
  }

  function reorder(id: string, targetId: string, after: boolean) {
    if (linked && onRefsChange) {
      onRefsChange(moveItem(refsOf(entries), (ref) => ref.view, id, targetId, after));
      return;
    }
    updateSchemaOf(databaseId, (draft) => reorderViews(draft, id, targetId, after));
  }

  /** Points a view at another database: the block gets its own view there. */
  function changeSource(id: string, to: string) {
    const target = schemaOf(to);
    if (!target) return;
    const old = entries.find((item) => item.view.id === id);
    if (!onRefsChange || !old || old.source === to) return;
    const fresh: View = { ...adaptViewTo(old.view, newView(old.view.type, target)), owner: ownerId ?? "block" };
    updateSchemaOf(to, (draft) => {
      draft.views.push(fresh);
    });
    onRefsChange(refsOf(entries).map((ref) => (ref.view === id ? { db: to, view: fresh.id } : ref)));
    if (old.view.owner) updateSchemaOf(old.source, (draft) => { draft.views = draft.views.filter((item) => item.id !== id); });
    setViewId(fresh.id);
  }

  const openSettings = (anchor?: HTMLElement, page?: SettingsPage) => {
    const target = anchor ?? settingsButton.current;
    if (target) setSettings({ anchor: target, page });
  };
  const openAdvanced = (anchor?: HTMLElement) => {
    if (!current.advanced) updateView(db, current.id, (target) => { target.advanced = starterGroup(schema); });
    setAdvanced(anchor ?? filterButton.current ?? settingsButton.current);
  };
  const total = db.rows.length;
  const filterCount = current.filters.length + countRules(current.advanced);
  const filtered = filterCount > 0 || search.trim().length > 0;
  const limit = current.limit || defaultLimit(inline);
  const groupProperty = current.groupBy && current.type !== "board" ? propertyById(schema, current.groupBy) : undefined;
  const grouped = groupProperty && groupablePropertiesFor(current, schema.properties).some((item) => item.id === groupProperty.id) ? groupProperty : undefined;
  const clearEditTitle = () => setEditTitleFor(null);
  const lastSource = entries[entries.length - 1]?.source ?? source;

  const renderRows = (slice: DatabaseRow[], seed: RowValues = {}): ReactNode => {
    const onAdd = () => void addRow(seed);
    if (current.type === "table")
      return <TableView db={db} view={current} rows={slice} onAddRow={onAdd} editTitleFor={editTitleFor} clearEditTitle={clearEditTitle} onFilter={setEditRuleId} />;
    if (current.type === "gallery") return <GalleryView db={db} view={current} rows={slice} onAddRow={onAdd} editTitleFor={editTitleFor} clearEditTitle={clearEditTitle} />;
    return <ListView db={db} view={current} rows={slice} onAddRow={onAdd} editTitleFor={editTitleFor} clearEditTitle={clearEditTitle} />;
  };
  const paged = current.type === "table" || current.type === "gallery" || current.type === "list";

  const titleShown = current.showTitle !== false;
  const toggleTitle = () => updateView(db, current.id, (target) => { target.showTitle = target.showTitle === false ? undefined : false; });
  const openDatabasePage = () => void useAppStore.getState().selectPage(source);
  const selectedIds = rowIds.filter((id) => selectedRows.has(id));

  return (
    <div
      ref={setRootEl}
      className={`db ${inline ? "is-inline" : "is-page"}${db.locked ? " is-locked" : ""}`}
      data-view-type={current.type}
      data-icons={current.showIcons === false ? "off" : undefined}
      data-card-size={current.type === "gallery" ? current.cardSize ?? "medium" : undefined}
      data-row-numbers={current.type === "table" && current.rowNumbers ? "on" : undefined}
    >
      {inline && titleShown ? (
        <InlineTitle databaseId={source} title={sourceMeta?.title ?? ""} icon={sourceMeta?.icon ?? ""} onPickIcon={() => setPickDatabaseIcon(true)} onHide={toggleTitle} />
      ) : null}
      <div className="db-toolbar">
        <ViewTabs
          views={tabViews}
          activeId={current.id}
          onSelect={setViewId}
          onMenu={(item, anchor) => setViewMenu({ view: item, anchor })}
          onAdd={(anchor) => setAddView({ anchor, page: "layouts" })}
          onReorder={reorder}
        />
        <div className="db-actions">
          <button
            ref={filterButton}
            type="button"
            className={`db-action ${filterCount ? "is-on" : ""}`}
            aria-label="Filter"
            title="Filter"
            onClick={(event) => {
              if (current.showFilterBar === false && filterCount) {
                updateView(db, current.id, (target) => { target.showFilterBar = true; });
                return;
              }
              setFilterPick(event.currentTarget);
            }}
          >
            <FilterIcon />
            <span className="db-action-label">Filter</span>
            {filterCount ? <span className="db-action-count">{filterCount}</span> : null}
          </button>
          <button
            type="button"
            className={`db-action ${current.sorts.length ? "is-on" : ""}`}
            aria-label="Sort"
            title="Sort"
            onClick={(event) => setSortAnchor(event.currentTarget)}
          >
            <SortIcon />
            <span className="db-action-label">Sort</span>
            {current.sorts.length ? <span className="db-action-count">{current.sorts.length}</span> : null}
          </button>
          <div className={`db-search ${searchOpen || search ? "is-open" : ""}`}>
            <button type="button" className="db-action" aria-label="Search" title="Search" onClick={() => setSearchOpen(true)}>
              <Search size={14} />
            </button>
            {searchOpen || search ? (
              <>
                <input
                  ref={searchRef}
                  className="db-search-input"
                  value={search}
                  placeholder="Type to search…"
                  aria-label="Search this collection"
                  onChange={(event) => setSearch(event.target.value)}
                  onBlur={() => {
                    if (!search) setSearchOpen(false);
                  }}
                  onKeyDown={(event) => {
                    event.stopPropagation();
                    if (event.key === "Escape") {
                      setSearch("");
                      setSearchOpen(false);
                    }
                  }}
                />
                {search ? (
                  <button type="button" className="icon-button tiny" aria-label="Clear search" onClick={() => { setSearch(""); searchRef.current?.focus(); }}>
                    <X size={12} />
                  </button>
                ) : null}
              </>
            ) : null}
          </div>
          <button ref={settingsButton} type="button" className="db-action" aria-label="View settings" title="View settings" onClick={(event) => openSettings(event.currentTarget)}>
            <SlidersHorizontal size={14} />
          </button>
          {inline && !titleShown ? (
            // The title bar's menu, while the title is hidden.
            <button
              type="button"
              className="db-action"
              aria-label="Collection actions"
              title="Collection actions"
              aria-haspopup="menu"
              onClick={(event) =>
                void popups.menuAt(event.currentTarget, titleMenuItems({ onOpen: openDatabasePage, onPickIcon: () => setPickDatabaseIcon(true), titleShown, onToggleTitle: toggleTitle }), {
                  width: 210,
                  placement: "bottom-end",
                })
              }
            >
              <MoreHorizontal size={14} />
            </button>
          ) : null}
          {db.locked ? (
            <button
              type="button"
              className="db-action db-locked-badge"
              title="Locked: properties can't be added, moved or resized. Click to unlock."
              aria-label="Unlock collection"
              onClick={() => db.updateSchema((draft) => { delete draft.locked; })}
            >
              <Lock size={13} />
            </button>
          ) : null}
          <NewRowButton
            db={db}
            view={current}
            defaultId={defaultTemplate}
            ownView={schema.views.some((item) => item.id === current.id)}
            onNew={(templateId) => void addRow(undefined, templateId)}
            onNewTemplate={() => void newTemplate()}
            onEditTemplate={(templateId) => void openRowIn(openIn, templateId, [templateId])}
            onDuplicateTemplate={(templateId) => void duplicateDatabaseTemplate(source, templateId)}
            onDeleteTemplate={(templateId) => void deleteDatabaseTemplate(source, templateId)}
          />
        </div>
      </div>
      <FilterBar db={db} view={current} editRuleId={editRuleId} setEditRuleId={setEditRuleId} onOpenAdvanced={openAdvanced} />
      <RowHoldContext.Provider value={rowHold}>
      <RowSelectionContext.Provider value={rowSelection}>
      <div className="db-body">
        {selectedIds.length ? (
          <div className="db-selection-bar" role="toolbar" aria-label="Selected pages">
            <span className="db-selection-count">{selectedIds.length} selected</span>
            <button
              type="button"
              className="db-ghost"
              onClick={() => {
                setSelectedRows(EMPTY);
                void Promise.all(selectedIds.map((id) => db.duplicateRow(id)));
              }}
            >
              <Copy size={13} /> Duplicate
            </button>
            <button
              type="button"
              className="db-ghost danger"
              onClick={() => {
                setSelectedRows(EMPTY);
                void db.deleteRows(selectedIds);
              }}
            >
              <Trash2 size={13} /> Delete
            </button>
            <button type="button" className="icon-button tiny" aria-label="Clear selection" title="Clear selection" onClick={() => setSelectedRows(EMPTY)}>
              <X size={13} />
            </button>
          </div>
        ) : null}
        {paged ? (
          grouped ? (
            <GroupedRows db={db} view={current} rows={rows} property={grouped} limit={limit} render={renderRows} />
          ) : (
            <Paged rows={rows} limit={limit}>
              {(slice) => renderRows(slice)}
            </Paged>
          )
        ) : null}
        {current.type === "board" ? (
          <BoardView
            db={db}
            view={current}
            rows={rows}
            onAddRow={(values) => void addRow(values)}
            editTitleFor={editTitleFor}
            clearEditTitle={clearEditTitle}
            onOpenSettings={(anchor) => openSettings(anchor, "group")}
          />
        ) : null}
        {current.type === "calendar" ? <CalendarView db={db} view={current} rows={rows} onAddRow={(values) => void addRow(values)} onOpenSettings={openSettings} /> : null}
        {current.type === "chart" ? <ChartView db={db} view={current} rows={rows} inline={inline} onOpenSettings={(anchor) => openSettings(anchor, "chart")} /> : null}
        {current.type === "graph" ? (
          <DbGraphView db={db} view={current} rows={rows} inline={inline} onOpenSettings={(anchor) => openSettings(anchor, "graph")} onAddRow={() => void addRow()} />
        ) : null}
        {current.type === "custom" ? <CustomView db={db} view={current} rows={rows} inline={inline} /> : null}
        {filtered && current.type !== "calendar" && current.type !== "custom" ? (
          <div className="db-count" aria-live="polite">
            {rows.length} of {total} {total === 1 ? "page" : "pages"}
          </div>
        ) : null}
        {!filtered && !total && current.type !== "table" && current.type !== "calendar" && current.type !== "graph" && current.type !== "custom" ? <div className="db-count">No pages yet</div> : null}
      </div>
      </RowSelectionContext.Provider>
      </RowHoldContext.Provider>

      {addView ? (
        <Popover anchor={addView.anchor} onClose={() => setAddView(null)} width={addView.page === "sources" ? 270 : 220} label="Add a view">
          {addView.page === "sources" ? (
            <SourcePicker
              label="New table from"
              newLabel="New source"
              onNew={() => {
                setAddView(null);
                void createSourceView();
              }}
              onPick={(from) => {
                setAddView(null);
                createView("table", from);
              }}
            />
          ) : (
            <div className="db-menu">
              <div className="db-menu-label">Add a view</div>
              {VIEW_TYPES.map((item) => (
                <button
                  key={item.type}
                  type="button"
                  className="db-menu-item"
                  onClick={() => {
                    setAddView(null);
                    createView(item.type, lastSource);
                  }}
                >
                  <ViewIcon type={item.type} /> {item.name}
                </button>
              ))}
              {canLink ? (
                <>
                  <div className="db-menu-sep" />
                  <button type="button" className="db-menu-item" onClick={() => setAddView({ anchor: addView.anchor, page: "sources" })}>
                    <Database size={14} />
                    <span className="db-menu-item-text">From another source</span>
                    <ChevronRight size={14} className="db-menu-trail" />
                  </button>
                </>
              ) : null}
            </div>
          )}
        </Popover>
      ) : null}
      {viewMenu ? (
        <Popover anchor={viewMenu.anchor} onClose={() => setViewMenu(null)} width={210} label="View options">
          <div className="db-menu">
            <button
              type="button"
              className="db-menu-item"
              onClick={() => {
                const anchor = viewMenu.anchor;
                setViewMenu(null);
                if (viewMenu.view.id !== current.id) setViewId(viewMenu.view.id);
                openSettings(anchor.isConnected ? anchor : undefined);
              }}
            >
              <Pencil size={14} /> Edit view
            </button>
            <button
              type="button"
              className="db-menu-item"
              onClick={() => {
                const target = viewMenu.view;
                setViewMenu(null);
                setIconFor({ viewId: target.id, source: sourceOf(target.id), anchor: null });
              }}
            >
              <Smile size={14} /> Change icon
            </button>
            <button
              type="button"
              className="db-menu-item"
              onClick={() => {
                const id = viewMenu.view.id;
                setViewMenu(null);
                duplicate(id);
              }}
            >
              <Copy size={14} /> Duplicate view
            </button>
            <button
              type="button"
              className="db-menu-item"
              onClick={() => {
                const target = viewMenu.view;
                setViewMenu(null);
                void exportCsv(target);
              }}
            >
              <Download size={14} /> Export view as CSV…
            </button>
            {entries.length > 1 ? (
              <button
                type="button"
                className="db-menu-item danger"
                onClick={() => {
                  const id = viewMenu.view.id;
                  setViewMenu(null);
                  remove(id);
                }}
              >
                <Trash2 size={14} /> {linked && !viewMenu.view.owner ? "Remove from block" : "Delete view"}
              </button>
            ) : null}
          </div>
        </Popover>
      ) : null}
      {settings ? (
        <ViewSettings
          db={db}
          view={current}
          anchor={settings.anchor}
          initialPage={settings.page}
          onClose={() => setSettings(null)}
          onDuplicate={() => duplicate(current.id)}
          onDelete={entries.length > 1 ? () => remove(current.id) : undefined}
          onPickIcon={() => {
            const anchor = settings.anchor;
            setSettings(null);
            setIconFor({ viewId: current.id, source, anchor });
          }}
          source={
            inline
              ? {
                  id: source,
                  title: sourceMeta?.title ?? "",
                  icon: sourceMeta?.icon ?? "",
                  onChange: canLink ? (to) => changeSource(current.id, to) : undefined,
                }
              : undefined
          }
          onOpenAdvanced={() => {
            const anchor = settings.anchor;
            setSettings(null);
            openAdvanced(filterButton.current ?? anchor);
          }}
        />
      ) : null}
      {pickDatabaseIcon ? (
        <Suspense fallback={null}>
          <IconPickerDialog
            open
            workspaceId={workspaceId}
            pageId={source}
            current={sourceMeta?.icon ?? ""}
            subtitle="Shown beside the collection's name, here and in the sidebar."
            onClose={() => setPickDatabaseIcon(false)}
            onPick={(value) => {
              setPickDatabaseIcon(false);
              void useAppStore.getState().setPageAppearance(source, value, sourceMeta?.cover ?? "");
            }}
          />
        </Suspense>
      ) : null}
      {iconFor ? (
        <Suspense fallback={null}>
          <IconPickerDialog
            open
            workspaceId={workspaceId}
            pageId={iconFor.source}
            current={entries.find((item) => item.view.id === iconFor.viewId)?.view.icon ?? ""}
            subtitle="Shown on this view's tab in place of its layout icon."
            onClose={() => setIconFor(null)}
            onPick={(value) => {
              const { viewId: id, source: from, anchor } = iconFor;
              setIconFor(null);
              updateSchemaOf(from, (draft) => {
                const target = draft.views.find((item) => item.id === id);
                if (target) target.icon = value || undefined;
              });
              // Back to the settings the picker was opened from.
              if (anchor?.isConnected) setSettings({ anchor });
            }}
          />
        </Suspense>
      ) : null}
      {filterPick ? (
        <Popover anchor={filterPick} onClose={() => setFilterPick(null)} width={240} placement="bottom-end" label="Add filter">
          <PropertyPicker
            schema={schema}
            onPick={(property) => {
              setFilterPick(null);
              const rule = defaultFilter(property);
              updateView(db, current.id, (target) => {
                target.filters = [...target.filters, rule];
                target.showFilterBar = true;
              });
              setEditRuleId(rule.id);
            }}
            footer={
              <button
                type="button"
                className="db-menu-item"
                onClick={() => {
                  const anchor = filterPick;
                  setFilterPick(null);
                  openAdvanced(anchor);
                }}
              >
                <FilterIcon /> Advanced filter
              </button>
            }
          />
        </Popover>
      ) : null}
      {sortAnchor ? <SortEditor db={db} view={current} anchor={sortAnchor} onClose={() => setSortAnchor(null)} /> : null}
      {advanced && current.advanced ? <AdvancedFilter db={db} view={current} anchor={advanced} onClose={() => setAdvanced(null)} /> : null}
    </div>
  );
}
