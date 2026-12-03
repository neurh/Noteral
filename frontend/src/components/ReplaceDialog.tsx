import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { CaseSensitive, LoaderCircle, Lock, Replace, ReplaceAll, Search } from "lucide-react";
import { api, errorMessage, type ReplacePreview } from "../lib/api";
import { openPageAtBlock } from "../lib/mentions";
import { chosenPages, matchSummary, REPLACE_TEXT_CAP, replaceButtonLabel, replaceMessage } from "../lib/replace";
import { useAppStore } from "../store";
import { KindIcon } from "./KindIcon";
import { Modal } from "./Modal";
import { PageIcon } from "./PageIcon";
import "../styles/mentions.css";
import "../styles/replace.css";

/** The text selected on screen, when it is a short phrase worth searching for. */
function selectedPhrase(): string {
  const text = window.getSelection()?.toString().trim() ?? "";
  return text && !text.includes("\n") && text.length <= 80 ? text : "";
}

/**
 * Find a phrase in every page and database row, see where it is, untick the
 * pages to leave alone and replace it on the rest. Each changed page keeps the
 * old text in its history.
 */
export function ReplaceDialog() {
  const open = useAppStore((state) => state.overlay === "replace");
  const setOverlay = useAppStore((state) => state.setOverlay);
  const workspace = useAppStore((state) => state.workspace);
  const selectPage = useAppStore((state) => state.selectPage);
  const allPages = useAppStore((state) => state.pages);
  const workspaceId = workspace?.id ?? "";
  const [find, setFind] = useState("");
  const [replacement, setReplacement] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [previews, setPreviews] = useState<ReplacePreview[]>([]);
  const [skipped, setSkipped] = useState<Set<string>>(() => new Set());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const request = useRef(0);
  const parents = useMemo(() => new Map(allPages.map((page) => [page.id, page.title || "Untitled"])), [allPages]);
  const pagesById = useMemo(() => new Map(allPages.map((page) => [page.id, page])), [allPages]);

  useEffect(() => {
    if (!open) return;
    const phrase = selectedPhrase();
    if (phrase) setFind(phrase);
    setSkipped(new Set());
    setError("");
    setReady(false);
    // Search what is on screen, not the last autosave.
    void useAppStore.getState().saveAll().finally(() => setReady(true));
  }, [open]);

  useEffect(() => {
    if (!open || !ready || !workspaceId) return;
    const id = ++request.current;
    if (!find) {
      setPreviews([]);
      setLoading(false);
      setError("");
      return;
    }
    setLoading(true);
    const timer = window.setTimeout(() => {
      api.previewReplace(workspaceId, find, matchCase).then(
        (next) => {
          if (id !== request.current) return;
          setPreviews(next ?? []);
          setError("");
          setLoading(false);
        },
        (err) => {
          if (id !== request.current) return;
          setPreviews([]);
          setError(errorMessage(err));
          setLoading(false);
        },
      );
    }, 220);
    return () => window.clearTimeout(timer);
  }, [open, ready, workspaceId, find, matchCase]);

  // A new search ticks every page again.
  useEffect(() => setSkipped(new Set()), [find, matchCase]);

  const chosen = chosenPages(previews, skipped);
  const lockedCount = previews.filter((preview) => preview.locked).length;
  const tooLong = find.length > REPLACE_TEXT_CAP || replacement.length > REPLACE_TEXT_CAP;
  const unchanged = matchCase ? find === replacement : false;

  function close() {
    setOverlay(null);
  }

  function openAt(pageId: string, blockId: string) {
    setOverlay(null);
    void openPageAtBlock(selectPage, pageId, blockId);
  }

  function toggle(pageId: string) {
    setSkipped((current) => {
      const next = new Set(current);
      if (next.has(pageId)) next.delete(pageId);
      else next.add(pageId);
      return next;
    });
  }

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (busy || loading || !find || !chosen.length || tooLong || unchanged) return;
    const state = useAppStore.getState();
    setBusy(true);
    try {
      // Replace what is on screen, not the last autosave. Reloading a page that
      // could not be saved would throw its edits away, so stop instead.
      if (!(await state.saveAll())) {
        state.notify("Some pages couldn't be saved, so nothing was replaced. Fix that first.", "error");
        return;
      }
      const result = await api.replaceInPages(workspaceId, find, replacement, matchCase, chosen.map((page) => page.pageId));
      for (const id of result.pages ?? []) {
        if (useAppStore.getState().documents[id]) await useAppStore.getState().reloadPage(id);
      }
      state.notify(replaceMessage(result), result.places ? "success" : "info");
      setOverlay(null);
    } catch (err) {
      state.notify(`Could not replace “${find}”: ${errorMessage(err)}`, "error");
    } finally {
      setBusy(false);
    }
  }

  const hint = tooLong
    ? `Find and replace texts are limited to ${REPLACE_TEXT_CAP} characters.`
    : unchanged
      ? "The replacement is the same as the text."
      : "Matches page text, link text and table cells, not page titles or link addresses. Text whose formatting changes partway is not found.";

  const footer = (
    <>
      <button type="button" className="secondary-button" onClick={close}>Cancel</button>
      <button type="submit" form="replace-form" className="primary-button" disabled={busy || loading || !find || !chosen.length || tooLong || unchanged}>
        {busy ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <ReplaceAll size={14} aria-hidden="true" />}
        {busy ? "Replacing…" : replaceButtonLabel(chosen)}
      </button>
    </>
  );

  return (
    <Modal
      open={open}
      title="Find and replace in all pages"
      subtitle="Pages and database rows. Each page you change keeps the old text in its history."
      onClose={close}
      width="large"
      footer={footer}
    >
      <form id="replace-form" className="replace-form" onSubmit={(event) => void submit(event)}>
        <div className="replace-fields">
          <label className="library-search replace-field">
            <Search size={16} aria-hidden="true" />
            <input value={find} onChange={(event) => setFind(event.target.value)} placeholder="Find" aria-label="Find" spellCheck={false} />
            {loading ? <LoaderCircle size={14} className="spin replace-loading" aria-label="Searching" /> : null}
          </label>
          <button
            type="button"
            className={`icon-button replace-case${matchCase ? " is-on" : ""}`}
            aria-pressed={matchCase}
            title={matchCase ? "Match case: on" : "Match case: off"}
            aria-label="Match case"
            onClick={() => setMatchCase((value) => !value)}
          >
            <CaseSensitive size={18} />
          </button>
          <label className="library-search replace-field">
            <Replace size={16} aria-hidden="true" />
            <input value={replacement} onChange={(event) => setReplacement(event.target.value)} placeholder="Replace with" aria-label="Replace with" spellCheck={false} />
          </label>
        </div>
        <p className={`replace-hint${tooLong || unchanged ? " is-error" : ""}`}>{hint}</p>
      </form>

      <section className="replace-results" aria-live="polite" aria-busy={loading}>
        {error ? (
          <p className="replace-empty is-error">{error}</p>
        ) : !find ? (
          <p className="replace-empty">Type the text to find.</p>
        ) : !previews.length ? (
          loading ? null : <p className="replace-empty">No page has “{find}”.</p>
        ) : (
          <>
            <header className="replace-results-head">
              <span>{matchSummary(previews)}</span>
              {lockedCount ? <span className="replace-results-cap">{lockedCount === 1 ? "1 is locked" : `${lockedCount} are locked`}</span> : null}
              {previews.length >= 500 ? <span className="replace-results-cap">Showing the first 500 pages</span> : null}
              {previews.length > 1 ? (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => setSkipped(skipped.size ? new Set() : new Set(previews.filter((p) => !p.locked).map((p) => p.pageId)))}
                >
                  {skipped.size ? "Tick all" : "Untick all"}
                </button>
              ) : null}
            </header>
            {previews.map((preview) => {
              const page = pagesById.get(preview.pageId);
              const parent = page?.parentId ? parents.get(page.parentId) : "";
              const locked = !!preview.locked;
              const on = !locked && !skipped.has(preview.pageId);
              const snippets = preview.snippets ?? [];
              const lockedNote = "Locked. Unlock it to replace here.";
              return (
                <div className={`replace-page${on ? "" : " is-skipped"}${locked ? " is-locked" : ""}`} key={preview.pageId}>
                  <div className="replace-page-row" title={locked ? lockedNote : undefined}>
                    <input
                      type="checkbox"
                      checked={on}
                      disabled={locked}
                      onChange={() => toggle(preview.pageId)}
                      aria-label={
                        locked
                          ? `“${preview.title || "Untitled"}” is locked. Unlock it to replace here.`
                          : on
                            ? `Leave “${preview.title || "Untitled"}” alone`
                            : `Replace on “${preview.title || "Untitled"}”`
                      }
                    />
                    <button type="button" className="tasks-page" onClick={() => openAt(preview.pageId, snippets[0]?.blockId ?? "")}>
                      <span className="tasks-page-icon" aria-hidden="true">
                        {page ? <PageIcon value={page.icon ?? ""} size={14} fallback={<KindIcon page={page} size={14} />} /> : null}
                      </span>
                      <span className="tasks-page-title">{preview.title || "Untitled"}</span>
                      {locked ? (
                        <span className="replace-page-lock">
                          <Lock size={12} aria-hidden="true" />
                          Locked
                        </span>
                      ) : null}
                      {parent ? <span className="tasks-page-parent">{parent}</span> : null}
                      <span className="tasks-page-count">{preview.count}×</span>
                    </button>
                  </div>
                  {snippets.length ? (
                    <div className="mention-snippets">
                      {snippets.map((snippet, index) => (
                        <div className="mention-snippet" key={`${snippet.blockId}:${index}`}>
                          <button type="button" className="mention-snippet-text" onClick={() => openAt(preview.pageId, snippet.blockId)} title="Open at this line">
                            {snippet.before}
                            <del>{snippet.match}</del>
                            {on && replacement ? <ins>{replacement}</ins> : null}
                            {snippet.after}
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </>
        )}
      </section>
    </Modal>
  );
}
