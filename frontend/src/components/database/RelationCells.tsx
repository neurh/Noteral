/**
 * Cells for relations, rollups and buttons: linked-page chips, the relation
 * picker, rollup results and the button that runs its actions.
 */
import { ArrowUpRight, Check, FileText, Loader2, Plus, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { useShallow } from "zustand/react/shallow";
import { useAppStore } from "../../store";
import {
  TITLE_ID,
  cellValue,
  dateEnd,
  dateStart,
  formatDate,
  formatNumber,
  normalizeUrl,
  parseRowValues,
  relationIds,
  relationTitles,
  rowsOf,
  serializeRowValues,
  templateIdsOf,
  type DatabaseRow,
  type RowValues,
  type Property,
} from "../../lib/database";
import { applySetActions, describeAction, fillTemplate } from "../../lib/databaseButtons";
import { isPercentRollup, rollupItems } from "../../lib/databaseRelations";
import { displayStyle } from "../../lib/numberDisplay";
import { openMarkdownLink } from "../../lib/links";
import { openRowIn } from "../../lib/rowPeek";
import { PageIcon } from "../PageIcon";
import { CheckboxMark, NumberValue } from "./CellMarks";
import { OptionChip } from "./parts";
import { Popover } from "./Popover";
import { databaseTitle, livePage, storedSchemaOf, syncRelations } from "./relationData";
import type { DatabaseApi } from "./useDatabase";
import { pageFromState } from "../../lib/pageSelectors";

function stop(event: MouseEvent) {
  event.stopPropagation();
}

/** A linked page: icon and title; clicking opens it in a peek. */
export function PageChip({ pageId, siblings, compact }: { pageId: string; siblings?: string[]; compact?: boolean }) {
  const page = useAppStore((state) => pageFromState(state, pageId));
  if (!page) return null;
  const title = page.title.trim() || "Untitled";
  return (
    <button
      type="button"
      className={`db-page-chip ${compact ? "is-compact" : ""}`}
      title={`Open ${title}`}
      onMouseDown={stop}
      onClick={(event) => {
        event.stopPropagation();
        void openRowIn("side", pageId, siblings);
      }}
    >
      <PageIcon value={page.icon} size={13} className="db-page-chip-icon" fallback={<FileText size={13} className="db-page-chip-icon" aria-hidden />} />
      <span className="db-page-chip-title">{title}</span>
    </button>
  );
}

export function RelationValue({ property, row, compact }: { property: Property; row: DatabaseRow; compact?: boolean }) {
  const ids = relationIds(cellValue(row, property));
  if (!ids.length) return null;
  return (
    <span className={`db-chips db-page-chips ${compact ? "is-compact" : ""}`}>
      {ids.map((id) => (
        <PageChip key={id} pageId={id} siblings={ids} compact={compact} />
      ))}
      {/* In single-line table cells the chips get clipped: this keeps the total visible. */}
      {ids.length > 1 ? (
        <span className="db-chip-count" title={relationTitles(ids).join("\n")} aria-label={`${ids.length} linked pages`}>
          {ids.length}
        </span>
      ) : null}
    </span>
  );
}

function trimNumber(value: number): number {
  return Number.isInteger(value) ? value : Math.round(value * 100) / 100;
}

export function RollupValue({ property, row, compact }: { property: Property; row: DatabaseRow; compact?: boolean }) {
  const value = cellValue(row, property);
  const items = rollupItems(row, property.id);
  if (items) {
    if (!items.length) return null;
    const pages = items.filter((item) => item.pageId).map((item) => item.pageId!);
    return (
      <span className={`db-chips db-rollup-items ${compact ? "is-compact" : ""}`}>
        {items.map((item, index) => {
          if (item.kind === "page" && item.pageId) return <PageChip key={`${item.pageId}-${index}`} pageId={item.pageId} siblings={pages} compact={compact} />;
          if (item.kind === "option" || item.kind === "status")
            return <OptionChip key={index} option={{ id: String(index), name: item.text, color: item.color ?? "default" }} status={item.kind === "status"} />;
          if (item.kind === "checkbox") return <CheckboxMark key={index} checked={!!item.checked} label={item.text} />;
          return (
            <span key={index} className="db-rollup-text">
              {item.text}
            </span>
          );
        })}
      </span>
    );
  }
  if (value === undefined || value === null) return null;
  if (property.resultType === "date") {
    const start = dateStart(value);
    if (!start) return null;
    const end = dateEnd(value);
    return <span className="db-text is-formula">{end ? `${formatDate(start)} → ${formatDate(end)}` : formatDate(start)}</span>;
  }
  if (typeof value === "number") {
    if (displayStyle(property.display) !== "number") return <NumberValue property={property} value={value} formula />;
    // Percent calculations show to a tenth of a percent (66.7%, not 66.6667%).
    const shown = isPercentRollup(property.rollup?.function) ? Math.round(value * 1000) / 1000 : value;
    const text = !property.format || property.format === "number" ? String(trimNumber(shown)) : formatNumber(shown, property.format);
    return <span className="db-number is-formula">{text}</span>;
  }
  return <span className="db-text is-formula">{String(value)}</span>;
}

/** Runs a button's actions on its row. Edits run first (one change), then pages, links and messages; deleting comes last. */
export interface ButtonRun {
  /** Pages the button created. */
  created: string[];
  /** The row's stored values and title before the run (when it changed them). */
  before?: { values: RowValues; title: string };
  /** Whether the row went to the trash. */
  deleted: boolean;
  /** Texts of its "show a message" steps, shown once the run is done. */
  messages: string[];
}

export async function runButton(property: Property, row: DatabaseRow, db: DatabaseApi): Promise<ButtonRun> {
  const actions = property.button?.actions ?? [];
  const app = useAppStore.getState();
  const schema = db.schema;
  const result: ButtonRun = { created: [], deleted: false, messages: [] };
  const touchesRow = actions.some((action) => action.kind === "set" || (action.kind === "addPage" && action.linkHereId));
  if (touchesRow) result.before = { values: db.meta?.kind === "database" ? parseRowValues(livePage(row.id)?.data) : { ...row.values }, title: livePage(row.id)?.title ?? row.meta.title };
  const sets = actions.filter((action) => action.kind === "set");
  if (sets.length) {
    const stored = db.meta?.kind === "database" ? parseRowValues(livePage(row.id)?.data) : { ...row.values };
    const { values, title } = applySetActions(sets, row, schema, stored);
    if (sets.some((action) => action.propertyId && action.propertyId !== TITLE_ID)) db.setValues(row.id, () => values);
    if (title !== undefined) db.renameRow(row.id, title);
  }
  for (const action of actions) {
    switch (action.kind) {
      case "addPage": {
        const here = db.meta?.kind === "database" ? db.meta.id : undefined;
        const target = action.databaseId || here;
        const values = { ...(action.values ?? {}) };
        for (const [key, value] of Object.entries(values)) if (typeof value === "string") values[key] = fillTemplate(value, row, schema);
        if (action.linkPropertyId && target) values[action.linkPropertyId] = [row.id];
        const title = fillTemplate(action.text ?? "", row, schema);
        // On a plain page with no database chosen, the new page goes inside it.
        const page = await app.createItem("page", target ?? row.id, { open: false, title, data: serializeRowValues(values) });
        if (!page) break;
        result.created.push(page.id);
        const targetSchema = target ? storedSchemaOf(target) : undefined;
        if (target && targetSchema) syncRelations(target, targetSchema, page.id, {}, values);
        if (action.linkHereId) {
          const relation = schema.properties.find((p) => p.id === action.linkHereId);
          db.setValues(row.id, (current) => {
            const ids = relationIds(current[action.linkHereId!]);
            return { ...current, [action.linkHereId!]: relation?.relation?.limit === "one" ? [page.id] : [...ids, page.id] };
          });
        }
        if (action.open) void openRowIn("side", page.id);
        break;
      }
      case "openPage":
        db.openRow(row.id);
        break;
      case "openUrl": {
        const url = normalizeUrl(fillTemplate(action.text ?? "", row, schema).trim());
        if (url) openMarkdownLink(url);
        break;
      }
      case "notify": {
        const text = fillTemplate(action.text ?? "", row, schema).trim();
        if (text) result.messages.push(text);
        break;
      }
      default:
        break;
    }
  }
  if (actions.some((action) => action.kind === "delete")) {
    await app.trashPage(row.id, { quiet: true });
    result.deleted = true;
  }
  return result;
}

/** Puts things back the way they were before a button ran. */
export async function undoButton(run: ButtonRun, rowId: string, db: DatabaseApi): Promise<void> {
  const app = useAppStore.getState();
  if (run.deleted) await app.restorePage(rowId);
  for (const id of run.created) await app.trashPage(id, { quiet: true });
  if (run.before) {
    const before = run.before;
    db.setValues(rowId, () => before.values, { force: true });
    if ((livePage(rowId)?.title ?? before.title) !== before.title) db.renameRow(rowId, before.title);
  }
}

/** What a finished run says in its toast. */
function runMessage(label: string, run: ButtonRun): string {
  if (run.deleted) return `“${label}” moved the row to the trash.`;
  if (run.created.length) return `“${label}” added ${run.created.length === 1 ? "a page" : `${run.created.length} pages`}.`;
  return `“${label}” done.`;
}

export function ButtonCell({ property, row, db, compact }: { property: Property; row: DatabaseRow; db?: DatabaseApi; compact?: boolean }) {
  const config = property.button;
  const [state, setState] = useState<"idle" | "running" | "done">("idle");
  const [confirmAt, setConfirmAt] = useState<HTMLElement | null>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const label = config?.label?.trim() || property.name || "Button";
  const actions = config?.actions ?? [];
  const deletes = actions.some((action) => action.kind === "delete");

  const run = async () => {
    if (!db) return;
    if (!actions.length) {
      useAppStore.getState().notify(`“${label}” has no actions yet. Add some in its property menu.`, "info");
      return;
    }
    setState("running");
    try {
      const result = await runButton(property, row, db);
      setState("done");
      // One toast per run: its messages (or a summary), with Undo when it changed anything.
      const changed = result.deleted || result.created.length > 0 || !!result.before;
      const undo = changed ? { label: "Undo", undo: true, run: () => void undoButton(result, row.id, db) } : undefined;
      const text = result.messages.join(" · ") || (changed ? runMessage(label, result) : "");
      if (text) useAppStore.getState().notify(text, "success", undo);
      timer.current = window.setTimeout(() => setState("idle"), 1100);
    } catch (error) {
      setState("idle");
      useAppStore.getState().notify(`“${label}” failed: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  };

  return (
    <>
      <button
        type="button"
        className={`db-button-cell tone-${config?.color ?? "default"} ${compact ? "is-compact" : ""} ${state !== "idle" ? `is-${state}` : ""}`}
        disabled={!db || state === "running"}
        title={!actions.length ? "No actions yet" : db ? actions.map((action) => describeAction(action, db.schema, databaseTitle)).join(" · ") : undefined}
        onMouseDown={stop}
        onClick={(event) => {
          event.stopPropagation();
          if (config?.confirm || deletes) setConfirmAt(event.currentTarget);
          else void run();
        }}
      >
        {/* No icon, no glyph: an empty slot would push the label off center. */}
        {state === "running" ? (
          <span className="db-button-glyph" aria-hidden>
            <Loader2 size={13} className="spin" />
          </span>
        ) : state === "done" ? (
          <span className="db-button-glyph" aria-hidden>
            <Check size={13} />
          </span>
        ) : config?.icon ? (
          <PageIcon value={config.icon} size={13} className="db-button-glyph" />
        ) : null}
        <span className="db-button-label">{label}</span>
      </button>
      {confirmAt && (
        <Popover anchor={confirmAt} onClose={() => setConfirmAt(null)} width={260} className="is-panel db-button-confirm" label={`Run ${label}`}>
          <div className="db-menu-pad">
            <p className="db-confirm-title">Run “{label}”?</p>
            <ul className="db-confirm-list">
              {actions.map((action) => (
                <li key={action.id} className={action.kind === "delete" ? "is-danger" : ""}>
                  {describeAction(action, db!.schema, databaseTitle)}
                </li>
              ))}
            </ul>
            <div className="db-confirm-actions">
              <button type="button" className="secondary-button" onClick={() => setConfirmAt(null)}>
                Cancel
              </button>
              <button
                type="button"
                className={`primary-button ${deletes ? "primary-danger" : ""}`}
                autoFocus
                onClick={() => {
                  setConfirmAt(null);
                  void run();
                }}
              >
                Run
              </button>
            </div>
          </div>
        </Popover>
      )}
    </>
  );
}

/** Pages of a database the picker can link, live. */
function useTargetRows(databaseId: string | undefined): DatabaseRow[] {
  const children = useAppStore(useShallow((state) => (databaseId ? state.pages.filter((page) => page.parentId === databaseId && !page.deletedAt) : [])));
  const templates = useAppStore((state) => templateIdsOf(databaseId ? pageFromState(state, databaseId) : undefined));
  return useMemo(() => (databaseId ? rowsOf(children, databaseId, templates) : []), [children, databaseId, templates]);
}

const LIST_LIMIT = 60;

/** Search, link and unlink pages of the related database; create a page from the search text. */
export function RelationPicker({ property, row, db, onClose }: { property: Property; row: DatabaseRow; db: DatabaseApi; onClose: () => void }) {
  const targetId = property.relation?.databaseId;
  const single = property.relation?.limit === "one";
  const target = useAppStore((state) => (targetId ? [pageFromState(state, targetId)].find((page) => page?.kind === "database") : undefined));
  const rows = useTargetRows(target?.id);
  const linked = relationIds(cellValue(row, property));
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  const q = query.trim().toLowerCase();
  const candidates = useMemo(() => {
    const out = rows.filter((item) => item.id !== row.id && !linked.includes(item.id) && (!q || (item.meta.title || "Untitled").toLowerCase().includes(q)));
    // Titles that start with the query first.
    if (q) out.sort((a, b) => Number(!a.meta.title.toLowerCase().startsWith(q)) - Number(!b.meta.title.toLowerCase().startsWith(q)));
    return out.slice(0, LIST_LIMIT);
  }, [rows, row.id, linked.join(","), q]);
  const exact = !!q && rows.some((item) => item.meta.title.trim().toLowerCase() === q);
  const canCreate = !!q && !exact && !!target;
  const count = candidates.length + (canCreate ? 1 : 0);

  useEffect(() => setActive(0), [q]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(".is-active")?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const write = (ids: string[]) => db.setValue(row.id, property.id, ids.length ? ids : undefined);
  const link = (id: string) => {
    if (single) {
      write([id]);
      onClose();
      return;
    }
    write([...linked, id]);
    setQuery("");
  };
  const unlink = (id: string) => write(linked.filter((other) => other !== id));
  const create = async () => {
    if (!target || busy) return;
    setBusy(true);
    const page = await useAppStore.getState().createItem("page", target.id, { open: false, title: query.trim() });
    setBusy(false);
    if (page) link(page.id);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((index) => (count ? (index + 1) % count : 0));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((index) => (count ? (index - 1 + count) % count : 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (active < candidates.length) link(candidates[active].id);
      else if (canCreate) void create();
    } else if (event.key === "Backspace" && !query && linked.length) {
      unlink(linked[linked.length - 1]);
    }
  };

  if (!targetId || !target) {
    return (
      <div className="db-rel-picker">
        <p className="db-menu-empty">{targetId ? "The related database is gone. Pick another in the property menu." : "Choose which database this relation links to in its property menu."}</p>
      </div>
    );
  }

  return (
    <div className="db-rel-picker">
      <div className="db-rel-search">
        <input
          className="db-input"
          autoFocus
          value={query}
          placeholder={single ? "Search for a page…" : "Search or create a page…"}
          aria-label={`Search ${databaseTitle(target.id)}`}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onKeyDown}
        />
      </div>
      <div className="db-rel-scroll" ref={listRef}>
        {linked.length > 0 && (
          <>
            <div className="db-menu-label">{single ? "Linked page" : `Linked · ${linked.length}`}</div>
            {linked.map((id) => (
              <LinkedRow key={id} pageId={id} siblings={linked} onRemove={() => unlink(id)} />
            ))}
          </>
        )}
        <div className="db-menu-label db-rel-target">
          <span>{linked.length ? "Link another" : "Link a page"} in</span>
          <PageIcon value={target.icon} size={12} />
          <span className="db-rel-target-name">{databaseTitle(target.id)}</span>
        </div>
        <div role="listbox" aria-label="Pages to link">
          {candidates.map((item, index) => (
            <button
              type="button"
              role="option"
              aria-selected={index === active}
              key={item.id}
              className={`db-rel-row ${index === active ? "is-active" : ""}`}
              onMouseEnter={() => setActive(index)}
              onClick={() => link(item.id)}
            >
              <PageIcon value={item.meta.icon} size={14} className="db-rel-icon" fallback={<FileText size={14} className="db-rel-icon" aria-hidden />} />
              <span className="db-rel-title">{item.meta.title.trim() || "Untitled"}</span>
              <Plus size={13} className="db-rel-add" aria-hidden />
            </button>
          ))}
          {canCreate && (
            <button
              type="button"
              role="option"
              aria-selected={active === candidates.length}
              className={`db-rel-row is-create ${active === candidates.length ? "is-active" : ""}`}
              onMouseEnter={() => setActive(candidates.length)}
              onClick={() => void create()}
              disabled={busy}
            >
              <Plus size={14} className="db-rel-icon" aria-hidden />
              <span className="db-rel-title">
                New page <strong>“{query.trim()}”</strong>
              </span>
            </button>
          )}
          {!candidates.length && !canCreate && <p className="db-menu-empty">{rows.length ? (q ? "No pages match." : "Every page is linked.") : "No pages yet. Type a name to create one."}</p>}
        </div>
      </div>
    </div>
  );
}

function LinkedRow({ pageId, siblings, onRemove }: { pageId: string; siblings: string[]; onRemove: () => void }) {
  const page = useAppStore((state) => pageFromState(state, pageId));
  if (!page) return null;
  const title = page.title.trim() || "Untitled";
  return (
    <div className="db-rel-row is-linked">
      <PageIcon value={page.icon} size={14} className="db-rel-icon" fallback={<FileText size={14} className="db-rel-icon" aria-hidden />} />
      <span className="db-rel-title">{title}</span>
      <button type="button" className="icon-button tiny" title={`Open ${title}`} aria-label={`Open ${title}`} onClick={() => void openRowIn("side", pageId, siblings)}>
        <ArrowUpRight size={13} />
      </button>
      <button type="button" className="icon-button tiny" title="Remove link" aria-label={`Unlink ${title}`} onClick={onRemove}>
        <X size={13} />
      </button>
    </div>
  );
}
