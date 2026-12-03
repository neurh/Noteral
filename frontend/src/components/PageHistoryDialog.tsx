import { useEffect, useMemo, useState } from "react";
import { History, RotateCcw } from "lucide-react";
import { Modal } from "./Modal";
import { api, errorMessage, type PageVersion, type PageVersionDocument } from "../lib/api";
import { Markdown } from "../lib/markdownView";
import { groupVersionsByDay, versionReasonLabel, versionTime, wordCountLabel } from "../lib/pageHistory";
import { collapseUnchanged, diffLines, diffStats, diffSummary, type DiffHunk, type DiffLine } from "../lib/textDiff";
import { formatDate } from "../lib/format";
import { useAppStore } from "../store";
import "../styles/page-history.css";
import { pageFromState } from "../lib/pageSelectors";

interface Props {
  open: boolean;
  pageId: string;
  onClose: () => void;
}

type PreviewMode = "changes" | "version";

type Load<T> = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; value: T };

/**
 * Lists the snapshots Noteral keeps of a page (taken automatically while you
 * write) and lets you preview one and restore it. Restoring snapshots the
 * current text first, so a restore can itself be undone from here.
 */
export function PageHistoryDialog({ open, pageId, onClose }: Props) {
  const workspaceId = useAppStore((state) => state.workspace?.id ?? "");
  const pageTitle = useAppStore((state) => pageFromState(state, pageId)?.title || "Untitled");
  const saveNow = useAppStore((state) => state.saveNow);
  const reloadPage = useAppStore((state) => state.reloadPage);
  const notify = useAppStore((state) => state.notify);
  const [list, setList] = useState<Load<PageVersion[]>>({ status: "loading" });
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [preview, setPreview] = useState<Load<PageVersionDocument> | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [mode, setMode] = useState<PreviewMode>("changes");

  useEffect(() => {
    if (!open || !workspaceId) return;
    let cancelled = false;
    setList({ status: "loading" });
    // Flush pending edits first so the list reflects what is on screen.
    void saveNow(pageId)
      .catch(() => false)
      .then(() => api.listPageVersions(workspaceId, pageId))
      .then((versions) => {
        if (cancelled) return;
        const items = versions ?? [];
        setList({ status: "ready", value: items });
        setSelectedId((current) => (current !== null && items.some((item) => item.id === current) ? current : items[0]?.id ?? null));
      })
      .catch((error) => {
        if (!cancelled) setList({ status: "error", message: errorMessage(error) });
      });
    return () => {
      cancelled = true;
    };
  }, [open, workspaceId, pageId, saveNow, reloadKey]);

  useEffect(() => {
    if (selectedId === null || !workspaceId) {
      setPreview(null);
      return;
    }
    let cancelled = false;
    setPreview({ status: "loading" });
    api.getPageVersion(workspaceId, pageId, selectedId)
      .then((doc) => {
        if (!cancelled) setPreview({ status: "ready", value: doc });
      })
      .catch((error) => {
        if (!cancelled) setPreview({ status: "error", message: errorMessage(error) });
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId, pageId, selectedId]);

  const groups = useMemo(() => (list.status === "ready" ? groupVersionsByDay(list.value) : []), [list]);
  const selected = list.status === "ready" ? list.value.find((item) => item.id === selectedId) ?? null : null;
  const changes = useMemo(() => {
    if (preview?.status !== "ready") return null;
    const lines = diffLines(preview.value.markdown, preview.value.currentMarkdown ?? "");
    return { hunks: collapseUnchanged(lines), summary: diffSummary(diffStats(lines)) };
  }, [preview]);

  const restore = async () => {
    if (!selected || restoring) return;
    setRestoring(true);
    try {
      if (!(await saveNow(pageId))) {
        notify("Your latest changes couldn't be saved, so nothing was restored.", "error");
        return;
      }
      await api.restorePageVersion(workspaceId, pageId, selected.id);
      if (useAppStore.getState().documents[pageId]) await reloadPage(pageId);
      notify(`Restored the version from ${formatDate(selected.savedAt)}`, "success");
      onClose();
    } catch (error) {
      notify(errorMessage(error), "error");
      setReloadKey((key) => key + 1);
    } finally {
      setRestoring(false);
    }
  };

  const footer = (
    <>
      <button type="button" className="secondary-button" onClick={onClose}>Close</button>
      <button type="button" className="primary-button" disabled={!selected || restoring} onClick={() => void restore()}>
        <RotateCcw size={14} /> {restoring ? "Restoring…" : "Restore this version"}
      </button>
    </>
  );

  return (
    <Modal
      open={open}
      title="Page history"
      subtitle={`Earlier versions of “${pageTitle}”. Restoring keeps a copy of the current text here too.`}
      onClose={onClose}
      width="large"
      className="page-history-modal"
      bodyClassName="page-history-body"
      footer={list.status === "ready" && list.value.length > 0 ? footer : undefined}
    >
      {list.status === "loading" ? <p className="page-history-note">Loading history…</p> : null}
      {list.status === "error" ? (
        <div className="page-history-note" role="alert">
          <p>Couldn't load this page's history: {list.message}</p>
          <button type="button" className="secondary-button" onClick={() => setReloadKey((key) => key + 1)}>Try again</button>
        </div>
      ) : null}
      {list.status === "ready" && list.value.length === 0 ? (
        <div className="page-history-empty">
          <History size={22} aria-hidden="true" />
          <p className="page-history-empty-title">No earlier versions yet</p>
          <p>Noteral keeps a version when you come back to a page after a pause of ten minutes or more, and before any large deletion. Keep writing and they will appear here.</p>
        </div>
      ) : null}
      {list.status === "ready" && list.value.length > 0 ? (
        <div className="page-history-layout">
          <nav className="page-history-list" aria-label="Versions">
            {groups.map((group) => (
              <section key={group.key} className="page-history-group">
                <h3>{group.label}</h3>
                <ul>
                  {group.versions.map((version) => (
                    <li key={version.id}>
                      <button
                        type="button"
                        className={`page-history-item ${version.id === selectedId ? "is-selected" : ""}`}
                        aria-current={version.id === selectedId ? "true" : undefined}
                        onClick={() => setSelectedId(version.id)}
                      >
                        <span className="page-history-item-time">{versionTime(version.savedAt)}</span>
                        <span className="page-history-item-meta">
                          {versionReasonLabel(version.reason)} · {wordCountLabel(version.wordCount)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </nav>
          <article className="page-history-preview" aria-live="polite" aria-busy={preview?.status === "loading"}>
            {selected ? (
              <header className="page-history-preview-head">
                <span>{formatDate(selected.savedAt)}</span>
                {selected.title && selected.title !== pageTitle ? <span>Titled “{selected.title}” then</span> : null}
              </header>
            ) : null}
            {preview?.status === "loading" ? <p className="page-history-note">Loading version…</p> : null}
            {preview?.status === "error" ? <p className="page-history-note" role="alert">{preview.message}</p> : null}
            {preview?.status === "ready" && changes ? (
              <>
                <div className="page-history-mode">
                  <div className="segmented" role="radiogroup" aria-label="Show">
                    <button type="button" role="radio" aria-checked={mode === "changes"} className={mode === "changes" ? "active" : ""} onClick={() => setMode("changes")}>
                      Changes since
                    </button>
                    <button type="button" role="radio" aria-checked={mode === "version"} className={mode === "version" ? "active" : ""} onClick={() => setMode("version")}>
                      This version
                    </button>
                  </div>
                  {mode === "changes" ? (
                    <span className="page-history-diff-summary">{changes.summary ?? "Same as the page now"}</span>
                  ) : null}
                </div>
                {mode === "changes" ? (
                  changes.summary ? (
                    <VersionChanges hunks={changes.hunks} />
                  ) : (
                    <p className="page-history-note">The page hasn't changed since this version.</p>
                  )
                ) : preview.value.markdown.trim() ? (
                  <Markdown source={preview.value.markdown} className="page-history-markdown" />
                ) : (
                  <p className="page-history-note">This version is empty.</p>
                )}
              </>
            ) : null}
          </article>
        </div>
      ) : null}
    </Modal>
  );
}

const LINE_LABEL: Record<DiffLine["kind"], string> = {
  same: "Unchanged",
  removed: "Only in this version",
  added: "Added since",
};

/**
 * What changed between the selected version and the page now. Lines only in
 * the version (what a restore would bring back) are marked "−", lines added
 * since are marked "+"; long unchanged stretches are folded.
 */
export function VersionChanges({ hunks, removedLabel = "only in this version" }: { hunks: DiffHunk[]; removedLabel?: string }) {
  return (
    <div className="page-history-diff">
      <p className="page-history-diff-legend">
        <span className="is-removed">− {removedLabel}</span>
        <span className="is-added">+ added since</span>
      </p>
      {hunks.map((hunk, index) =>
        hunk.kind === "skipped" ? (
          <p key={index} className="page-history-diff-skip">
            {hunk.count} unchanged {hunk.count === 1 ? "line" : "lines"}
          </p>
        ) : (
          <ul key={index} className="page-history-diff-lines">
            {hunk.lines.map((line, lineIndex) => (
              <li key={lineIndex} className={`is-${line.kind}`} aria-label={`${LINE_LABEL[line.kind]}: ${line.text}`}>
                <span className="page-history-diff-mark" aria-hidden="true">
                  {line.kind === "added" ? "+" : line.kind === "removed" ? "−" : ""}
                </span>
                <span className="page-history-diff-text" aria-hidden="true">
                  {line.segments
                    ? line.segments.map((segment, segmentIndex) =>
                        segment.kind === "same" ? (
                          <span key={segmentIndex}>{segment.text}</span>
                        ) : (
                          <mark key={segmentIndex}>{segment.text}</mark>
                        ),
                      )
                    : line.text}
                </span>
              </li>
            ))}
          </ul>
        ),
      )}
    </div>
  );
}
