import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Hash, LoaderCircle, PencilLine, Search } from "lucide-react";
import { api, errorMessage } from "../lib/api";
import { openPageAtBlock } from "../lib/mentions";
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
  const shown = useMemo(() => filterTagRows(rows, query), [rows, query]);
  const current = rows.find((row) => tagKey(row.name) === tagKey(selected));
  const pages = useMemo(() => (current ? pagesUnderTag(tags, current.name) : []), [tags, current]);
  const subTags = current ? childTags(tags, current.name) : [];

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
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    if (!shown.length) return;
    const index = shown.findIndex((tag) => tagKey(tag.name) === tagKey(selected));
    const next = event.key === "ArrowDown" ? Math.min(shown.length - 1, index + 1) : Math.max(0, index - 1);
    setSelected(shown[next].name);
  }

  // Leave the rename form when another tag is picked.
  useEffect(() => setRenaming(false), [selected]);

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

  return (
    <Modal open={open} title="Tags" subtitle={loading && !tags.length ? "Collecting tags…" : tagsSummary(tags)} onClose={() => setOverlay(null)} width="large">
      <div className="library-search tags-search">
        <Search size={17} aria-hidden="true" />
        <input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={onFilterKey} placeholder="Filter tags…" aria-label="Filter tags" />
        {loading ? <LoaderCircle size={16} className="spin" aria-label="Loading" /> : null}
      </div>
      {error ? <div className="inline-error">{error}</div> : null}
      {!loading && !tags.length && !error ? (
        <div className="empty-hint tags-empty">
          <Hash size={20} />
          <p>No tags yet. Type # and a word anywhere in a page — #idea, #reading, #project/alpha — and it shows up here.</p>
        </div>
      ) : null}
      {tags.length ? (
        <div className="tags-body">
          <div className="tags-list" role="listbox" aria-label="Tags" ref={listRef}>
            {shown.length === 0 ? <p className="tags-none">No tags match that filter.</p> : null}
            {shown.map((tag) => {
              const active = tagKey(tag.name) === tagKey(selected);
              const depth = tag.depth;
              const parent = depth ? tag.name.slice(0, tag.name.length - tag.label.length) : "";
              return (
                <button
                  type="button"
                  role="option"
                  aria-selected={active}
                  key={tagKey(tag.name)}
                  aria-label={`#${tag.name}, ${pageWord(tag.pageCount)}`}
                  className={`tags-item ${active ? "is-active" : ""} ${tag.implied ? "is-implied" : ""}`}
                  style={depth ? { paddingInlineStart: 8 + Math.min(depth, 4) * 12 } : undefined}
                  onClick={() => setSelected(tag.name)}
                >
                  <span className="tags-item-name">
                    <span className="tags-hash" aria-hidden="true">
                      #
                    </span>
                    {parent ? <span className="tags-item-parent">{parent}</span> : null}
                    {tag.label}
                  </span>
                  <span className="tags-item-count" aria-hidden="true">
                    {tag.pageCount}
                  </span>
                </button>
              );
            })}
          </div>
          <section className="tags-pages" aria-label={current ? `Pages tagged #${current.name}` : "Pages"}>
            {current && renaming && plan ? (
              <form className="tags-rename" onSubmit={submitRename} aria-label={`Rename #${current.name}`}>
                <div className="tags-rename-row">
                  <label className="tags-rename-field">
                    <span className="tags-hash" aria-hidden="true">
                      #
                    </span>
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
            ) : current ? (
              <header className="tags-pages-head">
                <span className="tags-pages-title">#{current.name}</span>
                <span className="tags-pages-meta">
                  {pageWord(pages.length)}
                  {subTags.length ? ` · includes ${subTags.map((tag) => `#${tag.name}`).join(", ")}` : ""}
                </span>
                <button type="button" className="text-button tags-rename-button" onClick={startRename}>
                  <PencilLine size={13} aria-hidden="true" />
                  Rename or merge
                </button>
              </header>
            ) : null}
            {pages.map((entry) => {
              const parent = entry.page.parentId ? parents.get(entry.page.parentId) : "";
              const first = entry.snippets[0]?.blockId ?? "";
              return (
                <div className="tags-page" key={entry.page.id}>
                  <button type="button" className="tasks-page" onClick={() => openAt(entry.page.id, first)}>
                    <span className="tasks-page-icon" aria-hidden="true">
                      <PageIcon value={entry.page.icon ?? ""} size={14} fallback={<KindIcon page={entry.page} size={14} />} />
                    </span>
                    <span className="tasks-page-title">{entry.page.title || "Untitled"}</span>
                    {parent ? <span className="tasks-page-parent">{parent}</span> : null}
                    {entry.count > 1 ? <span className="tasks-page-count">{entry.count}×</span> : null}
                  </button>
                  {entry.snippets.length ? (
                    <div className="mention-snippets">
                      {entry.snippets.map((snippet, index) => (
                        <div className="mention-snippet" key={`${snippet.blockId}:${index}`}>
                          <button type="button" className="mention-snippet-text" onClick={() => openAt(entry.page.id, snippet.blockId)} title="Open at this line">
                            {snippet.before}
                            <mark>{snippet.match}</mark>
                            {snippet.after}
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : entry.property ? (
                    <p className="tags-from-property">From the page's Tags property</p>
                  ) : null}
                </div>
              );
            })}
          </section>
        </div>
      ) : null}
    </Modal>
  );
}
