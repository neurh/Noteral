import { Check, ChevronDown, Copy, FileText, MoreHorizontal, Pencil, Plus, Star, Trash2, Type } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import type { DatabaseView } from "../../lib/database";
import { setDefaultTemplate, viewDefaultTemplate } from "../../lib/databaseTemplates";
import { PageIcon } from "../PageIcon";
import { Popover } from "./Popover";
import type { DatabaseApi } from "./useDatabase";

export interface NewRowButtonProps {
  db: DatabaseApi;
  view: DatabaseView;
  /** The template "New" uses here ("" = empty page). */
  defaultId: string;
  /** Whether the view lives in the database's schema (and so can keep its own default). */
  ownView: boolean;
  onNew: (templateId: string) => void;
  onNewTemplate: () => void;
  onEditTemplate: (templateId: string) => void;
  onDuplicateTemplate: (templateId: string) => void;
  onDeleteTemplate: (templateId: string) => void;
}

const EMPTY = "";

function templateName(title: string) {
  return title.trim() || "Untitled";
}

/** Moves focus between a menu's items with the arrow keys, Home and End. */
function moveFocus(event: ReactKeyboardEvent<HTMLElement>, selector = "[data-menu-item]") {
  const keys = ["ArrowDown", "ArrowUp", "Home", "End"];
  if (!keys.includes(event.key)) return false;
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>(selector)].filter((item) => !item.hasAttribute("disabled"));
  if (!items.length) return false;
  event.preventDefault();
  const at = items.indexOf(document.activeElement as HTMLElement);
  let next = 0;
  if (event.key === "End") next = items.length - 1;
  else if (event.key === "ArrowDown") next = at < 0 ? 0 : (at + 1) % items.length;
  else if (event.key === "ArrowUp") next = at < 0 ? items.length - 1 : (at - 1 + items.length) % items.length;
  items[next]?.focus();
  return true;
}

/**
 * The toolbar's "New" split button: the main part adds a row from the default template
 * (or an empty one); the chevron lists the database's templates. Clicking one adds a row
 * from it; its pencil (or "…" → Edit) opens the template itself for editing.
 */
export function NewRowButton({ db, view, defaultId, ownView, onNew, onNewTemplate, onEditTemplate, onDuplicateTemplate, onDeleteTemplate }: NewRowButtonProps) {
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const chevron = useRef<HTMLButtonElement>(null);
  const templates = db.templates;
  const current = templates.find((row) => row.id === defaultId);
  const label = current ? `New ${templateName(current.meta.title)}` : "New";
  const close = (focus = true) => {
    setMenu(null);
    if (focus) chevron.current?.focus();
  };

  return (
    <div className={`db-new-split ${menu ? "is-open" : ""}`}>
      <button
        type="button"
        className="db-new"
        title={current ? `New row from "${templateName(current.meta.title)}"` : "New row"}
        aria-label={label}
        aria-keyshortcuts="Alt+ArrowDown"
        onClick={() => onNew(defaultId)}
        onKeyDown={(event) => {
          if (event.altKey && event.key === "ArrowDown") {
            event.preventDefault();
            setMenu(chevron.current);
          }
        }}
      >
        <Plus size={14} /> <span className="db-new-label">New</span>
      </button>
      <button
        ref={chevron}
        type="button"
        className="db-new db-new-more"
        aria-label="Templates"
        title="Templates"
        aria-haspopup="menu"
        aria-expanded={!!menu}
        onClick={(event) => setMenu(menu ? null : event.currentTarget)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" && !menu) {
            event.preventDefault();
            setMenu(event.currentTarget);
          }
        }}
      >
        <ChevronDown size={14} />
      </button>
      {menu ? (
        <Popover anchor={menu} onClose={() => close()} placement="bottom-end" width={280} label="Templates">
          <TemplateMenu
            db={db}
            view={view}
            defaultId={defaultId}
            ownView={ownView}
            onPick={(id) => { close(false); onNew(id); }}
            onNewTemplate={() => { close(false); onNewTemplate(); }}
            onEdit={(id) => { close(false); onEditTemplate(id); }}
            onDuplicate={onDuplicateTemplate}
            onDelete={onDeleteTemplate}
          />
        </Popover>
      ) : null}
    </div>
  );
}

interface TemplateMenuProps {
  db: DatabaseApi;
  view: DatabaseView;
  defaultId: string;
  ownView: boolean;
  onPick: (templateId: string) => void;
  onNewTemplate: () => void;
  onEdit: (templateId: string) => void;
  onDuplicate: (templateId: string) => void;
  onDelete: (templateId: string) => void;
}

function TemplateMenu({ db, view, defaultId, ownView, onPick, onNewTemplate, onEdit, onDuplicate, onDelete }: TemplateMenuProps) {
  const [options, setOptions] = useState<{ id: string; anchor: HTMLElement } | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const name = db.meta?.title.trim() || "this collection";
  const templates = db.templates;

  useLayoutEffect(() => {
    list.current?.querySelector<HTMLElement>("[data-menu-item]")?.focus();
  }, []);

  const closeOptions = () => {
    const anchor = options?.anchor;
    setOptions(null);
    if (anchor?.isConnected) anchor.focus();
  };

  const rows = [
    ...templates.map((row) => ({ id: row.id, title: templateName(row.meta.title), raw: row.meta.title, icon: row.meta.icon })),
    { id: EMPTY, title: "Empty page", raw: "", icon: "" },
  ];

  return (
    <div
      ref={list}
      className="db-menu db-template-menu"
      role="menu"
      aria-label={`Templates for ${name}`}
      onKeyDown={(event) => {
        if (moveFocus(event)) return;
        // → on a row opens its options (Edit, Rename, …), like a submenu.
        if (event.key === "ArrowRight") {
          const row = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>(".db-template-row");
          const more = row?.querySelector<HTMLButtonElement>(".db-template-more");
          if (more) {
            event.preventDefault();
            more.click();
          }
        }
      }}
    >
      <div className="db-menu-label">Templates for {name}</div>
      <div className="db-menu-scroll is-short">
        {rows.map((row) => {
          const isDefault = row.id === defaultId;
          return (
            <div key={row.id || "empty"} className={`db-template-row ${row.id ? "has-edit" : ""} ${options?.id === row.id ? "is-active" : ""}`}>
              <button
                type="button"
                role="menuitem"
                data-menu-item
                className="db-menu-item db-template-pick"
                onClick={() => onPick(row.id)}
                title={row.id ? `New row from "${row.title}"` : "New empty row"}
              >
                <span className="db-template-glyph" aria-hidden="true">
                  {row.id ? <PageIcon value={row.icon} size={14} fallback={<FileText size={14} />} /> : <FileText size={14} />}
                </span>
                <span className="db-menu-item-text">{row.title}</span>
                {isDefault ? <span className="db-template-default">Default</span> : null}
              </button>
              {row.id ? (
                <button
                  type="button"
                  className="icon-button tiny db-template-edit"
                  aria-label={`Edit template ${row.title}`}
                  title="Edit template"
                  tabIndex={-1}
                  onClick={(event) => {
                    event.stopPropagation();
                    onEdit(row.id);
                  }}
                >
                  <Pencil size={13} />
                </button>
              ) : null}
              <button
                type="button"
                className="icon-button tiny db-template-more"
                aria-label={`Options for ${row.title}`}
                aria-haspopup="menu"
                aria-expanded={options?.id === row.id}
                tabIndex={-1}
                onClick={(event) => {
                  event.stopPropagation();
                  const anchor = event.currentTarget;
                  setOptions((open) => (open?.id === row.id ? null : { id: row.id, anchor }));
                }}
              >
                <MoreHorizontal size={14} />
              </button>
            </div>
          );
        })}
      </div>
      <div className="db-menu-sep" />
      <button type="button" role="menuitem" data-menu-item className="db-menu-item" onClick={onNewTemplate}>
        <Plus size={14} /> New template
      </button>
      {options ? (
        <Popover anchor={options.anchor} onClose={closeOptions} placement="right-start" width={232} label="Template options">
          <TemplateOptions
            db={db}
            view={view}
            id={options.id}
            title={rows.find((row) => row.id === options.id)?.title ?? ""}
            rawTitle={rows.find((row) => row.id === options.id)?.raw ?? ""}
            defaultId={defaultId}
            ownView={ownView}
            onClose={closeOptions}
            onEdit={() => onEdit(options.id)}
            onDuplicate={() => { setOptions(null); onDuplicate(options.id); }}
            onDelete={() => { setOptions(null); onDelete(options.id); }}
          />
        </Popover>
      ) : null}
    </div>
  );
}

interface TemplateOptionsProps {
  db: DatabaseApi;
  view: DatabaseView;
  id: string;
  title: string;
  rawTitle: string;
  defaultId: string;
  ownView: boolean;
  onClose: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

function TemplateOptions({ db, view, id, title, rawTitle, defaultId, ownView, onClose, onEdit, onDuplicate, onDelete }: TemplateOptionsProps) {
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(rawTitle);
  const done = useRef(false);
  const menu = useRef<HTMLDivElement>(null);
  // A default naming a template that is gone means an empty page.
  const live = (choice: string | undefined) => (choice && db.templates.some((row) => row.id === choice) ? choice : EMPTY);
  const viewOwn = viewDefaultTemplate(view);
  const allViews = viewOwn === undefined && live(db.schema.defaultTemplate) === id;
  const thisView = viewOwn !== undefined && live(viewOwn) === id;

  useEffect(() => {
    if (!renaming) menu.current?.querySelector<HTMLElement>("[data-menu-item]")?.focus();
  }, [renaming]);

  const setDefault = (forView: boolean) => {
    db.updateSchema((schema) => setDefaultTemplate(schema, id, forView ? view.id : undefined));
    onClose();
  };
  const rename = () => {
    if (done.current) return;
    done.current = true;
    const clean = draft.trim();
    if (clean !== rawTitle.trim()) db.renameRow(id, clean);
    onClose();
  };

  if (renaming) {
    return (
      <div className="db-menu-pad">
        <input
          className="db-input"
          autoFocus
          value={draft}
          aria-label="Template name"
          placeholder="Template name"
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              rename();
            }
          }}
          onBlur={rename}
        />
      </div>
    );
  }

  return (
    <div ref={menu} className="db-menu" role="menu" aria-label={`Options for ${title}`} onKeyDown={(event) => {
      if (moveFocus(event)) return;
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        onClose();
      }
    }}>
      <div className="db-menu-label">Use as default</div>
      <button type="button" role="menuitemradio" aria-checked={allViews} data-menu-item className="db-menu-item" onClick={() => setDefault(false)}>
        <Star size={14} /> For all views
        {allViews ? <Check size={14} className="db-menu-check" /> : null}
      </button>
      {ownView ? (
        <button type="button" role="menuitemradio" aria-checked={thisView} data-menu-item className="db-menu-item" onClick={() => setDefault(true)}>
          <Star size={14} /> <span className="db-menu-item-text">For “{view.name || "this view"}” only</span>
          {thisView ? <Check size={14} className="db-menu-check" /> : null}
        </button>
      ) : null}
      {ownView && viewOwn !== undefined ? (
        <button
          type="button"
          role="menuitem"
          data-menu-item
          className="db-menu-item"
          title="This view stops using its own default and follows the collection's"
          onClick={() => { db.updateSchema((schema) => setDefaultTemplate(schema, null, view.id)); onClose(); }}
        >
          <Star size={14} /> <span className="db-menu-item-text">Follow the collection default</span>
        </button>
      ) : null}
      {id ? (
        <>
          <div className="db-menu-sep" />
          <button type="button" role="menuitem" data-menu-item className="db-menu-item" onClick={onEdit}>
            <Pencil size={14} /> Edit
          </button>
          <button type="button" role="menuitem" data-menu-item className="db-menu-item" onClick={() => setRenaming(true)}>
            <Type size={14} /> Rename
          </button>
          <button type="button" role="menuitem" data-menu-item className="db-menu-item" onClick={onDuplicate}>
            <Copy size={14} /> Duplicate
          </button>
          <button type="button" role="menuitem" data-menu-item className="db-menu-item danger" onClick={onDelete}>
            <Trash2 size={14} /> Delete
          </button>
        </>
      ) : null}
      {defaultId === id ? <div className="db-menu-empty db-template-hint">New rows here start from {id ? "this template" : "an empty page"}.</div> : null}
    </div>
  );
}
