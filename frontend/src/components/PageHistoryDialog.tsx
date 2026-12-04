import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Clipboard } from "@wailsio/runtime";
import { Check, ChevronsUpDown, Copy, History, Image as ImageIcon, RotateCcw } from "lucide-react";
import { Modal } from "./Modal";
import { api, errorMessage, type PageVersion, type PageVersionDocument } from "../lib/api";
import { Markdown } from "../lib/markdownView";
import {
  cleanDiffLine,
  groupVersionsByDay,
  isNotableReason,
  versionReasonBadge,
  versionReasonLabel,
  versionTime,
  versionWordDeltas,
  wordCountLabel,
  wordDeltaLabel,
} from "../lib/pageHistory";
import { collapseUnchanged, diffLines, diffStats, type DiffHunk, type DiffLine, type DiffStats } from "../lib/textDiff";
import { formatDate, relativeTime } from "../lib/format";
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

/** "Today, 3:42 PM" / "Yesterday, 9:05 AM" / "Dec 2, 2026, 7:08 AM". */
function versionHeading(savedAt: string, dayLabel: string): string {
  if (dayLabel === "Today" || dayLabel === "Yesterday") return `${dayLabel}, ${versionTime(savedAt)}`;
  return formatDate(savedAt);
}

/**
 * Lists the snapshots Noteral keeps of a page (taken automatically while you
 * write) and lets you compare one with the page now, read it, copy it and
 * restore it. Restoring snapshots the current text first, so a restore can
 * itself be undone from here.
 */
export function PageHistoryDialog({ open, pageId, onClose }: Props) {
  const workspaceId = useAppStore((state) => state.workspace?.id ?? "");
  const pageTitle = useAppStore((state) => pageFromState(state, pageId)?.title || "Untitled");
  const liveWords = useAppStore((state) =>
    state.activePageId === pageId && state.liveWordCount > 0 ? state.liveWordCount : state.documents[pageId]?.wordCount || undefined,
  );
  const saveNow = useAppStore((state) => state.saveNow);
  const reloadPage = useAppStore((state) => state.reloadPage);
  const notify = useAppStore((state) => state.notify);
  const [list, setList] = useState<Load<PageVersion[]>>({ status: "loading" });
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [preview, setPreview] = useState<Load<PageVersionDocument> | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [mode, setMode] = useState<PreviewMode>("changes");
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLElement>(null);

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
    setExpanded(false);
    setCopied(false);
    previewRef.current?.scrollTo({ top: 0 });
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

  const versions = useMemo(() => (list.status === "ready" ? list.value : []), [list]);
  const groups = useMemo(() => groupVersionsByDay(versions), [versions]);
  const deltas = useMemo(() => versionWordDeltas(versions), [versions]);
  const selected = versions.find((item) => item.id === selectedId) ?? null;
  const selectedDay = groups.find((group) => group.versions.some((version) => version.id === selectedId))?.label ?? "";
  const currentWords = liveWords ?? versions[0]?.wordCount ?? 0;
  const changes = useMemo(() => {
    if (preview?.status !== "ready") return null;
    const lines = diffLines(preview.value.markdown, preview.value.currentMarkdown ?? "");
    return { lines, stats: diffStats(lines) };
  }, [preview]);
  const hunks = useMemo(() => (changes ? collapseUnchanged(changes.lines, expanded ? Number.MAX_SAFE_INTEGER : 2) : []), [changes, expanded]);
  const unchanged = changes ? !changes.stats.added && !changes.stats.removed && !changes.stats.changed : false;

  const select = (id: number) => {
    setSelectedId(id);
    window.requestAnimationFrame(() => listRef.current?.querySelector<HTMLElement>(`[data-version="${id}"]`)?.scrollIntoView({ block: "nearest" }));
  };

  const onListKey = (event: ReactKeyboardEvent) => {
    if (!versions.length) return;
    const index = Math.max(0, versions.findIndex((version) => version.id === selectedId));
    let next = -1;
    if (event.key === "ArrowDown") next = Math.min(versions.length - 1, index + 1);
    else if (event.key === "ArrowUp") next = Math.max(0, index - 1);
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = versions.length - 1;
    if (next < 0) return;
    event.preventDefault();
    select(versions[next].id);
    listRef.current?.querySelector<HTMLElement>(`[data-version="${versions[next].id}"]`)?.focus();
  };

  const copyVersion = async () => {
    if (preview?.status !== "ready") return;
    const text = preview.value.markdown;
    try {
      await Clipboard.SetText(text);
    } catch {
      await navigator.clipboard?.writeText(text).catch(() => undefined);
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  };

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
      <p className="page-history-foot-note">Restoring keeps a copy of the page as it is now, so you can undo it from here.</p>
      <button type="button" className="secondary-button" onClick={onClose}>Close</button>
      <button type="button" className="primary-button" disabled={!selected || restoring || unchanged} onClick={() => void restore()}>
        <RotateCcw size={14} /> {restoring ? "Restoring…" : "Restore this version"}
      </button>
    </>
  );

  return (
    <Modal
      open={open}
      title="Page history"
      subtitle={`“${pageTitle}”${list.status === "ready" && versions.length ? ` · ${versions.length} saved ${versions.length === 1 ? "version" : "versions"}` : ""}`}
      onClose={onClose}
      width="large"
      className="page-history-modal"
      bodyClassName="page-history-body"
      footer={list.status === "ready" && versions.length > 0 ? footer : undefined}
    >
      {list.status === "loading" ? <HistorySkeleton /> : null}
      {list.status === "error" ? (
        <div className="page-history-note" role="alert">
          <p>Couldn't load this page's history: {list.message}</p>
          <button type="button" className="secondary-button" onClick={() => setReloadKey((key) => key + 1)}>Try again</button>
        </div>
      ) : null}
      {list.status === "ready" && versions.length === 0 ? (
        <div className="page-history-empty">
          <span className="page-history-empty-icon"><History size={20} aria-hidden="true" /></span>
          <p className="page-history-empty-title">No earlier versions yet</p>
          <p>Noteral keeps a version when you come back to a page after a pause of ten minutes or more, and before any large deletion. Keep writing and they will appear here.</p>
        </div>
      ) : null}
      {list.status === "ready" && versions.length > 0 ? (
        <div className="page-history-layout">
          <div className="page-history-list" ref={listRef} role="listbox" aria-label="Versions" onKeyDown={onListKey}>
            <div className="page-history-now" aria-hidden="true">
              <span className="page-history-dot is-now" />
              <span className="page-history-now-label">Now</span>
              <span className="page-history-now-meta">{wordCountLabel(currentWords)}</span>
            </div>
            {groups.map((group) => (
              <section key={group.key} className="page-history-group" aria-label={group.label}>
                <h3>{group.label}</h3>
                {group.versions.map((version) => {
                  const active = version.id === selectedId;
                  const delta = deltas.get(version.id);
                  const notable = isNotableReason(version.reason);
                  return (
                    <button
                      type="button"
                      role="option"
                      key={version.id}
                      data-version={version.id}
                      aria-selected={active}
                      tabIndex={active ? 0 : -1}
                      className={`page-history-item reason-${version.reason || "auto"}${active ? " is-selected" : ""}`}
                      onClick={() => select(version.id)}
                    >
                      <span className="page-history-dot" aria-hidden="true" />
                      <span className="page-history-item-main">
                        <span className="page-history-item-time">{versionTime(version.savedAt)}</span>
                        <span className="page-history-item-ago">{relativeTime(version.savedAt)}</span>
                        {notable ? <span className="page-history-badge" title={versionReasonLabel(version.reason)}>{versionReasonBadge(version.reason)}</span> : null}
                      </span>
                      <span className="page-history-item-meta">
                        <span>{wordCountLabel(version.wordCount)}</span>
                        {delta ? <span className={delta > 0 ? "is-up" : "is-down"}>{wordDeltaLabel(delta)}</span> : null}
                      </span>
                    </button>
                  );
                })}
              </section>
            ))}
          </div>
          <article className="page-history-preview" ref={previewRef} aria-live="polite" aria-busy={preview?.status === "loading"}>
            {selected ? (
              <header className="page-history-preview-head">
                <div className="page-history-preview-title">
                  <h3>{versionHeading(selected.savedAt, selectedDay)}</h3>
                  <p>
                    {versionReasonLabel(selected.reason)} · {wordCountLabel(selected.wordCount)}
                    {selected.title && selected.title !== pageTitle ? <> · titled “{selected.title}” then</> : null}
                  </p>
                </div>
                <div className="page-history-preview-actions">
                  <div className="segmented" role="radiogroup" aria-label="Show">
                    <button type="button" role="radio" aria-checked={mode === "changes"} className={mode === "changes" ? "active" : ""} onClick={() => setMode("changes")}>
                      Compare with now
                    </button>
                    <button type="button" role="radio" aria-checked={mode === "version"} className={mode === "version" ? "active" : ""} onClick={() => setMode("version")}>
                      Read version
                    </button>
                  </div>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={copied ? "Copied" : "Copy this version as Markdown"}
                    title={copied ? "Copied" : "Copy as Markdown"}
                    disabled={preview?.status !== "ready"}
                    onClick={() => void copyVersion()}
                  >
                    {copied ? <Check size={15} /> : <Copy size={15} />}
                  </button>
                </div>
              </header>
            ) : null}
            {preview?.status === "loading" ? <PreviewSkeleton /> : null}
            {preview?.status === "error" ? <p className="page-history-note" role="alert">{preview.message}</p> : null}
            {preview?.status === "ready" && changes ? (
              mode === "changes" ? (
                unchanged ? (
                  <div className="page-history-same">
                    <Check size={16} aria-hidden="true" />
                    <span>This version matches the page now.</span>
                  </div>
                ) : (
                  <>
                    <DiffSummary stats={changes.stats} />
                    <VersionChanges hunks={hunks} onExpand={expanded ? undefined : () => setExpanded(true)} />
                  </>
                )
              ) : preview.value.markdown.trim() ? (
                <Markdown source={preview.value.markdown} className="page-history-markdown" />
              ) : (
                <p className="page-history-note">This version is empty.</p>
              )
            ) : null}
          </article>
        </div>
      ) : null}
    </Modal>
  );
}

function DiffSummary({ stats }: { stats: DiffStats }) {
  const parts: { count: number; label: string; tone: string }[] = [
    { count: stats.changed, label: "edited", tone: "is-changed" },
    { count: stats.added, label: "added since", tone: "is-added" },
    { count: stats.removed, label: "only in this version", tone: "is-removed" },
  ].filter((part) => part.count > 0);
  return (
    <p className="page-history-summary">
      {parts.map((part) => (
        <span key={part.tone} className={part.tone}>
          <b>{part.count}</b> {part.count === 1 ? "line" : "lines"} {part.label}
        </span>
      ))}
    </p>
  );
}

function HistorySkeleton() {
  return (
    <div className="page-history-layout is-loading" aria-label="Loading history" role="status">
      <div className="page-history-list">
        {[0, 1, 2, 3, 4].map((index) => <span key={index} className="page-history-skel-row" />)}
      </div>
      <PreviewSkeleton />
    </div>
  );
}

function PreviewSkeleton() {
  return (
    <div className="page-history-skel" aria-hidden="true">
      <span style={{ width: "42%" }} />
      <span style={{ width: "88%" }} />
      <span style={{ width: "76%" }} />
      <span style={{ width: "81%" }} />
      <span style={{ width: "54%" }} />
    </div>
  );
}

const LINE_LABEL: Record<DiffLine["kind"], string> = {
  same: "Unchanged",
  removed: "Only in this version",
  added: "Added since",
};

/**
 * What changed between the selected version and the page now, drawn as blocks
 * (headings, list items, quotes) rather than raw Markdown. Lines only in the
 * version (what a restore would bring back) are red, lines added since are
 * green, edited words are marked inside the line, and long unchanged stretches
 * fold into a row that expands them.
 */
export function VersionChanges({ hunks, removedLabel = "only in this version", onExpand }: { hunks: DiffHunk[]; removedLabel?: string; onExpand?: () => void }) {
  return (
    <div className="page-history-diff">
      <p className="page-history-diff-legend">
        <span className="is-removed"><i aria-hidden="true" /> {removedLabel}</span>
        <span className="is-added"><i aria-hidden="true" /> added since</span>
      </p>
      <div className="page-history-diff-sheet">
        {hunks.map((hunk, index) =>
          hunk.kind === "skipped" ? (
            onExpand ? (
              <button key={index} type="button" className="page-history-diff-skip" onClick={onExpand}>
                <ChevronsUpDown size={12} aria-hidden="true" /> {hunk.count} unchanged {hunk.count === 1 ? "line" : "lines"}
              </button>
            ) : (
              <p key={index} className="page-history-diff-skip">
                {hunk.count} unchanged {hunk.count === 1 ? "line" : "lines"}
              </p>
            )
          ) : (
            <ul key={index} className="page-history-diff-lines">
              {hunk.lines.map((line, lineIndex) => {
                const clean = cleanDiffLine(line);
                const text = clean.segments.map((segment) => segment.text).join("");
                return (
                  <li
                    key={lineIndex}
                    className={`is-${line.kind} look-${clean.look}`}
                    style={clean.depth ? { paddingInlineStart: 26 + clean.depth * 16 } : undefined}
                    aria-label={`${LINE_LABEL[line.kind]}: ${text || line.text}`}
                  >
                    <span className="page-history-diff-mark" aria-hidden="true">
                      {line.kind === "added" ? "+" : line.kind === "removed" ? "−" : ""}
                    </span>
                    <span className="page-history-diff-text" aria-hidden="true">
                      {clean.look === "bullet" ? <span className="page-history-diff-bullet" /> : null}
                      {clean.look === "number" ? <span className="page-history-diff-num">{/^\s*(\d+)/.exec(line.text)?.[1]}.</span> : null}
                      {clean.look === "todo" || clean.look === "done" ? <span className={`page-history-diff-check${clean.look === "done" ? " is-done" : ""}`} /> : null}
                      {clean.look === "image" ? <ImageIcon size={13} className="page-history-diff-glyph" /> : null}
                      {clean.look === "fence" ? <span className="page-history-diff-fence">{text.trim() ? `Code · ${text.trim()}` : "Code"}</span> : null}
                      {clean.look === "rule" ? <span className="page-history-diff-rule" /> : null}
                      {clean.look !== "fence" && clean.look !== "rule" ? (
                        <span className="page-history-diff-words">
                          {clean.segments.map((segment, segmentIndex) =>
                            segment.kind === "same" || !line.segments ? (
                              <span key={segmentIndex}>{segment.text}</span>
                            ) : (
                              <mark key={segmentIndex}>{segment.text}</mark>
                            ),
                          )}
                        </span>
                      ) : null}
                    </span>
                  </li>
                );
              })}
            </ul>
          ),
        )}
      </div>
    </div>
  );
}
