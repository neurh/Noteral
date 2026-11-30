import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, CircleCheckBig, LoaderCircle, Search } from "lucide-react";
import { api, errorMessage, list, type PageTasks, type TaskItem } from "../lib/api";
import { editorBridge } from "../lib/editorBridge";
import { openPageAtBlock } from "../lib/mentions";
import { dueDescription, dueLabel, overdueCount, splitByDue, taskDueDate, daysUntil } from "../lib/taskDates";
import { taskKey, taskSummary, visibleTaskGroups, withTaskChecked, type TaskFilter } from "../lib/tasks";
import { useAppStore } from "../store";
import { KindIcon } from "./KindIcon";
import { Modal } from "./Modal";
import { PageIcon } from "./PageIcon";
import "../styles/tasks.css";

/**
 * Every checklist item in the workspace. Open tasks with a date written in
 * them come first, under Overdue / Today / Upcoming; the rest are grouped by
 * page (most recently edited first). Ticking one here ticks it on its page;
 * clicking its text opens the page at that line.
 */
export function TasksDialog() {
  const open = useAppStore((state) => state.overlay === "tasks");
  const setOverlay = useAppStore((state) => state.setOverlay);
  const workspace = useAppStore((state) => state.workspace);
  const selectPage = useAppStore((state) => state.selectPage);
  const allPages = useAppStore((state) => state.pages);
  const [pages, setPages] = useState<PageTasks[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<TaskFilter>("open");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState("");
  // Ticked while the dialog is open: they stay listed (struck) so a slip can be undone.
  const [kept, setKept] = useState<Set<string>>(() => new Set());
  const workspaceId = workspace?.id ?? "";
  const input = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    if (!workspaceId) return;
    setLoading(true);
    try {
      // List what is on screen, not the last autosave.
      await useAppStore.getState().saveAll();
      setPages(list(await api.listTasks(workspaceId)));
      setError("");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    if (!open) return;
    setKept(new Set());
    setQuery("");
    void load();
  }, [open, load]);

  const parents = useMemo(() => new Map(allPages.map((page) => [page.id, page.title || "Untitled"])), [allPages]);
  const groups = useMemo(() => visibleTaskGroups(pages, filter, query, kept), [pages, filter, query, kept]);
  // Recomputed when the list changes; a dialog left open past midnight is rare enough.
  const today = useMemo(() => new Date(), [pages]);
  const split = useMemo(() => (filter === "open" ? splitByDue(groups, today) : { sections: [], rest: groups }), [groups, filter, today]);
  const overdue = useMemo(() => overdueCount(pages, today), [pages, today]);
  const summary = taskSummary(pages) + (overdue ? ` · ${overdue} overdue` : "");

  async function toggle(pageId: string, task: TaskItem) {
    const key = taskKey(pageId, task.blockId);
    const checked = !task.checked;
    if (!workspaceId || busy) return;
    setBusy(key);
    const before = pages;
    setPages((current) => withTaskChecked(current, pageId, task.blockId, checked));
    if (checked) setKept((current) => new Set(current).add(key));
    try {
      const handle = editorBridge.get(pageId);
      if (handle?.updateBlock) {
        // The page is open: tick it in the editor (undo works there) and save.
        await handle.updateBlock(task.blockId, { props: { checked } });
        await useAppStore.getState().saveNow(pageId);
      } else {
        await api.setTaskChecked(workspaceId, pageId, task.blockId, checked);
        if (useAppStore.getState().documents[pageId]) await useAppStore.getState().reloadPage(pageId);
      }
    } catch (err) {
      setPages(before);
      useAppStore.getState().notify(`Could not update the task: ${errorMessage(err)}`, "error");
      void load();
    } finally {
      setBusy("");
    }
  }

  function openAt(pageId: string, blockId: string) {
    setOverlay(null);
    void openPageAtBlock(selectPage, pageId, blockId);
  }

  return (
    <Modal open={open} title="Tasks" subtitle={loading && !pages.length ? "Collecting checklists…" : summary} onClose={() => setOverlay(null)} width="large">
      <div className="tasks-toolbar">
        <div className="library-search tasks-search">
          <Search size={17} aria-hidden="true" />
          <input ref={input} autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Filter tasks…" aria-label="Filter tasks" />
          {loading ? <LoaderCircle size={16} className="spin" aria-label="Loading" /> : null}
        </div>
        <div className="segmented" role="radiogroup" aria-label="Show">
          <button type="button" role="radio" aria-checked={filter === "open"} className={filter === "open" ? "active" : ""} onClick={() => setFilter("open")}>
            Open
          </button>
          <button type="button" role="radio" aria-checked={filter === "all"} className={filter === "all" ? "active" : ""} onClick={() => setFilter("all")}>
            All
          </button>
        </div>
      </div>
      {error ? <div className="inline-error">{error}</div> : null}
      <div className="tasks-list">
        {!loading && groups.length === 0 ? (
          <div className="empty-hint">
            <CircleCheckBig size={20} />
            <p>
              {query.trim()
                ? "No tasks match that filter."
                : pages.length
                  ? "Every task is done."
                  : "No tasks yet. Type /checklist on any page to start one."}
            </p>
          </div>
        ) : null}
        {split.sections.map((section) => (
          <section key={section.bucket} className={`tasks-group tasks-due-section is-${section.bucket}`} aria-label={section.title}>
            <h3 className="tasks-section-title">
              {section.title}
              <span className="tasks-section-count">{section.tasks.length}</span>
            </h3>
            <ul className="tasks-items">
              {section.tasks.map((item) => (
                <TaskRow
                  key={taskKey(item.page.id, item.task.blockId)}
                  task={item.task}
                  due={item.due}
                  today={today}
                  page={item.page}
                  busy={busy === taskKey(item.page.id, item.task.blockId)}
                  onToggle={() => void toggle(item.page.id, item.task)}
                  onOpen={() => openAt(item.page.id, item.task.blockId)}
                />
              ))}
            </ul>
          </section>
        ))}
        {filter === "open" && !split.sections.length && split.rest.length && !query.trim() ? (
          <p className="tasks-date-tip">Add a date to a task with @ — @tomorrow, @fri — and it moves up under Today or Upcoming.</p>
        ) : null}
        {split.sections.length && split.rest.length ? <h3 className="tasks-section-title tasks-undated-title">No date</h3> : null}
        {split.rest.map((group) => {
          const parent = group.page.parentId ? parents.get(group.page.parentId) : "";
          return (
            <section key={group.page.id} className="tasks-group" aria-label={group.page.title || "Untitled"}>
              <button type="button" className="tasks-page" onClick={() => openAt(group.page.id, "")}>
                <span className="tasks-page-icon" aria-hidden="true">
                  <PageIcon value={group.page.icon ?? ""} size={14} fallback={<KindIcon page={group.page} size={14} />} />
                </span>
                <span className="tasks-page-title">{group.page.title || "Untitled"}</span>
                {parent ? <span className="tasks-page-parent">{parent}</span> : null}
                <span className="tasks-page-count">
                  {group.done}/{group.open + group.done}
                </span>
              </button>
              <ul className="tasks-items">
                {group.tasks.map((task) => {
                  const key = taskKey(group.page.id, task.blockId);
                  return (
                    <TaskRow
                      key={key}
                      task={task}
                      due={taskDueDate(task.text)}
                      today={today}
                      busy={busy === key}
                      onToggle={() => void toggle(group.page.id, task)}
                      onOpen={() => openAt(group.page.id, task.blockId)}
                    />
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
    </Modal>
  );
}

interface TaskRowProps {
  task: TaskItem;
  /** YYYY-MM-DD, or "" when the task has no date. */
  due: string;
  today: Date;
  /** Shown on rows lifted out of their page (the date sections). */
  page?: PageTasks["page"];
  busy: boolean;
  onToggle: () => void;
  onOpen: () => void;
}

function TaskRow({ task, due, today, page, busy, onToggle, onOpen }: TaskRowProps) {
  const name = task.text || "Untitled task";
  const late = due && !task.checked && daysUntil(due, today) < 0;
  return (
    <li className={`tasks-item ${task.checked ? "is-done" : ""}`}>
      <input type="checkbox" checked={task.checked} disabled={busy} aria-label={task.checked ? `Mark “${name}” as not done` : `Mark “${name}” as done`} onChange={onToggle} />
      <button type="button" className="tasks-item-text" onClick={onOpen} title="Open at this task">
        {task.text || <span className="muted">Empty task</span>}
        {page || due ? (
          <span className="tasks-item-meta">
            {due ? (
              <span className={`task-due ${late ? "is-overdue" : ""} ${daysUntil(due, today) === 0 ? "is-today" : ""}`} aria-label={dueDescription(due, today)}>
                <CalendarDays size={11} aria-hidden="true" />
                {dueLabel(due, today)}
              </span>
            ) : null}
            {page ? (
              <span className="tasks-item-page">
                <PageIcon value={page.icon ?? ""} size={11} fallback={<KindIcon page={page} size={11} />} />
                {page.title || "Untitled"}
              </span>
            ) : null}
          </span>
        ) : null}
      </button>
    </li>
  );
}
