import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, CornerDownLeft, LoaderCircle, NotebookPen, Plus } from "lucide-react";
import { api, errorMessage, list, type PageMeta, type PageTasks, type TaskItem } from "../lib/api";
import {
  dailyNotesByDay,
  dayKey,
  dayTitle,
  overdueTasks,
  pagesCreatedOn,
  pagesEditedOn,
  relativeDayName,
  sameDay,
  tasksByDay,
  quickTaskText,
  taskTitle,
  upcomingDays,
  type DayTask,
} from "../lib/calendar";
import { captureBlocks } from "../lib/quickCapture";
import { openPageAtBlock } from "../lib/mentions";
import { isPageReadOnly } from "../lib/pageProperties";
import { daysUntil, dueDescription, dueLabel, findTaskDate } from "../lib/taskDates";
import { formatDue } from "../lib/taskDue";
import { taskKey, withTaskChecked } from "../lib/tasks";
import { toggleTask } from "../lib/taskToggle";
import { useAppStore } from "../store";
import { KindIcon } from "./KindIcon";
import { PageIcon } from "./PageIcon";
import "../styles/calendar.css";
import "../styles/tasks.css";

/**
 * What the Calendar tab and the Calendar view share: the workspace's dated tasks and daily
 * notes, and the picked day's agenda (its note, overdue / due / upcoming tasks, the pages
 * worked on then, and a box to add a task).
 */

/** The current day, refreshed each minute so a calendar turns over at midnight. */
export function useToday(): Date {
  const [today, setToday] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = new Date();
      setToday((current) => (sameDay(current, now) ? current : now));
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return today;
}

export interface CalendarData {
  pages: PageMeta[];
  today: Date;
  /** Open tasks from every page; null until the first read. */
  tasks: PageTasks[] | null;
  taskError: string;
  /** Daily notes by day key. */
  notes: Map<string, PageMeta>;
  /** Open dated tasks by day key. */
  due: Map<string, DayTask[]>;
  /** Day keys with open tasks already past. */
  overdueDays: Set<string>;
  /** Pages that are locked, whose tasks cannot be ticked here. */
  locked: Set<string>;
  /** The task being saved, by taskKey. */
  busy: string;
  load: () => Promise<void>;
  toggle: (pageId: string, task: TaskItem) => Promise<void>;
}

/**
 * Tasks are read from saved pages: they are listed again shortly after the tree changes (a
 * save bumps the page's edit time), when the window comes back, and after `active` turns on.
 */
export function useCalendarData(active = true): CalendarData {
  const workspaceId = useAppStore((state) => state.workspace?.id ?? "");
  const pages = useAppStore((state) => state.pages);
  const today = useToday();
  const [tasks, setTasks] = useState<PageTasks[] | null>(null);
  const [taskError, setTaskError] = useState("");
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    if (!workspaceId) return;
    try {
      setTasks(list(await api.listTasks(workspaceId)));
      setTaskError("");
    } catch (err) {
      setTaskError(errorMessage(err));
    }
  }, [workspaceId]);

  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(() => void load(), tasks === null ? 0 : 700);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, pages, active]);
  useEffect(() => {
    if (!active) return;
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [load, active]);

  const notes = useMemo(() => dailyNotesByDay(pages), [pages]);
  const due = useMemo(() => tasksByDay(tasks ?? []), [tasks]);
  const overdueDays = useMemo(() => new Set([...due.keys()].filter((day) => daysUntil(day, today) < 0)), [due, today]);
  const locked = useMemo(() => new Set(pages.filter((page) => isPageReadOnly(page.data)).map((page) => page.id)), [pages]);

  const toggle = useCallback(
    async (pageId: string, task: TaskItem) => {
      const key = taskKey(pageId, task.blockId);
      if (!workspaceId || busy || locked.has(pageId) || !tasks) return;
      setBusy(key);
      const before = tasks;
      setTasks(withTaskChecked(tasks, pageId, task.blockId, !task.checked));
      try {
        const result = await toggleTask(workspaceId, pageId, task);
        if (result === "failed") setTasks(before);
        if (result !== "done") void load();
      } catch (err) {
        setTasks(before);
        useAppStore.getState().notify(`Could not update the task: ${errorMessage(err)}`, "error");
        void load();
      } finally {
        setBusy("");
      }
    },
    [workspaceId, busy, locked, tasks, load],
  );

  return { pages, today, tasks, taskError, notes, due, overdueDays, locked, busy, load, toggle };
}

interface DayAgendaProps {
  data: CalendarData;
  day: Date;
  /** Show another day (a day name in "Next 7 days"). */
  onSelect: (day: Date) => void;
  /** Called before the agenda opens a page, so a dialog can close first. */
  onLeave?: () => void;
  /** How many pages to list under "Worked on". */
  pageLimit?: number;
}

/** The picked day: its note, what is overdue and due, the next days, and the pages worked on. */
export function DayAgenda({ data, day, onSelect, onLeave, pageLimit = 6 }: DayAgendaProps) {
  const selectPage = useAppStore((state) => state.selectPage);
  const openDailyNoteFor = useAppStore((state) => state.openDailyNoteFor);
  const { pages, today, tasks, taskError, notes, due, busy, locked, load, toggle } = data;

  const key = dayKey(day);
  const isToday = sameDay(day, today);
  const isPast = !isToday && day < today;
  const note = notes.get(key);
  const dayTasks = due.get(key) ?? [];
  const overdue = useMemo(() => (isToday ? overdueTasks(due, today) : []), [due, today, isToday]);
  const upcoming = useMemo(() => (isToday ? upcomingDays(due, today, 7) : []), [due, today, isToday]);
  const noteIds = useMemo(() => new Set([...notes.values()].map((page) => page.id)), [notes]);
  const started = useMemo(() => pagesCreatedOn(pages, day, noteIds, pageLimit), [pages, day, noteIds, pageLimit]);
  const edited = useMemo(() => pagesEditedOn(pages, day, noteIds, pageLimit), [pages, day, noteIds, pageLimit]);

  const heading = useMemo(() => agendaHeading(day, today), [day, today]);
  const openPage = (pageId: string, blockId?: string) => {
    onLeave?.();
    void openPageAtBlock(selectPage, pageId, blockId);
  };
  const openNote = () => {
    onLeave?.();
    void openDailyNoteFor(day);
  };
  const rowProps = { today, busy, locked, onToggle: toggle, onOpen: openPage };

  return (
    <section className="calendar-agenda" aria-label={dayTitle(day, today)}>
      <div className="calendar-agenda-head">
        <h3>{heading.name}</h3>
        <span>{heading.date}</span>
      </div>

      <button type="button" className={`calendar-agenda-note${note ? "" : " is-new"}`} onClick={openNote}>
        <NotebookPen size={14} aria-hidden="true" />
        <span>{note ? "Open daily note" : "Create daily note"}</span>
        <ChevronRight size={13} aria-hidden="true" className="calendar-agenda-note-chevron" />
      </button>

      {isPast ? null : <QuickAdd day={day} today={today} onAdded={() => void load()} />}

      {taskError ? <p className="calendar-empty">Could not read tasks: {taskError}</p> : null}

      {overdue.length ? (
        <AgendaSection title="Overdue" count={overdue.length} tone="late">
          {overdue.map((item) => (
            <AgendaTask key={taskKey(item.page.id, item.task.blockId)} item={item} showDue {...rowProps} />
          ))}
        </AgendaSection>
      ) : null}

      <AgendaSection title={isToday ? "Due today" : "Due"} count={dayTasks.length}>
        {tasks === null && !taskError ? (
          <p className="calendar-empty">
            <LoaderCircle size={12} className="spin" aria-hidden="true" /> Reading tasks…
          </p>
        ) : dayTasks.length ? (
          dayTasks.map((item) => <AgendaTask key={taskKey(item.page.id, item.task.blockId)} item={item} {...rowProps} />)
        ) : (
          <p className="calendar-empty">{isPast ? "Nothing was due." : "Nothing due. Add one above, or write a date in any task with @ — @tomorrow, @fri."}</p>
        )}
      </AgendaSection>

      {upcoming.length ? (
        <AgendaSection title="Next 7 days" count={upcoming.reduce((sum, next) => sum + next.tasks.length, 0)}>
          {upcoming.map((next) => (
            <div key={next.key} className="calendar-agenda-day">
              <button type="button" className="calendar-agenda-day-name" onClick={() => onSelect(next.day)}>
                {relativeDayName(next.day, today)}
              </button>
              {next.tasks.map((item) => (
                <AgendaTask key={taskKey(item.page.id, item.task.blockId)} item={item} {...rowProps} />
              ))}
            </div>
          ))}
        </AgendaSection>
      ) : null}

      {started.total || edited.total ? (
        <AgendaSection title={isToday ? "Worked on today" : "Worked on"} count={started.total + edited.total}>
          <PageRows pages={started.pages} more={started.total - started.pages.length} badge="New" onOpen={openPage} />
          <PageRows pages={edited.pages} more={edited.total - edited.pages.length} onOpen={openPage} />
        </AgendaSection>
      ) : null}
    </section>
  );
}

/** "Today" over "Wednesday, December 9"; a farther day is "Sunday" over "January 10, 2027". */
function agendaHeading(day: Date, today: Date): { name: string; date: string } {
  const relative = relativeDayName(day, today);
  if (/^(today|tomorrow|yesterday)$/i.test(relative)) return { name: relative, date: dayTitle(day, today) };
  const options: Intl.DateTimeFormatOptions = { month: "long", day: "numeric" };
  if (day.getFullYear() !== today.getFullYear()) options.year = "numeric";
  return { name: day.toLocaleDateString(undefined, { weekday: "long" }), date: day.toLocaleDateString(undefined, options) };
}

function AgendaSection({ title, count, tone, children }: { title: string; count: number; tone?: "late"; children: React.ReactNode }) {
  return (
    <div className={`calendar-agenda-section${tone ? ` is-${tone}` : ""}`}>
      <h4 className="calendar-section-title">
        {title}
        {count ? <span className="calendar-section-count">{count}</span> : null}
      </h4>
      <ul className="calendar-agenda-list">{children}</ul>
    </div>
  );
}

interface AgendaTaskProps {
  item: DayTask;
  today: Date;
  busy: string;
  locked: ReadonlySet<string>;
  showDue?: boolean;
  onToggle: (pageId: string, task: TaskItem) => void;
  onOpen: (pageId: string, blockId?: string) => void;
}

function AgendaTask({ item, today, busy, locked, showDue, onToggle, onOpen }: AgendaTaskProps) {
  const { page, task } = item;
  const name = task.text || "Untitled task";
  const isLocked = locked.has(page.id);
  // The day is the section's heading, so the written date is left out of the line.
  const shown = taskTitle(task.text);
  const due = showDue ? findTaskDate(task.text)?.date ?? "" : "";
  return (
    <li className={`tasks-item calendar-agenda-task${task.checked ? " is-done" : ""}`}>
      <input
        type="checkbox"
        checked={task.checked}
        disabled={Boolean(busy) || isLocked}
        data-locked={isLocked ? "" : undefined}
        title={isLocked ? "Unlock the page to tick this task" : undefined}
        aria-label={isLocked ? `“${name}” is on a locked page.` : task.checked ? `Mark “${name}” as not done` : `Mark “${name}” as done`}
        onChange={() => onToggle(page.id, task)}
      />
      <button type="button" className="tasks-item-text" onClick={() => onOpen(page.id, task.blockId)} title="Open at this task">
        {shown || task.text || <span className="muted">Empty task</span>}
        <span className="tasks-item-meta">
          {due ? (
            <span className="task-due is-overdue" aria-label={dueDescription(due, today)}>
              {dueLabel(due, today)}
            </span>
          ) : null}
          <span className="tasks-item-page">
            <PageIcon value={page.icon ?? ""} size={11} fallback={<KindIcon page={page as PageMeta} size={11} />} />
            {page.title || "Untitled"}
          </span>
        </span>
      </button>
    </li>
  );
}

function PageRows({ pages, more, badge, onOpen }: { pages: PageMeta[]; more: number; badge?: string; onOpen: (id: string) => void }) {
  return (
    <>
      {pages.map((page) => (
        <li key={page.id}>
          <button type="button" className="calendar-list-item calendar-agenda-page" onClick={() => onOpen(page.id)}>
            <span className="calendar-list-icon">
              <PageIcon value={page.icon ?? ""} size={14} fallback={<KindIcon page={page} size={14} />} />
            </span>
            <span className="calendar-list-text">{page.title || "Untitled"}</span>
            {badge ? <span className="calendar-agenda-badge">{badge}</span> : null}
          </button>
        </li>
      ))}
      {more > 0 ? <li className="calendar-more">and {more} more</li> : null}
    </>
  );
}

/**
 * Adds a task due on the picked day to today's daily note (creating the note when needed),
 * so the day's plan can be written without leaving the calendar.
 */
function QuickAdd({ day, today, onAdded }: { day: Date; today: Date; onAdded: () => void }) {
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const name = relativeDayName(day, today);
  // "today" / "tomorrow" read as words mid-sentence; dates keep their capitals.
  const label = /^(today|tomorrow|yesterday)$/i.test(name) ? name.toLowerCase() : name;

  async function submit() {
    const value = text.trim();
    if (!value || saving) return;
    const store = useAppStore.getState();
    if (!store.workspace) return;
    setSaving(true);
    try {
      // Write the day into the task as the @ menu would: a typed "@fri" wins over the picked
      // day, and a date already written out is kept as it is.
      const dated = quickTaskText(value, day, (key) => formatDue(key, undefined));
      const blocks = captureBlocks(dated, true);
      const note = await store.ensureDailyNote(new Date(), false);
      if (!note) return;
      const current = useAppStore.getState().pages.find((page) => page.id === note.id) ?? note;
      if (isPageReadOnly(current.data)) {
        store.notify(`“${current.title}” is locked. Unlock it to add tasks.`, "error");
        return;
      }
      const updated = await useAppStore.getState().appendBlocksToPage(note.id, JSON.stringify(blocks));
      if (!updated) return;
      setText("");
      onAdded();
    } finally {
      setSaving(false);
      // Clearing the box removes the add button; keep focus in the box for the next task.
      requestAnimationFrame(() => input.current?.focus());
    }
  }

  return (
    <form
      className="calendar-quick-add"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <Plus size={13} aria-hidden="true" className="calendar-quick-add-icon" />
      <input
        ref={input}
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder={`Add a task for ${label}`}
        aria-label={`Add a task due ${label}`}
        readOnly={saving}
        aria-busy={saving || undefined}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            // Clear the box first; a second Escape reaches the dialog and closes it.
            if (!text) return;
            event.stopPropagation();
            setText("");
            event.currentTarget.blur();
          }
        }}
      />
      {text.trim() ? (
        <button type="submit" className="icon-button" aria-label="Add task" title="Add to today's daily note" disabled={saving}>
          {saving ? <LoaderCircle size={13} className="spin" /> : <CornerDownLeft size={13} />}
        </button>
      ) : null}
    </form>
  );
}
