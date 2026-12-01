import { useEffect, useMemo, useState } from "react";
import { ArchiveRestore, FileText, FolderOpen } from "lucide-react";
import { Modal } from "./Modal";
import { VersionChanges } from "./PageHistoryDialog";
import { openSettings } from "./SettingsDialog";
import { api, errorMessage, type BackupInfo, type BackupPage, type BackupPageDocument, type BackupPageRestore } from "../lib/api";
import { backupWhen } from "../lib/backups";
import {
  backupPageExplanation,
  backupPageRestoreLabel,
  backupPageRestoreMessage,
  backupPageStateLabel,
  filterBackupPages,
  initialBackupTarget,
  recoverableCount,
  type BackupPageFilter,
} from "../lib/backupPages";
import { Markdown } from "../lib/markdownView";
import { collapseUnchanged, diffLines, diffStats, diffSummary } from "../lib/textDiff";
import { formatDate } from "../lib/format";
import { useAppStore } from "../store";
import "../styles/page-history.css";
import "../styles/backup-pages.css";

type Load<T> = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; value: T };

/**
 * Browse the pages saved in a backup and bring one back (with the pages under
 * it) into the open workspace. Live pages are never changed: a page that still
 * exists comes back as a separate copy, a deleted one under its own id.
 */
export function BackupPagesDialog() {
  const open = useAppStore((state) => state.overlay === "backup-pages");
  const focus = useAppStore((state) => state.backupPagesFocus);
  const workspaceId = useAppStore((state) => state.workspace?.id ?? "");
  const workspaceName = useAppStore((state) => state.workspace?.name ?? "");
  const setOverlay = useAppStore((state) => state.setOverlay);
  const saveAll = useAppStore((state) => state.saveAll);
  const restorePage = useAppStore((state) => state.restoreBackupPage);
  const selectPage = useAppStore((state) => state.selectPage);
  const notify = useAppStore((state) => state.notify);
  const [backups, setBackups] = useState<Load<BackupInfo[]>>({ status: "loading" });
  const [target, setTarget] = useState<{ backupId: string; workspaceId: string } | null>(null);
  const [pages, setPages] = useState<Load<BackupPage[]>>({ status: "loading" });
  const [filter, setFilter] = useState<BackupPageFilter>("recoverable");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [preview, setPreview] = useState<Load<BackupPageDocument> | null>(null);
  const [mode, setMode] = useState<"changes" | "backup">("changes");
  const [restoring, setRestoring] = useState(false);
  const [restored, setRestored] = useState<BackupPageRestore | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const close = () => {
    if (focus?.fromSettings) openSettings("data");
    else setOverlay(null);
  };

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setBackups({ status: "loading" });
    setRestored(null);
    setQuery("");
    api.listBackups()
      .then((list) => {
        if (cancelled) return;
        const items = list ?? [];
        setBackups({ status: "ready", value: items });
        setTarget(initialBackupTarget(items, workspaceId, focus));
      })
      .catch((error) => {
        if (!cancelled) setBackups({ status: "error", message: errorMessage(error) });
      });
    return () => {
      cancelled = true;
    };
  }, [open, workspaceId, focus]);

  useEffect(() => {
    if (!open || !target) return;
    let cancelled = false;
    setPages({ status: "loading" });
    // Flush edits so "Edited since" compares with what is on screen.
    void saveAll()
      .catch(() => undefined)
      .then(() => api.listBackupPages(target.backupId, target.workspaceId))
      .then((items) => {
        if (cancelled) return;
        setPages({ status: "ready", value: items });
        setFilter((current) => (current === "recoverable" && recoverableCount(items) === 0 ? "all" : current));
      })
      .catch((error) => {
        if (!cancelled) setPages({ status: "error", message: errorMessage(error) });
      });
    return () => {
      cancelled = true;
    };
  }, [open, target, saveAll, reloadKey]);

  const visible = useMemo(() => (pages.status === "ready" ? filterBackupPages(pages.value, filter, query) : []), [pages, filter, query]);

  useEffect(() => {
    setSelectedId((current) => (current && visible.some((page) => page.id === current) ? current : visible[0]?.id ?? null));
  }, [visible]);

  useEffect(() => {
    if (!target || !selectedId) {
      setPreview(null);
      return;
    }
    let cancelled = false;
    setPreview({ status: "loading" });
    api.getBackupPage(target.backupId, target.workspaceId, selectedId)
      .then((doc) => {
        if (!cancelled) setPreview({ status: "ready", value: doc });
      })
      .catch((error) => {
        if (!cancelled) setPreview({ status: "error", message: errorMessage(error) });
      });
    return () => {
      cancelled = true;
    };
  }, [target, selectedId]);

  const backupList = backups.status === "ready" ? backups.value : [];
  const backup = backupList.find((item) => item.id === target?.backupId) ?? null;
  const selected = visible.find((page) => page.id === selectedId) ?? null;
  const sameWorkspace = target?.workspaceId === workspaceId;
  const doc = preview?.status === "ready" ? preview.value : null;
  const changes = useMemo(() => {
    if (!doc?.currentMarkdown) return null;
    const lines = diffLines(doc.markdown, doc.currentMarkdown);
    const summary = diffSummary(diffStats(lines));
    // Same text as now: just show the page.
    return summary ? { hunks: collapseUnchanged(lines), summary } : null;
  }, [doc]);
  const showChanges = mode === "changes" && changes !== null;
  const total = pages.status === "ready" ? pages.value.length : 0;
  const recoverable = pages.status === "ready" ? recoverableCount(pages.value) : 0;

  const restore = async () => {
    if (!target || !selected || restoring) return;
    setRestoring(true);
    try {
      const result = await restorePage(target.backupId, target.workspaceId, selected.id);
      if (!result) return;
      setRestored(result);
      notify(backupPageRestoreMessage(result), "success");
      setReloadKey((key) => key + 1);
    } catch (error) {
      notify(`Restore failed: ${errorMessage(error)}`, "error");
    } finally {
      setRestoring(false);
    }
  };

  const openRestored = async () => {
    if (!restored) return;
    setOverlay(null);
    await selectPage(restored.pageId);
  };

  const footer = (
    <>
      {restored ? (
        <span className="backup-pages-done" role="status">
          {backupPageRestoreMessage(restored)}
        </span>
      ) : null}
      <button type="button" className="secondary-button" onClick={close}>Close</button>
      {restored ? (
        <button type="button" className="secondary-button" onClick={() => void openRestored()}>
          <FolderOpen size={14} /> Open page
        </button>
      ) : null}
      <button type="button" className="primary-button" disabled={!selected || restoring} onClick={() => void restore()}>
        <ArchiveRestore size={14} /> {restoring ? "Restoring…" : selected ? backupPageRestoreLabel(selected, sameWorkspace) : "Restore page"}
      </button>
    </>
  );

  return (
    <Modal
      open={open}
      title="Restore pages from a backup"
      subtitle={`Pages go back into “${workspaceName}”. Nothing you have now is changed.`}
      onClose={close}
      width="large"
      className="page-history-modal backup-pages-modal"
      bodyClassName="page-history-body"
      footer={selected ? footer : undefined}
    >
      {backups.status === "loading" ? <p className="page-history-note">Loading backups…</p> : null}
      {backups.status === "error" ? <p className="page-history-note" role="alert">Couldn't list backups: {backups.message}</p> : null}
      {backups.status === "ready" && !target ? (
        <div className="page-history-empty">
          <ArchiveRestore size={22} aria-hidden="true" />
          <p className="page-history-empty-title">No backups yet</p>
          <p>Noteral writes a backup a few seconds after it starts and once a day after that. Pages you can bring back will show up here.</p>
        </div>
      ) : null}
      {backups.status === "ready" && target && backup ? (
        <>
          <div className="backup-pages-bar">
            <label className="backup-pages-field">
              <span>Backup</span>
              <select
                value={target.backupId}
                onChange={(event) => {
                  const next = backupList.find((item) => item.id === event.target.value);
                  if (!next) return;
                  const keep = (next.workspaces ?? []).some((ws) => ws.id === target.workspaceId);
                  const ws = keep ? target.workspaceId : next.workspaces?.[0]?.id;
                  if (ws) setTarget({ backupId: next.id, workspaceId: ws });
                }}
              >
                {backupList.map((item) => (
                  <option key={item.id} value={item.id}>{backupWhen(item)}</option>
                ))}
              </select>
            </label>
            {(backup.workspaces ?? []).length > 1 ? (
              <label className="backup-pages-field">
                <span>Workspace</span>
                <select value={target.workspaceId} onChange={(event) => setTarget({ backupId: target.backupId, workspaceId: event.target.value })}>
                  {(backup.workspaces ?? []).map((ws) => (
                    <option key={ws.id} value={ws.id}>{ws.name}{ws.exists ? "" : " (deleted)"}</option>
                  ))}
                </select>
              </label>
            ) : null}
            <input
              className="backup-pages-search"
              type="search"
              placeholder="Filter pages"
              aria-label="Filter pages"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <div className="segmented" role="radiogroup" aria-label="Show">
              <button type="button" role="radio" aria-checked={filter === "recoverable"} className={filter === "recoverable" ? "active" : ""} onClick={() => setFilter("recoverable")}>
                Changed or deleted · {recoverable}
              </button>
              <button type="button" role="radio" aria-checked={filter === "all"} className={filter === "all" ? "active" : ""} onClick={() => setFilter("all")}>
                All · {total}
              </button>
            </div>
          </div>
          {pages.status === "loading" ? <p className="page-history-note">Reading backup…</p> : null}
          {pages.status === "error" ? <p className="page-history-note" role="alert">Couldn't read this backup: {pages.message}</p> : null}
          {pages.status === "ready" && visible.length === 0 ? (
            <p className="page-history-note">
              {query ? "No pages match." : "Every page in this backup is the same as it is now. Pick an earlier backup, or show all pages."}
            </p>
          ) : null}
          {pages.status === "ready" && visible.length > 0 ? (
            <div className="page-history-layout">
              <nav className="page-history-list" aria-label="Pages in this backup">
                <ul className="backup-pages-items">
                  {visible.map((page) => (
                    <li key={page.id}>
                      <button
                        type="button"
                        className={`page-history-item backup-pages-item ${page.id === selectedId ? "is-selected" : ""}`}
                        aria-current={page.id === selectedId ? "true" : undefined}
                        onClick={() => setSelectedId(page.id)}
                      >
                        <span className="backup-pages-item-title">
                          {page.icon ? <span aria-hidden="true">{page.icon}</span> : <FileText size={13} aria-hidden="true" />}
                          <span>{page.title || "Untitled"}</span>
                        </span>
                        <span className="page-history-item-meta">
                          <span className={`backup-pages-state is-${page.live}`}>{backupPageStateLabel(page.live)}</span>
                          {page.path?.length ? ` · in ${page.path[page.path.length - 1]}` : ""}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </nav>
              <article className="page-history-preview" aria-live="polite" aria-busy={preview?.status === "loading"}>
                {selected ? (
                  <header className="backup-pages-head">
                    <h3>{selected.title || "Untitled"}</h3>
                    <p className="backup-pages-meta">
                      {[selected.path?.length ? selected.path.join(" / ") : "", selected.updatedAt ? `Last edited ${formatDate(selected.updatedAt)}` : ""]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    <p className="backup-pages-explain">{backupPageExplanation(selected, sameWorkspace)}</p>
                  </header>
                ) : null}
                {preview?.status === "loading" ? <p className="page-history-note">Loading page…</p> : null}
                {preview?.status === "error" ? <p className="page-history-note" role="alert">{preview.message}</p> : null}
                {doc ? (
                  <>
                    {changes ? (
                      <div className="page-history-mode">
                        <div className="segmented" role="radiogroup" aria-label="Preview">
                          <button type="button" role="radio" aria-checked={mode === "changes"} className={mode === "changes" ? "active" : ""} onClick={() => setMode("changes")}>
                            Changes since
                          </button>
                          <button type="button" role="radio" aria-checked={mode === "backup"} className={mode === "backup" ? "active" : ""} onClick={() => setMode("backup")}>
                            Backup copy
                          </button>
                        </div>
                        {mode === "changes" ? <span className="page-history-diff-summary">{changes.summary}</span> : null}
                      </div>
                    ) : null}
                    {showChanges ? (
                      <VersionChanges hunks={changes.hunks} removedLabel="only in the backup" />
                    ) : doc.markdown.trim() ? (
                      <Markdown source={doc.markdown} className="page-history-markdown" />
                    ) : (
                      <p className="page-history-note">This page was empty in the backup.</p>
                    )}
                  </>
                ) : null}
              </article>
            </div>
          ) : null}
        </>
      ) : null}
    </Modal>
  );
}
