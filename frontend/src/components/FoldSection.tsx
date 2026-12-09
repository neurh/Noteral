import { useState } from "react";
import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";

const COLLAPSED_KEY = "noteral.plugins.collapsedSections";

function readCollapsed(): Set<string> {
  try {
    const raw = window.localStorage.getItem(COLLAPSED_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : []);
  } catch {
    return new Set();
  }
}

/** Sections fold the same way on every plugin's page, and stay folded across visits. */
const collapsedSections = readCollapsed();

interface FoldSectionProps {
  id: string;
  icon?: ReactNode;
  title: ReactNode;
  /** A short note beside the title, such as a count. */
  note?: ReactNode;
  /** Buttons on the right of the header; clicking them doesn't fold the section. */
  actions?: ReactNode;
  defaultCollapsed?: boolean;
  children: ReactNode;
}

export function FoldSection({ id, icon, title, note, actions, defaultCollapsed = false, children }: FoldSectionProps) {
  const [open, setOpen] = useState(() => (collapsedSections.has(id) ? false : collapsedSections.has(`+${id}`) ? true : !defaultCollapsed));
  const toggle = () => {
    const next = !open;
    setOpen(next);
    collapsedSections.delete(id);
    collapsedSections.delete(`+${id}`);
    if (next === defaultCollapsed) collapsedSections.add(next ? `+${id}` : id);
    try {
      window.localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...collapsedSections]));
    } catch {
      // Folding still works for this session.
    }
  };
  const bodyId = `ps-section-${id}`;
  return (
    <section className={`ps-section ps-fold${open ? " is-open" : ""}`}>
      <div className="ps-fold-head">
        <h4 className="ps-fold-title">
          <button type="button" className="ps-fold-toggle" aria-expanded={open} aria-controls={bodyId} onClick={toggle}>
            <ChevronRight size={13} className="ps-fold-chevron" aria-hidden="true" />
            {icon}
            <span className="ps-fold-label">{title}</span>
            {note ? <span className="ps-fold-note">{note}</span> : null}
          </button>
        </h4>
        {actions ? <div className="ps-fold-actions">{actions}</div> : null}
      </div>
      {open ? <div className="ps-fold-body" id={bodyId}>{children}</div> : null}
    </section>
  );
}
