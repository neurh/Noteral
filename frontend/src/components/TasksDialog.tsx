import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CalendarArrowUp, CalendarClock, CalendarDays, CalendarX2, CircleCheckBig, LoaderCircle, Repeat, Search } from "lucide-react";
import { api, errorMessage, list, type PageTasks, type TaskItem } from "../lib/api";
import { addDays, dailyNoteTitle } from "../lib/dailyNotes";
import { editorBridge } from "../lib/editorBridge";
import { openPageAtBlock } from "../lib/mentions";
import { dueDescription, dueLabel, overdueCount, splitByDue, taskDueDate, daysUntil } from "../lib/taskDates";
import { taskKey, taskSummary, visibleTaskGroups, withTaskChecked, type TaskFilter } from "../lib/tasks";
import { isPageReadOnly } from "../lib/pageProperties";
import { describeRecurrence, parseRecurrence } from "../lib/taskRecurrence";
import { useAppStore } from "../store";
import { Popover } from "./database/Popover";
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
  const setTaskDue = useAppStore((state) => state.setTaskDue);
  const [dueMenu, setDueMenu] = useState<{ pageId: string; task: TaskItem; due: string; anchor: HTMLElement } | null>(null);
  const locked = useMemo(() => new Set(allPages.filter((page) => isPageReadOnly(page.data)).map((page) => page.id)), [allPages]);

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
      const repeats = checked && !!parseRecurrence(task.text);
      if (handle?.updateBlock) {
        // The page is open: tick it in the editor (undo works there) and save.
        // A recurring task's next copy is added by the editor's change hook.
        await handle.updateBlock(task.blockId, { props: { checked } });
        // Let the hook's insert land before saving.
        await Promise.resolve();
        await useAppStore.getState().saveNow(pageId);
        if (repeats) void load();
      } else if (repeats) {
        if (await useAppStore.getState().completeRecurringTask(pageId, task.blockId)) void load();
        else {
          setPages(before);
          void load();
        }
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

  /** Rewrites the dates on one or more pages (one save per page), then lists the tasks again. */
  async function applyDue(edits: { pageId: string; blockId: string; due: string | null }[], key: string) {
    if (!workspaceId || busy || !edits.length) return;
    setDueMenu(null);
    setBusy(key);
    const byPage = new Map<string, { blockId: string; due: string | null }[]>();
    for (const edit of edits) byPage.set(edit.pageId, [...(byPage.get(edit.pageId) ?? []), { blockId: edit.blockId, due: edit.due }]);
    let moved = 0;
    try {
      for (const [pageId, pageEdits] of byPage) {
        if (await setTaskDue(pageId, pageEdits)) moved += pageEdits.length;
      }
    } finally {
      setBusy("");
      await load();
    }
    if (edits.length > 1 && moved) {
      useAppStore.getState().notify(`Moved ${moved} ${moved === 1 ? "task" : "tasks"} to today.`, "success");
    }
  }

  function moveOverdueToToday(items: { page: PageTasks["page"]; task: TaskItem }[]) {
    const day = dailyNoteTitle(today);
    const edits = items.filter((item) => !item.task.checked && !locked.has(item.page.id)).map((item) => ({ pageId: item.page.id, blockId: item.task.blockId, due: day }));
    if (!edits.length) {
      useAppStore.getState().notify("Those tasks are on locked pages.", "error");
      return;
    }
    void applyDue(edits, "overdue");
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
              {section.bucket === "overdue" ? (
                <button type="button" className="text-button tasks-section-action" disabled={Boolean(busy)} onClick={() => moveOverdueToToday(section.tasks)}>
                  {busy === "overdue" ? <LoaderCircle size={12} className="spin" aria-hidden="true" /> : <CalendarArrowUp size={12} aria-hidden="true" />}
                  Move all to today
                </button>
              ) : null}
            </h3>
            <ul className="tasks-items">
              {section.tasks.map((item) => (
                <TaskRow
                  key={taskKey(item.page.id, item.task.blockId)}
                  task={item.task}
                  due={item.due}
                  today={today}
                  page={item.page}
                  busy={busy === taskKey(item.page.id, item.task.blockId) || busy === "overdue"}
                  locked={locked.has(item.page.id)}
                  menuOpen={dueMenu?.pageId === item.page.id && dueMenu.task.blockId === item.task.blockId}
                  onToggle={() => void toggle(item.page.id, item.task)}
                  onOpen={() => openAt(item.page.id, item.task.blockId)}
                  onDue={(anchor) => setDueMenu({ pageId: item.page.id, task: item.task, due: item.due, anchor })}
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
                  const due = taskDueDate(task.text);
                  return (
                    <TaskRow
                      key={key}
                      task={task}
                      due={due}
                      today={today}
                      busy={busy === key}
                      locked={locked.has(group.page.id)}
                      menuOpen={dueMenu?.pageId === group.page.id && dueMenu.task.blockId === task.blockId}
                      onToggle={() => void toggle(group.page.id, task)}
                      onOpen={() => openAt(group.page.id, task.blockId)}
                      onDue={(anchor) => setDueMenu({ pageId: group.page.id, task, due, anchor })}
                    />
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
      {dueMenu ? (
        <DueMenu
          anchor={dueMenu.anchor}
          due={dueMenu.due}
          today={today}
          onClose={() => setDueMenu(null)}
          onPick={(due) => void applyDue([{ pageId: dueMenu.pageId, blockId: dueMenu.task.blockId, due }], taskKey(dueMenu.pageId, dueMenu.task.blockId))}
        />
      ) : null}
    </Modal>
  );
}

interface DueMenuProps {
  anchor: HTMLElement;
  /** The task's current due date (YYYY-MM-DD), or "". */
  due: string;
  today: Date;
  onClose: () => void;
  onPick: (due: string | null) => void;
}

/** Today / Tomorrow / Next Monday / In a week, a date field, and Remove date. The pick rewrites the date in the task's text. */
function DueMenu({ anchor, due, today, onClose, onPick }: DueMenuProps) {
  const [custom, setCustom] = useState(due || dailyNoteTitle(today));
  const weekday = (date: Date) => date.toLocaleDateString(undefined, { weekday: "short" });
  const shortDate = (date: Date) => date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  // "In a week" pushes a task due later a week past its date (snooze). An undated or overdue
  // one goes a week from today, so the snooze never lands in the past.
  const dueDate = due ? new Date(Number(due.slice(0, 4)), Number(due.slice(5, 7)) - 1, Number(due.slice(8, 10))) : null;
  const from = dueDate && dueDate.getTime() > today.getTime() ? dueDate : today;
  const choices = [
    { label: "Today", date: today, hint: weekday(today) },
    { label: "Tomorrow", date: addDays(today, 1), hint: weekday(addDays(today, 1)) },
    { label: "Next Monday", date: addDays(today, ((8 - today.getDay()) % 7) || 7), hint: shortDate(addDays(today, ((8 - today.getDay()) % 7) || 7)) },
    { label: "In a week", date: addDays(from, 7), hint: shortDate(addDays(from, 7)) },
  ];
  return (
    <Popover anchor={anchor} onClose={onClose} placement="bottom-end" width={232} label="Due date">
      <div className="db-menu tasks-due-menu" role="menu">
        <div className="db-menu-label">{due ? "Move to" : "Set a due date"}</div>
        {choices.map((choice) => {
          const iso = dailyNoteTitle(choice.date);
          return (
            <button key={choice.label} type="button" role="menuitem" className={`db-menu-item${iso === due ? " is-active" : ""}`} disabled={iso === due} onClick={() => onPick(iso)}>
              <CalendarDays size={14} aria-hidden="true" />
              {choice.label}
              <span className="db-menu-value">{choice.hint}</span>
            </button>
          );
        })}
        <form
          className="tasks-due-custom"
          onSubmit={(event) => {
            event.preventDefault();
            if (/^\d{4}-\d{2}-\d{2}$/.test(custom) && custom !== due) onPick(custom);
          }}
        >
          <input type="date" value={custom} onChange={(event) => setCustom(event.target.value)} aria-label="Due date" required />
          <button type="submit" className="secondary-button" disabled={!custom || custom === due}>Set</button>
        </form>
        {due ? (
          <>
            <div className="db-menu-sep" />
            <button type="button" role="menuitem" className="db-menu-item danger" onClick={() => onPick(null)}>
              <CalendarX2 size={14} aria-hidden="true" />
              Remove date
            </button>
          </>
        ) : null}
      </div>
    </Popover>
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
  /** The task's page is locked: its date can't be changed here. */
  locked?: boolean;
  menuOpen?: boolean;
  onToggle: () => void;
  onOpen: () => void;
  onDue: (anchor: HTMLElement) => void;
}

function TaskRow({ task, due, today, page, busy, locked, menuOpen, onToggle, onOpen, onDue }: TaskRowProps) {
  const name = task.text || "Untitled task";
  const late = due && !task.checked && daysUntil(due, today) < 0;
  const rule = parseRecurrence(task.text);
  return (
    <li className={`tasks-item ${task.checked ? "is-done" : ""}`}>
      <input type="checkbox" checked={task.checked} disabled={busy} aria-label={task.checked ? `Mark “${name}” as not done` : `Mark “${name}” as done`} onChange={onToggle} />
      <button type="button" className="tasks-item-text" onClick={onOpen} title="Open at this task">
        {task.text || <span className="muted">Empty task</span>}
        {page || due || rule ? (
          <span className="tasks-item-meta">
            {due ? (
              <span className={`task-due ${late ? "is-overdue" : ""} ${daysUntil(due, today) === 0 ? "is-today" : ""}`} aria-label={dueDescription(due, today)}>
                <CalendarDays size={11} aria-hidden="true" />
                {dueLabel(due, today)}
              </span>
            ) : null}
            {rule ? (
              <span className="task-repeat" role="img" title={describeRecurrence(rule)} aria-label={describeRecurrence(rule)}>
                <Repeat size={11} aria-hidden="true" />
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
      {locked ? null : (
        <button
          type="button"
          className={`icon-button tasks-item-due-button${due ? " has-due" : ""}`}
          disabled={busy}
          aria-label={due ? `Change the due date of “${name}”` : `Set a due date for “${name}”`}
          title="Change due date"
          aria-haspopup="menu"
          aria-expanded={menuOpen ? true : undefined}
          onClick={(event) => onDue(event.currentTarget)}
        >
          {busy ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <CalendarClock size={14} aria-hidden="true" />}
        </button>
      )}
    </li>
  );
}
