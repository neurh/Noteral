import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type SyntheticEvent } from "react";
import {
  TITLE_ID,
  cellText,
  cellValue,
  dateStart,
  isEmptyValue,
  propertyById,
  visiblePropertyIds,
  type DatabaseRow,
  type DatabaseView,
  type Property,
  type RowValues,
} from "../../lib/database";
import { CheckboxToggle } from "./CellMarks";
import { CellDisplay, CellEditor, isEditable } from "./CellValue";
import { customTypeOf } from "./CustomCell";
import { PropertyIcon } from "./parts";
import { useRowHoldApi } from "./rowHold";
import type { DatabaseApi } from "./useDatabase";

/**
 * Whether a card can edit this property in place. Computed values (formula,
 * rollup, created / edited time), buttons and custom types whose plugin is off
 * can't; clicking them opens the page like the rest of the card.
 */
export function canEditOnCard(property: Property): boolean {
  if (property.id === TITLE_ID || !isEditable(property)) return false;
  if (property.type === "custom") return !!customTypeOf(property);
  return true;
}

function hasValue(row: DatabaseRow, property: Property, values: RowValues = row.values): boolean {
  if (property.type === "checkbox") return true;
  const value = cellValue(values === row.values ? row : { ...row, values }, property);
  return !isEmptyValue(property.type === "date" ? dateStart(value) : value);
}

export interface CardLines {
  /** Visible properties with a value, in view order (checkboxes always count). */
  filled: Property[];
  /** Visible properties without one that the card can fill, as quiet slots. Read-only empties stay hidden. */
  empty: Property[];
}

/**
 * A card's property lines. `layout` is the row's values to lay the card out by
 * (the values from when an editor opened on it, so a line being filled keeps
 * its place until the editor closes); the lines still show the live values.
 */
export function cardLines(db: DatabaseApi, view: DatabaseView, row: DatabaseRow, hide?: string, layout?: RowValues): CardLines {
  const lines: CardLines = { filled: [], empty: [] };
  for (const id of visiblePropertyIds(db.schema, view)) {
    if (id === TITLE_ID || id === hide) continue;
    const property = propertyById(db.schema, id);
    if (!property) continue;
    if (hasValue(row, property, layout)) lines.filled.push(property);
    else if (canEditOnCard(property)) lines.empty.push(property);
  }
  return lines;
}

/** `cardLines` laid out by the held values while this row's editor is open. */
export function useCardLines(db: DatabaseApi, view: DatabaseView, row: DatabaseRow, hide?: string): CardLines {
  const { held } = useRowHoldApi();
  return cardLines(db, view, row, hide, held?.rowId === row.id ? held.values : undefined);
}

let closedAt = -Infinity;
/** When the last press outside any popover started (it closes open editors). */
let outsideDownAt = -Infinity;
if (typeof document !== "undefined") {
  document.addEventListener(
    "pointerdown",
    (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target?.closest(".db-popover")) outsideDownAt = performance.now();
    },
    true,
  );
}

/**
 * True right after a card editor was closed by pressing outside it. That press
 * closes the editor on pointer down; the click that follows lands on the card
 * and must not also open the page. (Esc, Enter and picks don't count.)
 */
export function cardEditorJustClosed(): boolean {
  return performance.now() - closedAt < 800;
}

const stop = (event: SyntheticEvent) => event.stopPropagation();

interface CardPropertyProps {
  db: DatabaseApi;
  row: DatabaseRow;
  property: Property;
  /** The line's element (cards stack lines in divs; lists and calendar entries run spans inline). */
  as?: "div" | "span";
  className: string;
  /** Checkboxes show their name beside the box (cards and calendar entries; lists don't). */
  checkboxName?: boolean;
  /**
   * An empty property's slot: its icon (named by the tooltip) that fills it.
   * It stays a slot while its editor is open, even once the value is set.
   */
  slot?: boolean;
  /** Narrowest width of a text editor laid over the line. */
  editorWidth?: number;
}

/**
 * One property line on a card, list row or calendar entry. Clicking (or Enter /
 * Space on) an editable value opens the table's cell editor over it instead of
 * opening the page; read-only values let the click through to the card.
 */
export function CardProperty({ db, row, property, as: Tag = "div", className, checkboxName, slot, editorWidth = 240 }: CardPropertyProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLElement | null>(null);
  const hold = useRowHoldApi();
  const holdRef = useRef(hold);
  holdRef.current = hold;
  const editable = canEditOnCard(property);

  // A line unmounted with its editor open (its row was deleted) lets the view go.
  useEffect(() => {
    if (!open) return;
    return () => holdRef.current.end(row.id);
  }, [open, row.id]);

  function start() {
    if (open) return;
    hold.begin(row.id);
    setOpen(true);
  }

  function close() {
    const now = performance.now();
    if (now - outsideDownAt < 50) closedAt = now;
    setOpen(false);
    hold.end(row.id);
    // Focus goes back to the value unless the user went somewhere else.
    requestAnimationFrame(() => {
      const focused = document.activeElement;
      if (focused && focused !== document.body && focused.isConnected) return;
      ref.current?.focus({ preventScroll: true });
    });
  }

  if (property.type === "checkbox") {
    return (
      <Tag className={className} title={property.name}>
        <CheckboxToggle checked={!!cellValue(row, property)} name={property.name} showName={checkboxName} onToggle={() => db.setValue(row.id, property.id, !cellValue(row, property))} />
      </Tag>
    );
  }

  const display = <CellDisplay property={property} row={row} compact db={db} onEdit={editable ? () => start() : undefined} />;
  if (!editable) {
    return (
      <Tag className={className} title={property.name}>
        {display}
      </Tag>
    );
  }

  const empty = !hasValue(row, property);
  const text = empty ? "" : cellText(row, property);
  const label = slot ? `Add ${property.name}` : empty ? `${property.name}: empty` : `${property.name}: ${text}`;

  /** Links and page chips inside the value edit it too; Ctrl / ⌘ / middle click still follows them. */
  function onClickCapture(event: MouseEvent<HTMLElement>) {
    const target = event.target as HTMLElement;
    if (!event.currentTarget.contains(target)) return;
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.button !== 0) return;
    if (!target.closest("a, .db-page-chip")) return;
    event.preventDefault();
    event.stopPropagation();
    start();
  }

  return (
    <Tag
      ref={(node: HTMLElement | null) => {
        ref.current = node;
      }}
      className={`${className} is-editable${open ? " is-editing" : ""}${empty ? " is-empty" : ""}${slot ? " is-slot" : ""}`}
      title={slot ? `Add ${property.name}` : property.name}
      role="button"
      tabIndex={0}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label={label}
      onClickCapture={onClickCapture}
      onClick={(event) => {
        event.stopPropagation();
        // Clicks inside the editor (portalled to the body) bubble here through React: they aren't for the line.
        if (!event.currentTarget.contains(event.target as Node)) return;
        start();
      }}
      onKeyDown={(event: KeyboardEvent<HTMLElement>) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          event.stopPropagation();
          start();
        }
      }}
    >
      {slot ? (
        <PropertyIcon property={property} size={13} />
      ) : empty ? (
        <span className="db-card-empty">
          <PropertyIcon property={property} size={12} />
          <span className="db-card-empty-name">{property.name}</span>
        </span>
      ) : (
        display
      )}
      {open && ref.current ? (
        // The editor is portalled to the body, but its React events still bubble through the card: keep them here.
        <span className="db-card-editor-host" onClick={stop} onDoubleClick={stop} onPointerDown={stop} onMouseDown={stop} onDragStart={stop} onContextMenu={stop} onKeyDown={stop}>
          <CellEditor property={property} row={row} db={db} anchor={ref.current} onClose={close} minWidth={editorWidth} />
        </span>
      ) : null}
    </Tag>
  );
}
