import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, CircleCheck, NotebookPen } from "lucide-react";
import { api, errorMessage, list, type PageTasks } from "../lib/api";
import {
  addMonths,
  dailyNotesByDay,
  dayKey,
  dayLabel,
  dayTitle,
  firstDayOfWeek,
  monthGrid,
  monthTitle,
  moveSelection,
  pagesCreatedOn,
  sameDay,
  startOfMonth,
  tasksByDay,
  weekdayNames,
} from "../lib/calendar";
import { openPageAtBlock } from "../lib/mentions";
import { useAppStore } from "../store";
import { KindIcon } from "./KindIcon";
import { Modal } from "./Modal";
import { PageIcon } from "./PageIcon";
import "../styles/calendar.css";

/**
 * A month of days: which have a daily note, which have open tasks due. Picking a day shows
 * its note, the tasks due then and the pages started that day; Enter (or a double click)
 * opens the day's note, creating it in the Journal folder when it does not exist yet.
 */
export function CalendarDialog() {
  const open = useAppStore((state) => state.overlay === "calendar");
  const setOverlay = useAppStore((state) => state.setOverlay);
  const workspaceId = useAppStore((state) => state.workspace?.id ?? "");
  const pages = useAppStore((state) => state.pages);
  const selectPage = useAppStore((state) => state.selectPage);
  const openDailyNoteFor = useAppStore((state) => state.openDailyNoteFor);
  const [today, setToday] = useState(() => new Date());
  const [selected, setSelected] = useState(() => new Date());
  const [month, setMonth] = useState(() => startOfMonth(new Date()));
  const [tasks, setTasks] = useState<PageTasks[]>([]);
  const [taskError, setTaskError] = useState("");
  const grid = useRef<HTMLDivElement>(null);
  const focusSelected = useRef(false);

  const weekStart = useMemo(() => firstDayOfWeek(), []);
  const weekdays = useMemo(() => weekdayNames(weekStart), [weekStart]);
  const weeks = useMemo(() => monthGrid(month, weekStart), [month, weekStart]);
  const notes = useMemo(() => dailyNotesByDay(pages), [pages]);
  const due = useMemo(() => tasksByDay(tasks), [tasks]);

  const load = useCallback(async () => {
    if (!workspaceId) return;
    try {
      await useAppStore.getState().saveAll();
      setTasks(list(await api.listTasks(workspaceId)));
      setTaskError("");
    } catch (err) {
      setTaskError(errorMessage(err));
    }
  }, [workspaceId]);

  useEffect(() => {
    if (!open) return;
    const now = new Date();
    setToday(now);
    setSelected(now);
    setMonth(startOfMonth(now));
    // Focus today once the reset above has rendered (the effect below still sees the old day).
    const frame = requestAnimationFrame(() => grid.current?.querySelector<HTMLButtonElement>(`[data-day="${dayKey(now)}"]`)?.focus());
    void load();
    return () => cancelAnimationFrame(frame);
  }, [open, load]);

  // Keep keyboard focus on the selected day as the keyboard moves it.
  useEffect(() => {
    if (!open || !focusSelected.current) return;
    focusSelected.current = false;
    grid.current?.querySelector<HTMLButtonElement>(`[data-day="${dayKey(selected)}"]`)?.focus();
  }, [open, selected, month]);

  function select(day: Date, focus = false) {
    setSelected(day);
    if (day.getMonth() !== month.getMonth() || day.getFullYear() !== month.getFullYear()) setMonth(startOfMonth(day));
    focusSelected.current = focus;
  }

  function showMonth(step: number) {
    const next = addMonths(month, step);
    setMonth(next);
    // Keep the same day of the month selected so the panel follows what is on screen.
    setSelected(addMonths(selected, step));
  }

  function openDay(day: Date) {
    setOverlay(null);
    void openDailyNoteFor(day);
  }

  function openAt(pageId: string, blockId?: string) {
    setOverlay(null);
    void openPageAtBlock(selectPage, pageId, blockId);
  }

  function onGridKey(event: React.KeyboardEvent) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      openDay(selected);
      return;
    }
    const next = moveSelection(selected, event.key, weekStart);
    if (!next) return;
    event.preventDefault();
    select(next, true);
  }

  const key = dayKey(selected);
  const note = notes.get(key);
  const dayTasks = due.get(key) ?? [];
  const noteIds = useMemo(() => new Set([...notes.values()].map((page) => page.id)), [notes]);
  const created = useMemo(() => pagesCreatedOn(pages, selected, noteIds), [pages, selected, noteIds]);
  const monthNotes = weeks.flat().filter((day) => day.getMonth() === month.getMonth() && notes.has(dayKey(day))).length;
  const summary = `${monthNotes} daily ${monthNotes === 1 ? "note" : "notes"} in ${month.toLocaleDateString(undefined, { month: "long" })}`;

  return (
    <Modal open={open} title="Calendar" subtitle={summary} onClose={() => setOverlay(null)} width="large" bodyClassName="calendar-body">
      <div className="calendar-layout">
        <section className="calendar-month" aria-label={monthTitle(month)}>
          <div className="calendar-month-head">
            <h3 className="calendar-month-title" aria-live="polite">{monthTitle(month)}</h3>
            <div className="calendar-month-nav">
              <button type="button" className="text-button" onClick={() => select(new Date(), true)} disabled={sameDay(selected, today)}>
                Today
              </button>
              <button type="button" className="icon-button" onClick={() => showMonth(-1)} aria-label="Previous month" title="Previous month (Page Up)">
                <ChevronLeft size={16} />
              </button>
              <button type="button" className="icon-button" onClick={() => showMonth(1)} aria-label="Next month" title="Next month (Page Down)">
                <ChevronRight size={16} />
              </button>
            </div>
          </div>
          <div className="calendar-grid" role="grid" aria-label={monthTitle(month)} ref={grid} onKeyDown={onGridKey}>
            <div className="calendar-row calendar-weekdays" role="row">
              {weekdays.map((name) => (
                <span key={name} role="columnheader" className="calendar-weekday">
                  {name}
                </span>
              ))}
            </div>
            {weeks.map((week) => (
              <div className="calendar-row" role="row" key={dayKey(week[0])}>
                {week.map((day) => {
                  const id = dayKey(day);
                  const isSelected = sameDay(day, selected);
                  const hasNote = notes.has(id);
                  const count = due.get(id)?.length ?? 0;
                  const outside = day.getMonth() !== month.getMonth();
                  const classes = ["calendar-day", outside && "is-outside", sameDay(day, today) && "is-today", isSelected && "is-selected", hasNote && "has-note", count && "has-tasks"];
                  return (
                    <span role="gridcell" aria-selected={isSelected} key={id}>
                      <button
                        type="button"
                        data-day={id}
                        className={classes.filter(Boolean).join(" ")}
                        tabIndex={isSelected ? 0 : -1}
                        aria-label={dayLabel(day, today, hasNote, count)}
                        onClick={() => select(day)}
                        onDoubleClick={() => openDay(day)}
                      >
                        <span className="calendar-day-number">{day.getDate()}</span>
                        <span className="calendar-day-marks" aria-hidden="true">
                          {hasNote ? <span className="calendar-note-dot" /> : null}
                          {count ? <span className="calendar-task-count">{count}</span> : null}
                        </span>
                      </button>
                    </span>
                  );
                })}
              </div>
            ))}
          </div>
          <p className="calendar-legend">
            <span><span className="calendar-note-dot" aria-hidden="true" /> Daily note</span>
            <span><span className="calendar-task-count" aria-hidden="true">2</span> Open tasks due</span>
          </p>
        </section>

        <section className="calendar-day-panel" aria-label={dayTitle(selected, today)}>
          <h3 className="calendar-day-title">{dayTitle(selected, today)}</h3>
          <button type="button" className={note ? "secondary-button calendar-note-button" : "primary-button calendar-note-button"} onClick={() => openDay(selected)}>
            <NotebookPen size={15} aria-hidden="true" />
            {note ? "Open daily note" : "Create daily note"}
          </button>

          <h4 className="calendar-section-title">
            Due{dayTasks.length ? <span className="calendar-section-count">{dayTasks.length}</span> : null}
          </h4>
          {taskError ? (
            <p className="calendar-empty">Could not read tasks: {taskError}</p>
          ) : dayTasks.length ? (
            <ul className="calendar-list">
              {dayTasks.map(({ page, task }) => (
                <li key={`${page.id}:${task.blockId}`}>
                  <button type="button" className="calendar-list-item" onClick={() => openAt(page.id, task.blockId)} title="Open at this task">
                    <CircleCheck size={14} aria-hidden="true" className="calendar-list-icon" />
                    <span className="calendar-list-text">
                      {task.text || "Empty task"}
                      <span className="calendar-list-meta">{page.title || "Untitled"}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="calendar-empty">Nothing due. Add a date to a task with @ — @tomorrow, @fri — and it shows up here.</p>
          )}

          <h4 className="calendar-section-title">
            Started this day{created.total ? <span className="calendar-section-count">{created.total}</span> : null}
          </h4>
          {created.pages.length ? (
            <ul className="calendar-list">
              {created.pages.map((page) => (
                <li key={page.id}>
                  <button type="button" className="calendar-list-item" onClick={() => openAt(page.id)}>
                    <span className="calendar-list-icon">
                      <PageIcon value={page.icon ?? ""} size={14} fallback={<KindIcon page={page} size={14} />} />
                    </span>
                    <span className="calendar-list-text">{page.title || "Untitled"}</span>
                  </button>
                </li>
              ))}
              {created.total > created.pages.length ? <li className="calendar-more">and {created.total - created.pages.length} more</li> : null}
            </ul>
          ) : (
            <p className="calendar-empty">No pages were started this day.</p>
          )}
        </section>
      </div>
    </Modal>
  );
}
