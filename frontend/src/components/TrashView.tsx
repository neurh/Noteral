import { useDeferredValue, useEffect, useId, useMemo, useState, type CSSProperties } from "react";
import { ChevronDown, ChevronRight, RotateCcw, Search, Trash2 } from "lucide-react";
import { api, errorMessage, type PageMeta } from "../lib/api";
import { dialogs } from "../lib/dialogs";
import { relativeTime } from "../lib/format";
import { TRASH_RETENTION_CHOICES, trashRemovalHint } from "../lib/trashRetention";
import { buildTrashTree, filterTrash, insideLabel } from "../lib/trashTree";
import { kindOf, useAppStore } from "../store";
import { PageIcon } from "./PageIcon";
import { KindIcon } from "./KindIcon";

export function TrashView() {
  const trash = useAppStore((state) => state.trash);
  const workspaceId = useAppStore((state) => state.workspace?.id ?? "");
  const restorePage = useAppStore((state) => state.restorePage);
  const deletePagePermanently = useAppStore((state) => state.deletePagePermanently);
  const emptyTrash = useAppStore((state) => state.emptyTrash);
  const [pending, setPending] = useState<string | null>(null);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [query, setQuery] = useState("");
  const [shownAll, setShownAll] = useState<Set<string>>(() => new Set());
  // Bumped after restoring or deleting a page inside a folder, which leaves
  // the list of top pages as it was.
  const [version, setVersion] = useState(0);
  const contents = useTrashContents(workspaceId, trash, version);
  const retention = useTrashRetention();

  const tree = useMemo(() => buildTrashTree(trash, contents), [trash, contents]);
  const byId = useMemo(() => {
    const map = new Map<string, PageMeta>();
    for (const page of trash) map.set(page.id, page);
    for (const page of contents) map.set(page.id, page);
    return map;
  }, [trash, contents]);
  const deferredQuery = useDeferredValue(query);
  const filter = useMemo(() => filterTrash(trash, tree, deferredQuery), [trash, tree, deferredQuery]);
  const totalPages = trash.length + contents.length;

  async function restore(page: PageMeta) {
    setPending(page.id);
    try {
      const parent = page.parentId ? byId.get(page.parentId) : undefined;
      if (!parent) {
        await restorePage(page.id);
        return;
      }
      // A page out of a trashed folder: its folder stays in the trash, so it
      // comes back at the top level of the tree.
      const ok = await restorePage(page.id, { quiet: true, activate: false });
      if (ok) {
        useAppStore.getState().notify(`“${page.title || "Untitled"}” restored to the top level — “${parent.title || "Untitled"}” is still in the trash.`, "success", {
          label: "Open",
          run: () => void useAppStore.getState().selectPage(page.id),
        });
      }
    } finally {
      setPending(null);
      setVersion((value) => value + 1);
    }
  }

  async function deleteForever(page: PageMeta) {
    const title = page.title || "Untitled";
    const inside = tree.inside.get(page.id) ?? 0;
    const confirmed = await dialogs.confirm({
      title: `Delete “${title}” forever?`,
      message: inside ? `${insideLabel(inside).replace(" inside", "")} inside it ${inside === 1 ? "is" : "are"} deleted too. This can't be undone.` : "This can't be undone.",
      confirmLabel: "Delete forever",
      danger: true,
    });
    if (!confirmed) return;
    setPending(page.id);
    try {
      await deletePagePermanently(page.id);
    } finally {
      setPending(null);
      setVersion((value) => value + 1);
    }
  }

  async function empty() {
    const count = trash.length + contents.length;
    const confirmed = await dialogs.confirm({
      title: "Empty the trash?",
      message: `${count === 1 ? "The 1 page" : `All ${count} pages`} in the trash ${count === 1 ? "is" : "are"} deleted for good. This can't be undone.`,
      confirmLabel: "Empty trash",
      danger: true,
    });
    if (!confirmed) return;
    setPending("empty");
    try {
      await emptyTrash();
    } finally {
      setPending(null);
    }
  }

  function toggle(id: string) {
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  if (trash.length === 0) {
    return (
      <div className="trash-view">
        <div className="sidebar-section-heading"><span>Trash</span></div>
        <div className="empty-hint trash-empty">
          <Trash2 size={20} />
          <p>Trash is empty.</p>
          <span>Pages you move to trash will appear here.</span>
        </div>
        <div className="trash-note">
          <RetentionPicker retention={retention} />
        </div>
      </div>
    );
  }

  const CHILD_LIMIT = 100;
  function renderRow(page: PageMeta, depth: number, rootDeletedAt: string) {
    if (filter && !filter.shown.has(page.id)) return null;
    const kids = tree.children.get(page.id) ?? [];
    const inside = tree.inside.get(page.id) ?? 0;
    const isOpen = filter ? filter.open.has(page.id) || open.has(page.id) : open.has(page.id);
    const title = page.title || "Untitled";
    const nested = depth > 0;
    // Trashed on its own before its folder was: it keeps its own date.
    const earlier = nested && page.deletedAt && page.deletedAt !== rootDeletedAt;
    const shownKids = shownAll.has(page.id) || filter ? kids : kids.slice(0, CHILD_LIMIT);
    const kind = kindOf(page);
    return (
      <div key={page.id} className="trash-branch" role="none">
        <div
          className={`page-list-row trash-row${nested ? " nested" : ""}${isOpen ? " open" : ""}`}
          role="treeitem"
          aria-level={depth + 1}
          aria-expanded={kids.length ? isOpen : undefined}
          style={{ paddingLeft: 2 + depth * 14 }}
        >
          <button
            type="button"
            className={`tree-caret${kids.length ? "" : " empty"}`}
            tabIndex={kids.length ? 0 : -1}
            aria-label={isOpen ? `Collapse ${title}` : `Show the ${insideLabel(inside)} ${title}`}
            title={kids.length ? (isOpen ? "Hide pages inside" : `Show ${insideLabel(inside)}`) : undefined}
            disabled={!kids.length}
            onClick={() => toggle(page.id)}
          >
            {kids.length ? isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} /> : null}
          </button>
          <div className="page-list-main trash-main" onDoubleClick={() => kids.length && toggle(page.id)}>
            <span className={`tree-icon trash-icon kind-${kind}`} aria-hidden="true"><PageIcon value={page.icon} size={14} fallback={<KindIcon page={page} size={14} />} /></span>
            <span className="page-list-copy">
              <span className="page-list-title">{title}</span>
              <span className="page-list-time">
                {nested ? (
                  earlier ? <>Deleted earlier, {relativeTime(page.deletedAt)}</> : inside ? <>{insideLabel(inside)}</> : <>In {byId.get(page.parentId)?.title || "Untitled"}</>
                ) : (
                  <>
                    Deleted {relativeTime(page.deletedAt)}
                    {inside ? <> · <span className="trash-count">{insideLabel(inside)}</span></> : null}
                    <RemovalHint deletedAt={page.deletedAt} days={retention.days} />
                  </>
                )}
              </span>
            </span>
          </div>
          <button
            type="button"
            className="icon-button tiny trash-action"
            aria-label={`Restore ${title}`}
            title={nested ? (inside ? "Restore with its pages, at the top level" : "Restore to the top level") : inside ? `Restore with the ${insideLabel(inside)}` : "Restore"}
            disabled={pending !== null}
            onClick={() => void restore(page)}
          >
            <RotateCcw size={13} />
          </button>
          <button
            type="button"
            className="icon-button tiny trash-action trash-delete"
            aria-label={`Delete ${title} permanently`}
            title="Delete forever"
            disabled={pending !== null}
            onClick={() => void deleteForever(page)}
          >
            <Trash2 size={13} />
          </button>
        </div>
        {isOpen && kids.length ? (
          <div className="trash-children" role="group" style={{ "--trash-guide": `${14 + depth * 14}px` } as CSSProperties}>
            {shownKids.map((child) => renderRow(child, depth + 1, rootDeletedAt))}
            {shownKids.length < kids.length ? (
              <button type="button" className="text-button trash-more" style={{ marginLeft: 22 + (depth + 1) * 14 }} onClick={() => setShownAll((current) => new Set(current).add(page.id))}>
                Show {kids.length - shownKids.length} more
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="trash-view">
      <div className="sidebar-section-heading">
        <span>Trash</span>
        <button
          type="button"
          className="text-button danger"
          onClick={() => void empty()}
          disabled={pending !== null}
        >
          Empty trash
        </button>
      </div>
      <div className="trash-summary">
        <span>
          {trash.length === 1 ? "1 item" : `${trash.length} items`}
          {totalPages > trash.length ? <> · {totalPages} pages in all</> : null}
        </span>
        {open.size ? (
          <button type="button" className="text-button" onClick={() => setOpen(new Set())}>Collapse all</button>
        ) : contents.length ? (
          <button type="button" className="text-button" onClick={() => setOpen(new Set(trash.filter((page) => tree.children.has(page.id)).map((page) => page.id)))}>Expand all</button>
        ) : null}
      </div>
      {totalPages > 5 ? (
        <label className="trash-search">
          <Search size={13} aria-hidden="true" />
          <input
            type="search"
            value={query}
            placeholder="Find in trash"
            aria-label="Find in trash"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && query) {
                event.preventDefault();
                event.stopPropagation();
                setQuery("");
              }
            }}
          />
          {filter ? <span className="trash-search-count">{filter.matches}</span> : null}
        </label>
      ) : null}
      <div className="page-list trash-list" role="tree" aria-label="Trash">
        {trash.map((page) => renderRow(page, 0, page.deletedAt ?? ""))}
        {filter && !filter.matches ? <div className="trash-no-match">Nothing in the trash matches “{deferredQuery.trim()}”.</div> : null}
      </div>
      <div className="trash-note">
        <RetentionPicker retention={retention} />
        <p>Restore a folder to bring back everything in it, or open it to restore one page.</p>
      </div>
    </div>
  );
}

/** The trashed pages inside trashed pages, fetched again whenever the trash changes. */
function useTrashContents(workspaceId: string, trash: PageMeta[], version: number): PageMeta[] {
  const [contents, setContents] = useState<PageMeta[]>([]);
  // The top pages (and when they were deleted) say when to ask again.
  const key = useMemo(() => trash.map((page) => `${page.id}:${page.deletedAt ?? ""}`).join(","), [trash]);
  useEffect(() => {
    if (!workspaceId || !key) {
      setContents([]);
      return;
    }
    let live = true;
    api
      .listTrashContents(workspaceId)
      .then((pages) => {
        if (live) setContents(pages ?? []);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [workspaceId, key, version]);
  return contents;
}

interface TrashRetention {
  /** Days before trashed pages are deleted for good; 0 is never. */
  days: number;
  loaded: boolean;
  saving: boolean;
  set: (days: number) => void;
}

function useTrashRetention(): TrashRetention {
  const [days, setDays] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let live = true;
    api
      .getTrashRetention()
      .then((value) => {
        if (live) setDays(value);
      })
      .catch(() => undefined)
      .finally(() => {
        if (live) setLoaded(true);
      });
    return () => {
      live = false;
    };
  }, []);
  const set = (next: number) => {
    const previous = days;
    setDays(next);
    setSaving(true);
    api
      .setTrashRetention(next)
      .then((saved) => {
        setDays(saved);
        const { notify } = useAppStore.getState();
        if (saved > 0) notify(`Pages in the trash are now deleted after ${saved} days.`, "success");
        else notify("The trash is no longer emptied automatically.", "success");
      })
      .catch((error: unknown) => {
        setDays(previous);
        useAppStore.getState().notify(errorMessage(error), "error");
      })
      .finally(() => setSaving(false));
  };
  return { days, loaded, saving, set };
}

function RetentionPicker({ retention }: { retention: TrashRetention }) {
  const id = useId();
  return (
    <div className="trash-retention">
      <label htmlFor={id}>Empty automatically</label>
      <select
        id={id}
        className="db-select trash-retention-select"
        value={retention.days}
        disabled={!retention.loaded || retention.saving}
        onChange={(event) => retention.set(Number(event.target.value))}
        title="Pages are removed after the day's backup, which keeps a copy"
      >
        {TRASH_RETENTION_CHOICES.map((choice) => (
          <option key={choice.days} value={choice.days}>{choice.label}</option>
        ))}
      </select>
    </div>
  );
}

/** " · removed in 27 days", kept on one line so a narrow sidebar wraps it as a whole. */
function RemovalHint({ deletedAt, days }: { deletedAt?: string; days: number }) {
  const hint = trashRemovalHint(deletedAt, days);
  if (!hint) return null;
  return <> · <span className="trash-removal">{hint}</span></>;
}
