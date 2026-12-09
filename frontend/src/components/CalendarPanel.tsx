import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Maximize2 } from "lucide-react";
import { addMonths, dayKey, dayLabel, firstDayOfWeek, monthGrid, monthTitle, moveSelection, sameDay, startOfMonth, weekdayNames } from "../lib/calendar";
import { useAppStore } from "../store";
import { DayAgenda, useCalendarData } from "./CalendarAgenda";
import "../styles/calendar.css";

/**
 * The Calendar sidebar tab: a small month (daily notes and due tasks marked on each day) over
 * the picked day's agenda — its note, what is overdue and due, the next days, and the pages
 * started or edited then. Tasks can be ticked and added in place; the full Calendar view is
 * one click away.
 */
export function CalendarPanel() {
  const openDailyNoteFor = useAppStore((state) => state.openDailyNoteFor);
  const setOverlay = useAppStore((state) => state.setOverlay);
  const data = useCalendarData();
  const { today, notes, due, overdueDays } = data;
  const [selected, setSelected] = useState(() => new Date());
  const [month, setMonth] = useState(() => startOfMonth(new Date()));
  const grid = useRef<HTMLDivElement>(null);
  const focusSelected = useRef(false);

  const weekStart = useMemo(() => firstDayOfWeek(), []);
  const weekdays = useMemo(() => weekdayNames(weekStart, undefined, "narrow"), [weekStart]);
  const weekdayFull = useMemo(() => weekdayNames(weekStart), [weekStart]);
  const weeks = useMemo(() => monthGrid(month, weekStart), [month, weekStart]);

  // Follow the day over to tomorrow at midnight when today was selected.
  const lastToday = useRef(today);
  useEffect(() => {
    const before = lastToday.current;
    lastToday.current = today;
    if (sameDay(before, today)) return;
    setSelected((current) => (sameDay(current, before) ? today : current));
    setMonth((current) => (current.getTime() === startOfMonth(before).getTime() ? startOfMonth(today) : current));
  }, [today]);

  useEffect(() => {
    if (!focusSelected.current) return;
    focusSelected.current = false;
    grid.current?.querySelector<HTMLButtonElement>(`[data-day="${dayKey(selected)}"]`)?.focus();
  }, [selected, month]);

  function select(day: Date, focus = false) {
    setSelected(day);
    if (day.getMonth() !== month.getMonth() || day.getFullYear() !== month.getFullYear()) setMonth(startOfMonth(day));
    focusSelected.current = focus;
  }

  function showMonth(step: number) {
    setMonth(addMonths(month, step));
    setSelected(addMonths(selected, step));
  }

  function onGridKey(event: React.KeyboardEvent) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      void openDailyNoteFor(selected);
      return;
    }
    const next = moveSelection(selected, event.key, weekStart);
    if (!next) return;
    event.preventDefault();
    select(next, true);
  }

  const isToday = sameDay(selected, today);

  return (
    <div className="calendar-panel">
      <div className="calendar-panel-head">
        <button type="button" className="calendar-panel-title" onClick={() => select(new Date())} title="Go to today">
          {monthTitle(month)}
        </button>
        <div className="calendar-panel-nav">
          {!isToday || month.getMonth() !== today.getMonth() || month.getFullYear() !== today.getFullYear() ? (
            <button type="button" className="text-button calendar-panel-today" onClick={() => select(new Date(), true)}>
              Today
            </button>
          ) : null}
          <button type="button" className="icon-button" onClick={() => showMonth(-1)} aria-label="Previous month" title="Previous month">
            <ChevronLeft size={15} />
          </button>
          <button type="button" className="icon-button" onClick={() => showMonth(1)} aria-label="Next month" title="Next month">
            <ChevronRight size={15} />
          </button>
          <button type="button" className="icon-button" onClick={() => setOverlay("calendar")} aria-label="Open the Calendar view" title="Open the Calendar view">
            <Maximize2 size={13} />
          </button>
        </div>
      </div>

      <div className="calendar-panel-scroll">
        <div className="calendar-grid calendar-panel-grid" role="grid" aria-label={monthTitle(month)} ref={grid} onKeyDown={onGridKey}>
          <div className="calendar-row calendar-weekdays" role="row">
            {weekdays.map((name, index) => (
              <span key={index} role="columnheader" className="calendar-weekday" title={weekdayFull[index]} aria-label={weekdayFull[index]}>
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
                const classes = [
                  "calendar-day",
                  outside && "is-outside",
                  sameDay(day, today) && "is-today",
                  isSelected && "is-selected",
                  hasNote && "has-note",
                  count && "has-tasks",
                  overdueDays.has(id) && "is-late",
                ];
                return (
                  <span role="gridcell" aria-selected={isSelected} key={id}>
                    <button
                      type="button"
                      data-day={id}
                      className={classes.filter(Boolean).join(" ")}
                      tabIndex={isSelected ? 0 : -1}
                      aria-label={dayLabel(day, today, hasNote, count)}
                      title={dayLabel(day, today, hasNote, count)}
                      onClick={() => select(day)}
                      onDoubleClick={() => void openDailyNoteFor(day)}
                    >
                      <span className="calendar-day-number">{day.getDate()}</span>
                      <span className="calendar-day-marks" aria-hidden="true">
                        {hasNote ? <span className="calendar-note-dot" /> : null}
                        {count ? <span className="calendar-task-dot" /> : null}
                      </span>
                    </button>
                  </span>
                );
              })}
            </div>
          ))}
        </div>

        <DayAgenda data={data} day={selected} onSelect={(day) => select(day, true)} />
      </div>
    </div>
  );
}

/** The current day, refreshed each minute so the panel turns over at midnight. */
