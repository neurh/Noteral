import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, NotebookPen, X } from "lucide-react";
import {
  addMonths,
  dayKey,
  dayLabel,
  firstDayOfWeek,
  monthGrid,
  moveSelection,
  sameDay,
  startOfMonth,
  taskTitle,
  weekdayNames,
} from "../lib/calendar";
import { daysUntil } from "../lib/taskDates";
import { useAppStore } from "../store";
import { DayAgenda, useCalendarData } from "./CalendarAgenda";
import { Modal } from "./Modal";
import "../styles/calendar.css";

/** Heights in a day cell (see .calendar-view-day): padding, the number row, a chip, "+N more". */
const CELL_CHROME = 6 + 6 + 22 + 4;
const CHIP_HEIGHT = 19;
const MORE_HEIGHT = 16;

/**
 * The Calendar view: a full month where each day shows its daily note and the open tasks due
 * then, beside the picked day's agenda (the same one as the Calendar tab, so tasks can be
 * ticked and added here). Enter or a double click opens the day's note, creating it in the
 * Journal folder when it does not exist yet.
 */
export function CalendarDialog() {
  const open = useAppStore((state) => state.overlay === "calendar");
  const setOverlay = useAppStore((state) => state.setOverlay);
  const openDailyNoteFor = useAppStore((state) => state.openDailyNoteFor);
  const data = useCalendarData(open);
  const { today, notes, due, overdueDays, load } = data;
  const [selected, setSelected] = useState(() => new Date());
  const [month, setMonth] = useState(() => startOfMonth(new Date()));
  const grid = useRef<HTMLDivElement>(null);
  // Focus the picked day after it renders; on open, after the dialog has placed its own focus.
  const focusSelected = useRef<false | "now" | "open">(false);

  const weekStart = useMemo(() => firstDayOfWeek(), []);
  const weekdays = useMemo(() => weekdayNames(weekStart), [weekStart]);
  const weekdaysNarrow = useMemo(() => weekdayNames(weekStart, undefined, "narrow"), [weekStart]);
  const weeks = useMemo(() => monthGrid(month, weekStart), [month, weekStart]);
  const rowHeight = useRowHeight(grid, open, weeks.length);
  // As many chips as the cell has room for; when some are left out, one slot says "+N more".
  const chipRoom = Math.max(0, Math.floor((rowHeight - CELL_CHROME) / CHIP_HEIGHT));
  const chipsFor = (count: number) => (count <= chipRoom ? count : Math.max(0, Math.floor((rowHeight - CELL_CHROME - MORE_HEIGHT) / CHIP_HEIGHT)));

  // Each time the view opens: start on today, and read tasks from freshly saved pages.
  useEffect(() => {
    if (!open) return;
    const now = new Date();
    setSelected(now);
    setMonth(startOfMonth(now));
    focusSelected.current = "open";
    void useAppStore
      .getState()
      .saveAll()
      .then(() => load());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open || !focusSelected.current) return;
    const delay = focusSelected.current === "open" ? 60 : 0;
    const timer = window.setTimeout(() => {
      focusSelected.current = false;
      grid.current?.querySelector<HTMLButtonElement>(`[data-day="${dayKey(selected)}"]`)?.focus();
    }, delay);
    return () => window.clearTimeout(timer);
  }, [open, selected, month]);

  const stats = useMemo(() => {
    let noteCount = 0;
    let dueCount = 0;
    for (const key of notes.keys()) if (key.startsWith(monthPrefix(month))) noteCount += 1;
    for (const [key, tasks] of due) if (key.startsWith(monthPrefix(month))) dueCount += tasks.length;
    let late = 0;
    for (const key of overdueDays) late += due.get(key)?.length ?? 0;
    return { noteCount, dueCount, late };
  }, [notes, due, overdueDays, month]);

  if (!open) return null;

  function select(day: Date, focus = false) {
    setSelected(day);
    if (day.getMonth() !== month.getMonth() || day.getFullYear() !== month.getFullYear()) setMonth(startOfMonth(day));
    focusSelected.current = focus ? "now" : false;
  }

  function showMonth(step: number) {
    setMonth(addMonths(month, step));
    setSelected(addMonths(selected, step));
  }

  function openDay(day: Date) {
    setOverlay(null);
    void openDailyNoteFor(day);
  }

  function onGridKey(event: React.KeyboardEvent) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      openDay(selected);
      return;
    }
    if (event.key === "t" || event.key === "T") {
      event.preventDefault();
      select(new Date(), true);
      return;
    }
    const next = moveSelection(selected, event.key, weekStart);
    if (!next) return;
    event.preventDefault();
    select(next, true);
  }

  const showingToday = month.getMonth() === today.getMonth() && month.getFullYear() === today.getFullYear() && sameDay(selected, today);
  const monthName = month.toLocaleDateString(undefined, { month: "long" });
  const year = month.getFullYear();

  return (
    <Modal open title="Calendar" onClose={() => setOverlay(null)} width="large" className="calendar-modal" bodyClassName="calendar-view-body" bare>
      <div className="calendar-view">
        <div className="calendar-view-main">
          <header className="calendar-view-head">
            <div className="calendar-view-heading">
              <h2 className="calendar-view-title" aria-live="polite">
                {monthName} <span>{year}</span>
              </h2>
              <p className="calendar-view-stats">
                <span>
                  <strong>{stats.noteCount}</strong> daily {stats.noteCount === 1 ? "note" : "notes"}
                </span>
                <span>
                  <strong>{stats.dueCount}</strong> {stats.dueCount === 1 ? "task" : "tasks"} due
                </span>
                {stats.late ? (
                  <span className="is-late">
                    <strong>{stats.late}</strong> overdue
                  </span>
                ) : null}
              </p>
            </div>
            <div className="calendar-view-nav">
              <button type="button" className="secondary-button calendar-view-today" onClick={() => select(new Date(), true)} disabled={showingToday} title="Go to today (T)">
                Today
              </button>
              <div className="calendar-view-step">
                <button type="button" className="icon-button" onClick={() => showMonth(-1)} aria-label="Previous month" title="Previous month (Page Up)">
                  <ChevronLeft size={16} />
                </button>
                <button type="button" className="icon-button" onClick={() => showMonth(1)} aria-label="Next month" title="Next month (Page Down)">
                  <ChevronRight size={16} />
                </button>
              </div>
            </div>
          </header>

          <div className="calendar-view-grid" role="grid" aria-label={`${monthName} ${year}`} ref={grid} onKeyDown={onGridKey} style={{ gridTemplateRows: `auto repeat(${weeks.length}, minmax(0, 1fr))` }}>
            <div className="calendar-view-row calendar-view-weekdays" role="row">
              {weekdays.map((name, index) => (
                <span key={index} role="columnheader" className="calendar-view-weekday" aria-label={name}>
                  <span className="calendar-view-weekday-long">{name}</span>
                  <span className="calendar-view-weekday-narrow" aria-hidden="true">
                    {weekdaysNarrow[index]}
                  </span>
                </span>
              ))}
            </div>
            {weeks.map((week) => (
              <div className="calendar-view-row" role="row" key={dayKey(week[0])}>
                {week.map((day) => {
                  const id = dayKey(day);
                  const isSelected = sameDay(day, selected);
                  const hasNote = notes.has(id);
                  const tasks = due.get(id) ?? [];
                  const shownChips = chipsFor(tasks.length);
                  const late = overdueDays.has(id);
                  const label = dayLabel(day, today, hasNote, tasks.length);
                  const weekend = day.getDay() === 0 || day.getDay() === 6;
                  const classes = [
                    "calendar-view-day",
                    day.getMonth() !== month.getMonth() && "is-outside",
                    sameDay(day, today) && "is-today",
                    isSelected && "is-selected",
                    weekend && "is-weekend",
                    daysUntil(id, today) < 0 && "is-past",
                  ];
                  return (
                    <span role="gridcell" aria-selected={isSelected} key={id} className="calendar-view-cell">
                      <button
                        type="button"
                        data-day={id}
                        className={classes.filter(Boolean).join(" ")}
                        tabIndex={isSelected ? 0 : -1}
                        aria-label={label}
                        onClick={() => select(day)}
                        onDoubleClick={() => openDay(day)}
                      >
                        <span className="calendar-view-day-top">
                          <span className="calendar-view-day-number">{day.getDate()}</span>
                          {hasNote ? (
                            <span className="calendar-view-note" title="Has a daily note">
                              <NotebookPen size={12} aria-hidden="true" />
                            </span>
                          ) : null}
                        </span>
                        {tasks.length && rowHeight ? (
                          <span className="calendar-view-chips" aria-hidden="true">
                            {tasks.slice(0, shownChips).map((item) => (
                              <span key={`${item.page.id}:${item.task.blockId}`} className={`calendar-view-chip${late ? " is-late" : ""}`}>
                                {taskTitle(item.task.text) || "Untitled task"}
                              </span>
                            ))}
                            {tasks.length > shownChips ? (
                              <span className="calendar-view-chip-more">{shownChips ? `+${tasks.length - shownChips} more` : `${tasks.length} ${tasks.length === 1 ? "task" : "tasks"}`}</span>
                            ) : null}
                          </span>
                        ) : null}
                        {tasks.length ? (
                          <span className={`calendar-view-count${late ? " is-late" : ""}`} aria-hidden="true">
                            {tasks.length}
                          </span>
                        ) : null}
                      </button>
                    </span>
                  );
                })}
              </div>
            ))}
          </div>

          <p className="calendar-view-hint">
            <kbd>←</kbd>
            <kbd>→</kbd> move · <kbd>Enter</kbd> open the day’s note · <kbd>T</kbd> today
          </p>
        </div>

        <aside className="calendar-view-side">
          <button type="button" className="icon-button calendar-view-close" onClick={() => setOverlay(null)} aria-label="Close calendar" title="Close (Esc)">
            <X size={16} />
          </button>
          <div className="calendar-view-side-scroll">
            <DayAgenda data={data} day={selected} onSelect={(day) => select(day, true)} onLeave={() => setOverlay(null)} pageLimit={8} />
          </div>
        </aside>
      </div>
    </Modal>
  );
}

/** The height of one week row of the grid, followed as the dialog resizes. */
function useRowHeight(grid: React.RefObject<HTMLDivElement | null>, active: boolean, rows: number): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const element = grid.current;
    if (!active || !element) return;
    const measure = () => {
      const cell = element.querySelector<HTMLElement>(".calendar-view-row:not(.calendar-view-weekdays)");
      setHeight(cell ? cell.getBoundingClientRect().height : 0);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [grid, active, rows]);
  return height;
}

/** "2026-12-" — the day keys of a month start with it. */
function monthPrefix(month: Date): string {
  return dayKey(month).slice(0, 8);
}
