import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import type { Entry } from "../../lib/collections";
import { dailyNoteTitle, parseDailyNoteTitle } from "../../lib/dailyNotes";

// Daily notes on a month calendar: days with a note open it; any other day
// starts its note.

// Monday first (1 January 2024 was a Monday).
const WEEKDAYS = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i).toLocaleDateString(undefined, { weekday: "short" }));

export function JournalCalendar({
  entries,
  onOpen,
  onCreate,
}: {
  entries: readonly Entry[];
  onOpen: (entry: Entry) => void;
  onCreate: (day: Date) => void;
}) {
  const byDay = useMemo(() => {
    const map = new Map<string, Entry>();
    for (const entry of entries) {
      const title = entry.page?.title.trim() ?? "";
      if (parseDailyNoteTitle(title) && !map.has(title)) map.set(title, entry);
    }
    return map;
  }, [entries]);

  const today = new Date();
  const [month, setMonth] = useState(() => new Date(today.getFullYear(), today.getMonth(), 1));
  const todayKey = dailyNoteTitle(today);

  // Weeks start on Monday; six rows keep the grid from jumping between months.
  const lead = (month.getDay() + 6) % 7;
  const cells = Array.from({ length: 42 }, (_, i) => new Date(month.getFullYear(), month.getMonth(), 1 - lead + i));
  const inMonth = (day: Date) => day.getMonth() === month.getMonth();
  const monthCount = cells.filter((day) => inMonth(day) && byDay.has(dailyNoteTitle(day))).length;
  const step = (delta: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + delta, 1));

  return (
    <div className="col-calendar">
      <div className="col-calendar-head">
        <h3 className="col-calendar-title">{month.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</h3>
        <span className="col-calendar-note">{monthCount === 0 ? "No notes this month" : monthCount === 1 ? "1 note" : `${monthCount} notes`}</span>
        <span className="col-calendar-nav">
          <button type="button" className="col-icon-btn" onClick={() => step(-1)} title="Previous month">
            <ChevronLeft size={15} />
          </button>
          <button type="button" className="col-text-btn" onClick={() => setMonth(new Date(today.getFullYear(), today.getMonth(), 1))} title="Go to this month">
            Today
          </button>
          <button type="button" className="col-icon-btn" onClick={() => step(1)} title="Next month">
            <ChevronRight size={15} />
          </button>
        </span>
      </div>
      <div className="col-calendar-grid" role="grid">
        {WEEKDAYS.map((name) => (
          <span key={name} className="col-calendar-weekday" role="columnheader">
            {name}
          </span>
        ))}
        {cells.map((day) => {
          const key = dailyNoteTitle(day);
          const entry = byDay.get(key);
          const future = key > todayKey;
          const label = day.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
          return (
            <button
              key={key}
              type="button"
              role="gridcell"
              className={`col-calendar-day${inMonth(day) ? "" : " outside"}${entry ? " has-note" : ""}${key === todayKey ? " today" : ""}${future ? " future" : ""}`}
              onClick={() => (entry ? onOpen(entry) : onCreate(day))}
              title={entry ? `Open ${label}` : `Write a note for ${label}`}
            >
              <span className="col-calendar-num">{day.getDate()}</span>
              {entry ? <span className="col-calendar-dot" aria-hidden="true" /> : <Plus size={12} className="col-calendar-add" aria-hidden="true" />}
            </button>
          );
        })}
      </div>
    </div>
  );
}
