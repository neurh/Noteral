import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { ArrowDownWideNarrow, Check, ChevronRight, Copy, Hash, LayoutGrid, LoaderCircle, PencilLine, Search } from "lucide-react";
import { api, errorMessage } from "../lib/api";
import { openPageAtBlock } from "../lib/mentions";
import { relativeTime } from "../lib/format";
import { relatedTags, sortTagPages, sortTagRows, tagAncestors, tagStats, tagTone, type TagPageSort, type TagSort } from "../lib/tagInsights";
import { childTags, filterTagRows, normalizeTags, pagesUnderTag, planTagRename, tagKey, tagRenameMessage, tagsSummary, tagTree, type TagEntry } from "../lib/tags";
import { useAppStore } from "../store";
import { refreshTagSuggestions } from "./TagMenu";
import { KindIcon } from "./KindIcon";
import { Modal } from "./Modal";
import { PageIcon } from "./PageIcon";
import "../styles/mentions.css";
import "../styles/tags.css";

/**
 * Every #tag in the workspace (and imported Tags properties), with the pages
 * that carry the selected one and where it is written. A tag covers its
 * sub-tags: #project shows pages tagged #project/alpha too.
 */
export function TagsDialog() {
  const open = useAppStore((state) => state.overlay === "tags");
  const focus = useAppStore((state) => state.tagFocus);
  const setOverlay = useAppStore((state) => state.setOverlay);
  const workspace = useAppStore((state) => state.workspace);
  const selectPage = useAppStore((state) => state.selectPage);
  const allPages = useAppStore((state) => state.pages);
  const [tags, setTags] = useState<TagEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");
  const workspaceId = workspace?.id ?? "";
  const listRef = useRef<HTMLDivElement>(null);
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [tagSort, setTagSort] = useState<TagSort>("used");
  const [pageSort, setPageSort] = useState<TagPageSort>("recent");
  const [copied, setCopied] = useState(false);

  const load = useCallback(async (select?: string) => {
    if (!workspaceId) return;
    setLoading(true);
    try {
      // List what is on screen, not the last autosave.
      await useAppStore.getState().saveAll();
      const next = normalizeTags(await api.listTags(workspaceId));
      setTags(next);
      setError("");
      const wanted = tagKey(select ?? useAppStore.getState().tagFocus);
      const rows = tagTree(next);
      setSelected(rows.find((row) => tagKey(row.name) === wanted)?.name ?? rows[0]?.name ?? "");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setRenaming(false);
    void load();
  }, [open, focus, load]);

  const parents = useMemo(() => new Map(allPages.map((page) => [page.id, page.title || "Untitled"])), [allPages]);
  const rows = useMemo(() => tagTree(tags), [tags]);
  // When each tag (with its sub-tags) last appeared on a changed page.
  const lastUsed = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of rows) map.set(tagKey(row.name), tagStats(pagesUnderTag(tags, row.name)).lastUsed);
    return map;
  }, [rows, tags]);
  const shown = useMemo(
    () => sortTagRows(filterTagRows(rows, query), tagSort, (name) => lastUsed.get(tagKey(name)) ?? ""),
    [rows, query, tagSort, lastUsed],
  );
  const most = useMemo(() => Math.max(1, ...rows.map((row) => row.pageCount)), [rows]);
  const current = rows.find((row) => tagKey(row.name) === tagKey(selected));
  const pages = useMemo(() => (current ? pagesUnderTag(tags, current.name) : []), [tags, current]);
  const sortedPages = useMemo(() => sortTagPages(pages, pageSort), [pages, pageSort]);
  const stats = useMemo(() => tagStats(pages), [pages]);
  const related = useMemo(() => (current ? relatedTags(tags, current.name) : []), [tags, current]);
  const subTags = current ? childTags(tags, current.name) : [];
  const directSubTags = useMemo(() => {
    if (!current) return [];
    const depth = current.name.split("/").length;
    return rows.filter((row) => row.depth === depth && tagKey(row.name).startsWith(`${tagKey(current.name)}/`));
  }, [rows, current]);

  // Keep the selection on a visible tag while filtering.
  useEffect(() => {
    if (!shown.length) return;
    if (!shown.some((tag) => tagKey(tag.name) === tagKey(selected))) setSelected(shown[0].name);
  }, [shown, selected]);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  function openAt(pageId: string, blockId: string) {
    setOverlay(null);
    void openPageAtBlock(selectPage, pageId, blockId);
  }

  function onFilterKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter" && sortedPages[0]) {
      event.preventDefault();
      openAt(sortedPages[0].page.id, sortedPages[0].snippets[0]?.blockId ?? "");
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    if (!shown.length) return;
    const index = shown.findIndex((tag) => tagKey(tag.name) === tagKey(selected));
    const next = event.key === "ArrowDown" ? Math.min(shown.length - 1, index + 1) : Math.max(0, index - 1);
    setSelected(shown[next].name);
  }

  // Leave the rename form when another tag is picked.
  useEffect(() => {
    setRenaming(false);
    setCopied(false);
  }, [selected]);

  function copyTag() {
    if (!current) return;
    void navigator.clipboard?.writeText(`#${current.name}`).then(
      () => setCopied(true),
      () => useAppStore.getState().notify("Couldn't copy to the clipboard.", "error"),
    );
  }

  function showInLibrary() {
    setOverlay(null);
    useAppStore.getState().openCollectionTab("tags");
  }

  const plan = current && renaming ? planTagRename(tags, current.name, draft) : null;

  function startRename() {
    if (!current) return;
    setDraft(current.name);
    setRenaming(true);
  }

  async function submitRename(event: FormEvent) {
    event.preventDefault();
    if (!current || !plan || busy) return;
    if (plan.error || plan.unchanged) {
      if (plan.unchanged) setRenaming(false);
      return;
    }
    const from = current.name;
    const state = useAppStore.getState();
    setBusy(true);
    try {
      // Rename what is on screen, not the last autosave. Reloading a page that
      // could not be saved would throw its edits away, so stop instead.
      if (!(await state.saveAll())) {
        state.notify(`Some pages couldn't be saved, so #${from} wasn't renamed. Fix that first.`, "error");
        return;
      }
      const result = await api.renameTag(workspaceId, from, plan.name);
      for (const id of result.pages ?? []) {
        if (useAppStore.getState().documents[id]) await useAppStore.getState().reloadPage(id);
      }
      void refreshTagSuggestions(workspaceId, 0);
      setRenaming(false);
      await load(result.name);
      state.notify(`${tagRenameMessage(from, result)} Each page's history has the old text.`, result.skipped?.length ? "info" : "success");
    } catch (err) {
      state.notify(`Could not rename #${from}: ${errorMessage(err)}`, "error");
    } finally {
      setBusy(false);
    }
  }

  function onRenameKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Escape") return;
    // Escape closes the form, not the dialog.
    event.preventDefault();
    event.stopPropagation();
    setRenaming(false);
  }

  const pageWord = (count: number) => (count === 1 ? "1 page" : `${count} pages`);
  const tone = current ? tagTone(current.name) : "blue";

  const tagChip = (name: string, extra?: string) => (
    <button type="button" key={tagKey(name)} className={`tags-chip tone-${tagTone(name)}`} onClick={() => setSelected(name)} title={`Show #${name}`}>
      <span className="tags-hash" aria-hidden="true">#</span>
      {name}
      {extra ? <span className="tags-chip-count">{extra}</span> : null}
    </button>
  );

  return (
    <Modal
      open={open}
      title="Tags"
      subtitle={loading && !tags.length ? "Collecting tags…" : tagsSummary(tags)}
      onClose={() => setOverlay(null)}
      width="large"
      className="tags-modal"
      bodyClassName="tags-modal-body"
    >
      {error ? <div className="inline-error">{error}</div> : null}
      {!loading && !tags.length && !error ? (
        <div className="tags-empty">
          <span className="tags-empty-mark" aria-hidden="true"><Hash size={22} /></span>
          <p className="tags-empty-title">No tags yet</p>
          <p>Type # and a word anywhere in a page — #idea, #reading, #project/alpha — and it shows up here.</p>
        </div>
      ) : null}
      {tags.length ? (
        <div className="tags-body">
          <aside className="tags-side">
            <div className="library-search tags-search">
              <Search size={15} aria-hidden="true" />
              <input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={onFilterKey} placeholder="Filter tags…" aria-label="Filter tags" />
              {loading ? <LoaderCircle size={14} className="spin" aria-label="Loading" /> : null}
            </div>
            <div className="tags-side-bar">
              <span className="tags-side-label">{(() => {
                const total = rows.filter((row) => !row.implied).length;
                const now = shown.filter((row) => !row.implied).length;
                return now === total ? `${total} ${total === 1 ? "tag" : "tags"}` : `${now} of ${total}`;
              })()}</span>
              <div className="segmented tags-sort" role="group" aria-label="Sort tags">
                {(["used", "name", "recent"] as const).map((key) => (
                  <button type="button" key={key} className={tagSort === key ? "active" : ""} aria-pressed={tagSort === key} onClick={() => setTagSort(key)}>
                    {key === "used" ? "Most used" : key === "name" ? "A–Z" : "Recent"}
                  </button>
                ))}
              </div>
            </div>
            <div className="tags-list" role="listbox" aria-label="Tags" ref={listRef}>
              {shown.length === 0 ? <p className="tags-none">No tags match that filter.</p> : null}
              {shown.map((tag) => {
                const active = tagKey(tag.name) === tagKey(selected);
                const depth = tagSort === "used" ? tag.depth : 0;
                const parent = tag.depth ? tag.name.slice(0, tag.name.length - tag.label.length) : "";
                return (
                  <button
                    type="button"
                    role="option"
                    aria-selected={active}
                    key={tagKey(tag.name)}
                    aria-label={`#${tag.name}, ${pageWord(tag.pageCount)}`}
                    className={`tags-item tone-${tagTone(tag.name)} ${active ? "is-active" : ""} ${tag.implied ? "is-implied" : ""} ${depth ? "is-nested" : ""}`}
                    style={depth ? { paddingInlineStart: 10 + Math.min(depth, 4) * 14 } : undefined}
                    onClick={() => setSelected(tag.name)}
                  >
                    <span className="tags-dot" aria-hidden="true" />
                    <span className="tags-item-name">
                      {parent && !depth ? <span className="tags-item-parent">{parent}</span> : null}
                      {tag.label}
                    </span>
                    <span className="tags-item-meter" aria-hidden="true">
                      <span style={{ width: `${Math.max(8, Math.round((tag.pageCount / most) * 100))}%` }} />
                    </span>
                    <span className="tags-item-count" aria-hidden="true">
                      {tag.pageCount}
                    </span>
                  </button>
                );
              })}
            </div>
          </aside>
          <section className={`tags-detail tone-${tone}`} aria-label={current ? `Pages tagged #${current.name}` : "Pages"}>
            {current ? (
              <header className="tags-hero">
                {tagAncestors(current.name).length ? (
                  <nav className="tags-crumbs" aria-label="Parent tags">
                    {tagAncestors(current.name).map((name) => (
                      <span key={name} className="tags-crumb">
                        <button type="button" onClick={() => setSelected(name)}>#{name.slice(name.lastIndexOf("/") + 1)}</button>
                        <ChevronRight size={12} aria-hidden="true" />
                      </span>
                    ))}
                  </nav>
                ) : null}
                {renaming && plan ? (
                  <form className="tags-rename" onSubmit={submitRename} aria-label={`Rename #${current.name}`}>
                    <div className="tags-rename-row">
                      <label className="tags-rename-field">
                        <span className="tags-hash" aria-hidden="true">#</span>
                        <input
                          autoFocus
                          value={draft}
                          onChange={(event) => setDraft(event.target.value)}
                          onKeyDown={onRenameKey}
                          onFocus={(event) => event.target.select()}
                          aria-label="New tag name"
                          aria-invalid={Boolean(plan.error) || undefined}
                          aria-describedby="tags-rename-hint"
                          spellCheck={false}
                          disabled={busy}
                        />
                      </label>
                      <button type="submit" className="primary-button" disabled={busy || Boolean(plan.error)}>
                        {busy ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : null}
                        {plan.merges ? "Merge" : "Rename"}
                      </button>
                      <button type="button" className="secondary-button" onClick={() => setRenaming(false)} disabled={busy}>
                        Cancel
                      </button>
                    </div>
                    <p id="tags-rename-hint" className={`tags-rename-hint ${plan.error ? "is-error" : ""}`}>
                      {plan.error
                        ? plan.error
                        : plan.unchanged
                          ? "That is the current name."
                          : `${plan.merges ? `#${plan.name} already exists, so #${current.name}${subTags.length ? " and its sub-tags join" : " joins"} it` : `Renames #${current.name}${subTags.length ? " and its sub-tags" : ""}`} on ${pageWord(plan.pages)}. Each page keeps a version you can restore.`}
                    </p>
                  </form>
                ) : (
                  <div className="tags-hero-row">
                    <h3 className="tags-hero-title">
                      <span className="tags-hero-hash" aria-hidden="true">#</span>
                      {current.label}
                    </h3>
                    <div className="tags-hero-actions">
                      <button type="button" className="tags-action" onClick={startRename} title="Rename this tag everywhere, or merge it into another">
                        <PencilLine size={14} aria-hidden="true" />
                        <span>Rename or merge</span>
                      </button>
                      <button type="button" className="tags-action icon-only" onClick={copyTag} aria-label={copied ? "Copied" : `Copy #${current.name}`} title={copied ? "Copied" : "Copy tag"}>
                        {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                      </button>
                      <button type="button" className="tags-action icon-only" onClick={showInLibrary} aria-label="Open Tags in the Library" title="Open in the Library">
                        <LayoutGrid size={14} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                )}
                <dl className="tags-stats">
                  <div><dt>Pages</dt><dd>{stats.pages}</dd></div>
                  <div><dt>Mentions</dt><dd>{stats.mentions}</dd></div>
                  <div><dt>Sub-tags</dt><dd>{subTags.length}</dd></div>
                  <div><dt>Last used</dt><dd className="is-text">{stats.lastUsed ? relativeTime(stats.lastUsed) : "—"}</dd></div>
                </dl>
                {directSubTags.length ? (
                  <div className="tags-chips">
                    <span className="tags-chips-label">Sub-tags</span>
                    {directSubTags.map((row) => tagChip(row.name, String(row.pageCount)))}
                  </div>
                ) : null}
                {related.length ? (
                  <div className="tags-chips">
                    <span className="tags-chips-label">Often with</span>
                    {related.map((tag) => tagChip(tag.name, String(tag.shared)))}
                  </div>
                ) : null}
              </header>
            ) : null}
            {current ? (
              <div className="tags-pages-bar">
                <span className="tags-pages-label">{pageWord(pages.length)}</span>
                <label className="tags-page-sort">
                  <ArrowDownWideNarrow size={13} aria-hidden="true" />
                  <select value={pageSort} onChange={(event) => setPageSort(event.target.value as TagPageSort)} aria-label="Sort pages">
                    <option value="recent">Recently edited</option>
                    <option value="mentions">Most mentions</option>
                    <option value="title">Title</option>
                  </select>
                </label>
              </div>
            ) : null}
            <div className="tags-pages">
              {sortedPages.map((entry) => {
                const parent = entry.page.parentId ? parents.get(entry.page.parentId) : "";
                const first = entry.snippets[0]?.blockId ?? "";
                return (
                  <article className="tags-page" key={entry.page.id}>
                    <button type="button" className="tags-page-head" onClick={() => openAt(entry.page.id, first)}>
                      <span className="tags-page-icon" aria-hidden="true">
                        <PageIcon value={entry.page.icon ?? ""} size={15} fallback={<KindIcon page={entry.page} size={15} />} />
                      </span>
                      <span className="tags-page-title">{entry.page.title || "Untitled"}</span>
                      {parent ? <span className="tags-page-parent">in {parent}</span> : null}
                      <span className="tags-page-meta">
                        {entry.count > 1 ? <span className="tags-page-count">{entry.count}×</span> : null}
                        <span className="tags-page-time">{relativeTime(entry.page.updatedAt)}</span>
                      </span>
                    </button>
                    {entry.snippets.length ? (
                      <div className="tags-snippets">
                        {entry.snippets.map((snippet, index) => (
                          <button type="button" key={`${snippet.blockId}:${index}`} className="tags-snippet" onClick={() => openAt(entry.page.id, snippet.blockId)} title="Open at this line">
                            {snippet.before}
                            <mark>{snippet.match}</mark>
                            {snippet.after}
                          </button>
                        ))}
                      </div>
                    ) : entry.property ? (
                      <p className="tags-from-property">From the page's Tags property</p>
                    ) : null}
                  </article>
                );
              })}
            </div>
          </section>
        </div>
      ) : null}
    </Modal>
  );
}
