import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { AlertTriangle, ChevronDown, LoaderCircle, RefreshCw, Search, X } from "lucide-react";
import { useAppStore } from "../../store";
import { COLLECTION_LABELS, collectionOf, type Collection } from "../../lib/collectionTab";
import {
  buildEntries,
  facetCounts,
  filterEntries,
  groupEntries,
  needsScan,
  sortEntries,
  type Entry,
  type SortKey,
} from "../../lib/collections";
import { openPageAtBlock } from "../../lib/mentions";
import { toggleTask as toggleTaskOnPage } from "../../lib/taskToggle";
import { openPageLink } from "../../browser/open";
import { COLLECTION_ICONS } from "./CollectionIcon";
import {
  BlockCard,
  BlockRow,
  NoteCard,
  NoteRow,
  CodeCard,
  CodeRow,
  FileRow,
  FileTile,
  ImageTile,
  LinkCard,
  LinkRow,
  MathCard,
  MathRow,
  PageCard,
  PageRow,
  TagCloud,
  TagRow,
  TaskCard,
  TaskRow,
  tableColumns,
  type EntryActions,
  type ItemContext,
} from "./CollectionItems";
import { COLLECTION_SPECS, VIEW_LABELS, loadPrefs, savePrefs, type CollectionPrefs, type ViewMode } from "./collectionPrefs";
import { refreshCollections, useCollectionsData, useCollectionsRefresh } from "./collectionsData";
import { ImageLightbox } from "./ImageLightbox";
import { JournalCalendar } from "./JournalCalendar";
import "../../styles/collections.css";

// A collection tab: everything of one kind across the workspace (all pages,
// every task, every image…), searchable, filterable by its facets, sorted,
// grouped and shown in the layouts that suit it.

const FIRST_BATCH = 120;
const NEXT_BATCH = 240;
const PAGE_COLLECTIONS: readonly Collection[] = ["pages", "folders", "databases", "canvases", "templates", "journal"];

export function CollectionView({ tabId }: { tabId: string }) {
  const collection = collectionOf(tabId);
  if (!collection) return <div className="collection-view active" />;
  return <CollectionScreen key={collection} collection={collection} />;
}

function CollectionScreen({ collection }: { collection: Collection }) {
  useCollectionsRefresh();
  const spec = COLLECTION_SPECS[collection];
  const label = COLLECTION_LABELS[collection];
  const Icon = COLLECTION_ICONS[collection];

  const pageList = useAppStore((state) => state.pages);
  const workspaceId = useAppStore((state) => state.workspace?.id ?? "");
  const selectPage = useAppStore((state) => state.selectPage);
  const openTags = useAppStore((state) => state.openTags);
  const notify = useAppStore((state) => state.notify);
  const openDailyNoteFor = useAppStore((state) => state.openDailyNoteFor);
  const tasks = useCollectionsData((state) => state.tasks);
  const tags = useCollectionsData((state) => state.tags);
  const items = useCollectionsData((state) => state.items);
  const truncated = useCollectionsData((state) => state.truncated);
  const loading = useCollectionsData((state) => state.loading);
  const error = useCollectionsData((state) => state.error);

  const [prefs, setPrefsState] = useState<CollectionPrefs>(() => loadPrefs(collection));
  const setPrefs = useCallback(
    (patch: Partial<CollectionPrefs>) =>
      setPrefsState((current) => {
        const next = { ...current, ...patch };
        savePrefs(collection, next);
        return next;
      }),
    [collection],
  );
  const [query, setQuery] = useState("");
  const [facets, setFacets] = useState<Set<string>>(() => new Set());
  const [limit, setLimit] = useState(FIRST_BATCH);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [lightbox, setLightbox] = useState<number | null>(null);
  const [busyKeys, setBusyKeys] = useState<Set<string>>(() => new Set());
  const searchRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  const pages = useMemo(() => new Map(pageList.map((page) => [page.id, page])), [pageList]);
  const waiting = (needsScan(collection) && !items) || (collection === "tasks" && !tasks) || (collection === "tags" && !tags);

  const all = useMemo(() => (waiting ? [] : buildEntries(collection, { pages: pageList, tasks, tags, items })), [collection, pageList, tasks, tags, items, waiting]);
  const facetList = useMemo(() => facetCounts(all), [all]);
  const shown = useMemo(() => sortEntries(filterEntries(all, query, facets), prefs.sort, pages), [all, query, facets, prefs.sort, pages]);
  const groups = useMemo(() => groupEntries(shown, prefs.view === "board" || prefs.view === "calendar" ? "none" : prefs.group, pages), [shown, prefs.group, prefs.view, pages]);

  // A new search or filter starts from the top again.
  useEffect(() => setLimit(FIRST_BATCH), [query, facets, prefs.sort, prefs.group, prefs.view]);
  // Facets that vanished (the last task in "Overdue" ticked) stop filtering.
  useEffect(() => {
    if (!facets.size) return;
    const present = new Set(facetList.map((f) => f.facet));
    const kept = [...facets].filter((f) => present.has(f));
    if (kept.length !== facets.size) setFacets(new Set(kept));
  }, [facetList, facets]);

  // "/" jumps to the search, as in the other lists.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) return;
      const root = rootRef.current;
      if (!root || root.offsetParent === null) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true'], [contenteditable='']")) return;
      if (target && target !== document.body && !root.contains(target)) return;
      event.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const images = useMemo(() => (collection === "images" ? shown : []), [collection, shown]);

  const actions = useMemo<EntryActions>(
    () => ({
      open: (entry) => {
        if (entry.type === "tag") {
          openTags(entry.title);
          return;
        }
        if (!entry.pageId) return;
        if (entry.blockId) void openPageAtBlock(selectPage, entry.pageId, entry.blockId);
        else void selectPage(entry.pageId);
      },
      openUrl: (entry, event?: MouseEvent) => {
        const url = entry.item?.url ?? "";
        if (/^(https?:|mailto:)/i.test(url)) openPageLink(url, { background: !!event && (event.ctrlKey || event.metaKey || event.button === 1), external: !!event?.shiftKey });
        else if (entry.blockId) void openPageAtBlock(selectPage, entry.pageId, entry.blockId);
      },
      toggleTask: (entry) => {
        const task = entry.task;
        if (!task || !entry.blockId || !workspaceId) return;
        const flip = (checked: boolean) =>
          useCollectionsData.setState((state) => ({
            tasks: state.tasks?.map((group) =>
              group.page.id !== entry.pageId ? group : { ...group, tasks: group.tasks?.map((t) => (t.blockId === entry.blockId ? { ...t, checked } : t)) ?? null },
            ) ?? null,
          }));
        setBusyKeys((keys) => new Set(keys).add(entry.key));
        // Ticked at once; the page is saved behind it and the list reloaded.
        flip(!task.checked);
        toggleTaskOnPage(workspaceId, entry.pageId, { blockId: entry.blockId, text: task.raw, checked: task.checked })
          .then((result) => {
            if (result === "failed") {
              flip(task.checked);
              notify("That task could not be changed.", "error");
            }
            void refreshCollections();
          })
          .catch((err) => {
            flip(task.checked);
            notify(`Could not save the task: ${err instanceof Error ? err.message : String(err)}`, "error");
          })
          .finally(() =>
            setBusyKeys((keys) => {
              const next = new Set(keys);
              next.delete(entry.key);
              return next;
            }),
          );
      },
      openTag: (entry) => openTags(entry.title),
      openImage: (entry) => {
        const at = images.findIndex((e) => e.key === entry.key);
        if (at >= 0) setLightbox(at);
      },
      copy: (text, what) => {
        navigator.clipboard?.writeText(text).then(
          () => notify(`Copied ${what}.`, "success"),
          () => notify(`Could not copy the ${what}.`, "error"),
        );
      },
    }),
    [images, notify, openTags, selectPage, workspaceId],
  );

  const ctx = useMemo<ItemContext>(() => ({ pages, actions, query, busyKeys }), [pages, actions, query, busyKeys]);

  const toggleFacet = (facet: string) =>
    setFacets((current) => {
      const next = new Set(current);
      if (next.has(facet)) next.delete(facet);
      else next.add(facet);
      return next;
    });

  const filtered = query.trim() !== "" || facets.size > 0;
  const total = collection === "tasks" ? all.filter((e) => !e.task?.checked).length : all.length;
  const totalLabel = collection === "tasks" ? `${total.toLocaleString()} open · ${(all.length - total).toLocaleString()} done` : countLabel(collection, all.length);

  // Progressive rendering: the first batch now, more as the end scrolls in.
  const sentinelRef = useRef<HTMLDivElement>(null);
  const hasMore = shown.length > limit && prefs.view !== "calendar" && prefs.view !== "cloud";
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !hasMore) return;
    const observer = new IntersectionObserver((records) => {
      if (records.some((r) => r.isIntersecting)) setLimit((n) => n + NEXT_BATCH);
    }, { rootMargin: "600px 0px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, limit]);

  let body: ReactNode;
  if (waiting) {
    body = error ? <ErrorState error={error} /> : <LoadingState view={prefs.view} />;
  } else if (all.length === 0) {
    body = <EmptyState collection={collection} />;
  } else if (shown.length === 0) {
    body = (
      <div className="col-empty">
        <Search size={22} aria-hidden="true" />
        <p className="col-empty-title">Nothing matches</p>
        <p className="col-empty-text">{query ? <>No {label.title.toLowerCase()} match “{query}”.</> : "No items match these filters."}</p>
        <button
          type="button"
          className="col-text-btn"
          onClick={() => {
            setQuery("");
            setFacets(new Set());
          }}
        >
          Clear search and filters
        </button>
      </div>
    );
  } else if (prefs.view === "calendar") {
    body = <JournalCalendar entries={shown} onOpen={(entry) => actions.open(entry)} onCreate={(day) => void openDailyNoteFor(day)} />;
  } else if (prefs.view === "board") {
    body = <TaskBoard entries={shown.slice(0, Math.max(limit, 600))} ctx={ctx} />;
  } else {
    let budget = limit;
    body = groups.map((group) => {
      const take = Math.max(0, Math.min(group.entries.length, budget));
      budget -= take;
      if (group.key !== "" && take === 0 && budget <= 0) return null;
      const isCollapsed = collapsed.has(group.key);
      const visible = group.entries.slice(0, take);
      return (
        <section key={group.key || "all"} className="col-group">
          {group.label ? (
            <button
              type="button"
              className={`col-group-head${isCollapsed ? " collapsed" : ""}`}
              aria-expanded={!isCollapsed}
              onClick={() =>
                setCollapsed((current) => {
                  const next = new Set(current);
                  if (next.has(group.key)) next.delete(group.key);
                  else next.add(group.key);
                  return next;
                })
              }
            >
              <ChevronDown size={13} className="col-group-caret" aria-hidden="true" />
              <span className={`col-group-label${group.label === "Overdue" ? " warn" : ""}`}>{group.label}</span>
              <span className="col-group-count">{group.entries.length.toLocaleString()}</span>
            </button>
          ) : null}
          {isCollapsed ? null : <EntryLayout collection={collection} view={prefs.view} entries={visible} ctx={ctx} sort={prefs.sort} onSort={(sort) => setPrefs({ sort })} facetLabel={spec.facetLabel} />}
        </section>
      );
    });
  }

  const showFacets = !waiting && facetList.length > 1 && prefs.view !== "calendar";

  return (
    <div ref={rootRef} className={`collection-view active is-${collection}`}>
      <div className="col-scroll">
        <header className="col-header">
          <div className="col-hero">
            <span className={`col-hero-icon c-${collection}`} aria-hidden="true">
              <Icon size={20} />
            </span>
            <div className="col-hero-text">
              <h1 className="col-title">{label.title}</h1>
              <p className="col-subtitle">
                {waiting ? label.description : totalLabel}
                {loading && !waiting ? <LoaderCircle size={12} className="spin col-subtitle-spin" aria-label="Refreshing" /> : null}
              </p>
            </div>
          </div>

          {all.length || query ? (
          <div className="col-toolbar">
            <label className="col-search">
              <Search size={14} aria-hidden="true" />
              <input
                ref={searchRef}
                type="search"
                value={query}
                placeholder={`Search ${label.title.toLowerCase()}`}
                aria-label={`Search ${label.title.toLowerCase()}`}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape" && query) {
                    event.stopPropagation();
                    setQuery("");
                  }
                }}
              />
              {query ? (
                <button type="button" className="col-search-clear" onClick={() => setQuery("")} title="Clear search" data-tip="off" aria-label="Clear search">
                  <X size={13} />
                </button>
              ) : (
                <kbd className="col-search-key" aria-hidden="true">
                  /
                </kbd>
              )}
            </label>

            <div className="col-controls">
              {spec.views.length > 1 ? (
                <div className="col-segment" role="radiogroup" aria-label="Layout">
                  {spec.views.map((view) => (
                    <button key={view} type="button" role="radio" aria-checked={prefs.view === view} className={prefs.view === view ? "on" : ""} onClick={() => setPrefs({ view })}>
                      {VIEW_LABELS[view]}
                    </button>
                  ))}
                </div>
              ) : null}
              {prefs.view !== "calendar" && spec.sorts.length > 1 ? (
                <Picker label="Sort" value={prefs.sort} options={spec.sorts} onChange={(sort) => setPrefs({ sort })} />
              ) : null}
              {prefs.view !== "calendar" && prefs.view !== "board" && spec.groups.length > 1 ? (
                <Picker label="Group" value={prefs.group} options={spec.groups} onChange={(group) => setPrefs({ group })} />
              ) : null}
            </div>
          </div>
          ) : null}

          {showFacets ? (
            <div className="col-facets" role="group" aria-label={`Filter by ${spec.facetLabel.toLowerCase()}`}>
              <button type="button" className={`col-facet${facets.size === 0 ? " on" : ""}`} aria-pressed={facets.size === 0} onClick={() => setFacets(new Set())}>
                All <span className="col-facet-count">{all.length.toLocaleString()}</span>
              </button>
              {facetList.slice(0, 14).map(({ facet, count }) => (
                <button
                  key={facet}
                  type="button"
                  className={`col-facet${facets.has(facet) ? " on" : ""}${facet === "Overdue" ? " warn" : ""}`}
                  aria-pressed={facets.has(facet)}
                  onClick={() => toggleFacet(facet)}
                >
                  {facet} <span className="col-facet-count">{count.toLocaleString()}</span>
                </button>
              ))}
            </div>
          ) : null}
          {filtered && !waiting && shown.length > 0 ? (
            <p className="col-result-note">
              Showing {shown.length.toLocaleString()} of {all.length.toLocaleString()}
            </p>
          ) : null}
        </header>

        <div className={`col-body view-${prefs.view}`}>
          {body}
          {hasMore && !waiting ? (
            <div ref={sentinelRef} className="col-more">
              <button type="button" className="col-text-btn" onClick={() => setLimit((n) => n + NEXT_BATCH)}>
                Show more ({(shown.length - limit).toLocaleString()} left)
              </button>
            </div>
          ) : null}
          {truncated && needsScan(collection) && !waiting ? (
            <p className="col-footnote">This workspace is large: only the first 20,000 items were collected. Search narrows them down.</p>
          ) : null}
        </div>
      </div>

      {lightbox !== null && images.length > 0 ? (
        <ImageLightbox
          entries={images}
          index={Math.min(lightbox, images.length - 1)}
          pages={pages}
          onIndex={setLightbox}
          onClose={() => setLightbox(null)}
          onOpenPage={(entry) => {
            setLightbox(null);
            actions.open(entry);
          }}
          onCopy={actions.copy}
        />
      ) : null}
    </div>
  );
}

function countLabel(collection: Collection, n: number): string {
  const words: Record<Collection, [string, string]> = {
    pages: ["page", "pages"],
    folders: ["folder", "folders"],
    databases: ["collection", "collections"],
    canvases: ["canvas", "canvases"],
    templates: ["template", "templates"],
    journal: ["daily note", "daily notes"],
    tasks: ["task", "tasks"],
    tags: ["tag", "tags"],
    notes: ["note", "notes"],
    images: ["image", "images"],
    files: ["file", "files"],
    links: ["link", "links"],
    code: ["code block", "code blocks"],
    math: ["equation", "equations"],
    blocks: ["custom block", "custom blocks"],
  };
  const [one, many] = words[collection];
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}

function Picker<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (value: T) => void }) {
  return (
    <label className="col-picker">
      <span className="col-picker-label">{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value as T)} aria-label={label}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDown size={12} aria-hidden="true" />
    </label>
  );
}

function EntryLayout({
  collection,
  view,
  entries,
  ctx,
  sort,
  onSort,
  facetLabel,
}: {
  collection: Collection;
  view: ViewMode;
  entries: Entry[];
  ctx: ItemContext;
  sort: SortKey;
  onSort: (sort: SortKey) => void;
  facetLabel: string;
}) {
  if (view === "table") {
    const kind = PAGE_COLLECTIONS.includes(collection) ? "pages" : collection === "tasks" ? "tasks" : collection === "tags" ? "tags" : "items";
    let columns = tableColumns(kind, ctx.pages, ctx, facetLabel);
    if (kind === "pages" && collection !== "folders" && collection !== "databases" && collection !== "canvases") columns = columns.filter((c) => c.key !== "count");
    if (collection === "canvases") columns = columns.map((c) => (c.key === "count" ? { ...c, label: "Cards" } : c));
    if (kind === "pages" && collection !== "pages") columns = columns.filter((c) => c.key !== "kind");
    return (
      <div className="col-table-wrap">
        <table className="col-table">
          <thead>
            <tr>
              {columns.map((column) => (
                <th key={column.key} className={column.className} aria-sort={column.sort && column.sort === sort ? "ascending" : undefined}>
                  {column.sort ? (
                    <button type="button" className={column.sort === sort ? "on" : ""} onClick={() => onSort(column.sort!)}>
                      {column.label}
                    </button>
                  ) : (
                    column.label
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {entries.map((entry) => (
              <tr
                key={entry.key}
                tabIndex={0}
                onClick={(event) => (entry.type === "tag" ? ctx.actions.openTag(entry) : collection === "links" ? ctx.actions.openUrl(entry, event) : ctx.actions.open(entry, event))}
                onKeyDown={(event) => {
                  if (event.key === "Enter") ctx.actions.open(entry);
                }}
              >
                {columns.map((column) => (
                  <td key={column.key} className={column.className}>
                    {column.render(entry)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  if (collection === "tags" && view === "cloud") return <TagCloud entries={entries} ctx={ctx} />;

  if (collection === "images") {
    if (view === "list") return <div className="col-list">{entries.map((e) => <FileRow key={e.key} entry={e} ctx={{ ...ctx, actions: { ...ctx.actions, open: ctx.actions.openImage } }} />)}</div>;
    return <div className={view === "grid" ? "col-image-grid" : "col-masonry"}>{entries.map((e) => <ImageTile key={e.key} entry={e} ctx={ctx} square={view === "grid"} />)}</div>;
  }

  const cards = view === "cards" || view === "grid";
  const layout = (children: ReactNode) => <div className={cards ? `col-cards${collection === "code" || collection === "math" ? " wide" : ""}` : "col-list"}>{children}</div>;
  switch (collection) {
    case "tasks":
      return layout(entries.map((e) => <TaskRow key={e.key} entry={e} ctx={ctx} />));
    case "tags":
      return layout(entries.map((e) => <TagRow key={e.key} entry={e} ctx={ctx} />));
    case "files":
      return layout(entries.map((e) => (cards ? <FileTile key={e.key} entry={e} ctx={ctx} /> : <FileRow key={e.key} entry={e} ctx={ctx} />)));
    case "links":
      return layout(entries.map((e) => (cards ? <LinkCard key={e.key} entry={e} ctx={ctx} /> : <LinkRow key={e.key} entry={e} ctx={ctx} />)));
    case "code":
      return layout(entries.map((e) => (cards ? <CodeCard key={e.key} entry={e} ctx={ctx} /> : <CodeRow key={e.key} entry={e} ctx={ctx} />)));
    case "math":
      return layout(entries.map((e) => (cards ? <MathCard key={e.key} entry={e} ctx={ctx} /> : <MathRow key={e.key} entry={e} ctx={ctx} />)));
    case "blocks":
      return layout(entries.map((e) => (cards ? <BlockCard key={e.key} entry={e} ctx={ctx} /> : <BlockRow key={e.key} entry={e} ctx={ctx} />)));
    case "notes":
      return layout(entries.map((e) => (cards ? <NoteCard key={e.key} entry={e} ctx={ctx} /> : <NoteRow key={e.key} entry={e} ctx={ctx} />)));
    default:
      return layout(entries.map((e) => (cards ? <PageCard key={e.key} entry={e} ctx={ctx} /> : <PageRow key={e.key} entry={e} ctx={ctx} />)));
  }
}

const BOARD_COLUMNS = ["Overdue", "Today", "This week", "Later", "No date", "Done"];

function TaskBoard({ entries, ctx }: { entries: Entry[]; ctx: ItemContext }) {
  const columns = BOARD_COLUMNS.map((name) => ({ name, entries: entries.filter((e) => e.facet === name) })).filter((c) => c.entries.length > 0 || c.name === "Today");
  return (
    <div className="col-board">
      {columns.map((column) => (
        <section key={column.name} className={`col-board-col${column.name === "Overdue" ? " warn" : ""}${column.name === "Done" ? " done" : ""}`}>
          <header className="col-board-head">
            <span>{column.name}</span>
            <span className="col-group-count">{column.entries.length}</span>
          </header>
          <div className="col-board-cards">
            {column.entries.length ? column.entries.slice(0, 200).map((e) => <TaskCard key={e.key} entry={e} ctx={ctx} />) : <p className="col-board-empty">Nothing due today.</p>}
            {column.entries.length > 200 ? <p className="col-board-empty">and {column.entries.length - 200} more</p> : null}
          </div>
        </section>
      ))}
    </div>
  );
}

function LoadingState({ view }: { view: ViewMode }) {
  const tiles = view === "gallery" || view === "grid" || view === "cards" || view === "cloud";
  return (
    <div className={tiles ? "col-skeleton tiles" : "col-skeleton"} aria-busy="true" aria-label="Collecting">
      {Array.from({ length: tiles ? 8 : 7 }, (_, i) => (
        <span key={i} className="col-skeleton-item" style={{ animationDelay: `${i * 70}ms` }} />
      ))}
    </div>
  );
}

function ErrorState({ error }: { error: string }) {
  return (
    <div className="col-empty">
      <AlertTriangle size={22} aria-hidden="true" />
      <p className="col-empty-title">Couldn’t collect these</p>
      <p className="col-empty-text">{error}</p>
      <button type="button" className="col-text-btn" onClick={() => void refreshCollections()}>
        <RefreshCw size={13} /> Try again
      </button>
    </div>
  );
}

const EMPTY_TEXT: Record<Collection, string> = {
  pages: "Pages you write show up here.",
  folders: "Make a folder in the page tree to keep pages together.",
  databases: "Create a collection to keep pages in a table with properties and views.",
  canvases: "Choose New, then Canvas, to lay out cards, notes and links on a board.",
  templates: "Put pages in a top-level “Templates” folder to start new pages from them.",
  journal: "Open today’s daily note to start your journal.",
  tasks: "Type [] on any page to add a to-do. Every one shows up here.",
  tags: "Write #something on a page to tag it.",
  notes: "Add a sticky note or a text card to a canvas and it shows up here.",
  images: "Paste or drop a picture on a page and it shows up here.",
  files: "Drop files, PDFs, video or audio on a page and they show up here.",
  links: "Links you paste or write on pages show up here.",
  code: "Add a code block with ``` and it shows up here.",
  math: "Add an equation block and it shows up here.",
  blocks: "Blocks from plugins and your custom block types show up here.",
};

function EmptyState({ collection }: { collection: Collection }) {
  const Icon = COLLECTION_ICONS[collection];
  const label = COLLECTION_LABELS[collection];
  return (
    <div className="col-empty">
      <span className={`col-hero-icon c-${collection}`} aria-hidden="true">
        <Icon size={20} />
      </span>
      <p className="col-empty-title">No {label.title.toLowerCase()} yet</p>
      <p className="col-empty-text">{EMPTY_TEXT[collection]}</p>
    </div>
  );
}
