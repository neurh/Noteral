import { ChevronLeft, ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";
import { dateStart, formatDate, formatTime, parseISODate, parseTimeText, timeOf, toISODate, withTime, type DateValue } from "../../lib/database";

const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

/** Monday-first 6x7 grid of dates around `month`. */
export function monthGrid(month: Date): Date[] {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const offset = (first.getDay() + 6) % 7;
  const start = new Date(first.getFullYear(), first.getMonth(), 1 - offset);
  return Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
}

function parseTyped(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return parseISODate(trimmed) ? trimmed : null;
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : toISODate(parsed);
}

/** A stored end's time of day as it reads in the time field ("9:30 AM"), or "". */
function timeText(value: string): string {
  return formatTime(timeOf(value));
}

interface DatePickerProps {
  value: DateValue | null;
  onChange: (value: DateValue | null) => void;
  /** Offer an end date (property values); filters pick a single day. */
  allowRange?: boolean;
  /** Values carry a time of day: each end gets a time field next to its date. */
  includeTime?: boolean;
  /** Shows the "Include time" switch; flipping it changes the property for every row. */
  onIncludeTimeChange?: (on: boolean) => void;
}

export function DatePicker({ value, onChange, allowRange = true, includeTime = false, onIncludeTimeChange }: DatePickerProps) {
  const start = value?.start ?? "";
  const end = value?.end ?? "";
  const startDay = dateStart(start);
  const endDay = dateStart(end);
  const [rangeOn, setRangeOn] = useState(!!end);
  const [editingEnd, setEditingEnd] = useState(false);
  const [month, setMonth] = useState(() => parseISODate(start) ?? new Date());
  const [startText, setStartText] = useState(start ? formatDate(start) : "");
  const [endText, setEndText] = useState(end ? formatDate(end) : "");
  const [startTime, setStartTime] = useState(() => timeText(start));
  const [endTime, setEndTime] = useState(() => timeText(end));
  const days = useMemo(() => monthGrid(month), [month]);
  const today = toISODate(new Date());

  /** One end with its day replaced: keeps that end's time when times are on, drops it when off. */
  const at = (day: string, previous: string) => withTime(day, includeTime ? timeOf(previous) : "");

  function commit(next: DateValue | null) {
    setStartText(next?.start ? formatDate(next.start) : "");
    setEndText(next?.end ? formatDate(next.end) : "");
    setStartTime(timeText(next?.start ?? ""));
    setEndTime(timeText(next?.end ?? ""));
    onChange(next);
  }

  /** Whether `b` comes on or after `a`, by day then time. */
  const notBefore = (a: string, b: string) => dateStart(b) > dateStart(a) || (dateStart(b) === dateStart(a) && timeOf(b) >= timeOf(a));

  function pick(day: string) {
    if (!rangeOn) {
      commit({ start: at(day, start) });
      return;
    }
    if (editingEnd && start) {
      const nextEnd = at(day, end || start);
      const [a, b] = notBefore(start, nextEnd) ? [start, nextEnd] : [at(day, start), start];
      commit({ start: a, end: b });
      setEditingEnd(false);
    } else {
      const nextStart = at(day, start);
      commit({ start: nextStart, ...(end && notBefore(nextStart, end) ? { end } : {}) });
      setEditingEnd(true);
    }
  }

  function commitTime(which: "start" | "end", text: string) {
    const raw = which === "start" ? start : end;
    const reset = () => (which === "start" ? setStartTime(timeText(start)) : setEndTime(timeText(end)));
    const day = dateStart(raw) || (which === "end" ? startDay : "") || today;
    const typed = text.trim() ? parseTimeText(text) : "";
    if (typed === null) return reset();
    const next = withTime(day, typed);
    if (next === raw) return reset();
    if (which === "start") commit({ start: next, ...(end && notBefore(next, end) ? { end } : {}) });
    else if (start) commit({ start, ...(notBefore(start, next) ? { end: next } : { end }) });
    else reset();
  }

  const timeField = (which: "start" | "end") => {
    const text = which === "start" ? startTime : endTime;
    const set = which === "start" ? setStartTime : setEndTime;
    return (
      <input
        className="db-input db-time-input"
        value={text}
        placeholder="Time"
        aria-label={which === "start" ? "Start time" : "End time"}
        disabled={which === "end" ? !start : false}
        onFocus={() => setEditingEnd(which === "end")}
        onChange={(event) => set(event.target.value)}
        onBlur={() => commitTime(which, text)}
        onKeyDown={(event) => {
          if (event.key === "Enter") (event.currentTarget as HTMLInputElement).blur();
        }}
      />
    );
  };

  return (
    <div className="db-datepicker">
      <div className={`db-date-inputs ${rangeOn ? "is-range" : ""} ${includeTime ? "has-time" : ""}`}>
        <div className="db-date-field">
        <input
          className={`db-input ${!editingEnd ? "is-active" : ""}`}
          value={startText}
          placeholder="Start date"
          aria-label="Start date"
          onFocus={() => setEditingEnd(false)}
          onChange={(event) => setStartText(event.target.value)}
          onBlur={() => {
            const parsed = parseTyped(startText);
            if (parsed === null && startText.trim()) setStartText(start ? formatDate(start) : "");
            else if (parsed !== startDay) {
              const next = parsed ? at(parsed, start) : "";
              commit(next ? { start: next, ...(end && notBefore(next, end) ? { end } : {}) } : null);
            }
            if (parsed) setMonth(parseISODate(parsed) ?? month);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") (event.currentTarget as HTMLInputElement).blur();
          }}
        />
        {includeTime ? timeField("start") : null}
        </div>
        {rangeOn ? (
          <div className="db-date-field">
          <input
            className={`db-input ${editingEnd ? "is-active" : ""}`}
            value={endText}
            placeholder="End date"
            aria-label="End date"
            onFocus={() => setEditingEnd(true)}
            onChange={(event) => setEndText(event.target.value)}
            onBlur={() => {
              const parsed = parseTyped(endText);
              if (!start) return;
              if (parsed === null && endText.trim()) setEndText(end ? formatDate(end) : "");
              else if (parsed !== endDay) {
                const next = parsed ? at(parsed, end || start) : "";
                commit({ start, ...(next && notBefore(start, next) ? { end: next } : {}) });
              }
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") (event.currentTarget as HTMLInputElement).blur();
            }}
          />
          {includeTime ? timeField("end") : null}
          </div>
        ) : null}
      </div>
      <div className="db-cal-head">
        <span className="db-cal-month">{month.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</span>
        <button type="button" className="db-ghost" onClick={() => setMonth(new Date())}>Today</button>
        <button type="button" className="icon-button tiny" aria-label="Previous month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}>
          <ChevronLeft size={14} />
        </button>
        <button type="button" className="icon-button tiny" aria-label="Next month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}>
          <ChevronRight size={14} />
        </button>
      </div>
      <div className="db-cal-grid" role="grid">
        {WEEKDAYS.map((day) => (
          <span key={day} className="db-cal-weekday">{day}</span>
        ))}
        {days.map((date) => {
          const iso = toISODate(date);
          const selected = iso === startDay || iso === endDay;
          const inRange = !!(startDay && endDay && iso > startDay && iso < endDay);
          return (
            <button
              key={iso}
              type="button"
              className={`db-cal-day ${date.getMonth() !== month.getMonth() ? "is-outside" : ""} ${iso === today ? "is-today" : ""} ${selected ? "is-selected" : ""} ${inRange ? "is-in-range" : ""}`}
              onClick={() => pick(iso)}
              aria-label={date.toDateString()}
              aria-pressed={selected}
            >
              {date.getDate()}
            </button>
          );
        })}
      </div>
      <div className="db-menu-sep" />
      {allowRange ? (
      <label className="db-menu-item db-toggle-row">
        <span>End date</span>
        <input
          type="checkbox"
          className="db-switch"
          checked={rangeOn}
          onChange={(event) => {
            const on = event.target.checked;
            setRangeOn(on);
            setEditingEnd(on && !!start);
            if (!on && end) commit(start ? { start } : null);
          }}
        />
      </label>
      ) : null}
      {onIncludeTimeChange ? (
        <label className="db-menu-item db-toggle-row">
          <span>Include time</span>
          <input
            type="checkbox"
            className="db-switch"
            checked={includeTime}
            onChange={(event) => onIncludeTimeChange(event.target.checked)}
          />
        </label>
      ) : null}
      <button type="button" className="db-menu-item" disabled={!start} onClick={() => commit(null)}>
        Clear
      </button>
    </div>
  );
}
