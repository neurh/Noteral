import { useEffect, useMemo, useState } from "react";
import { LayoutTemplate, MoreHorizontal, X } from "lucide-react";
import { useAppStore } from "../store";
import { editorBridge } from "../lib/editorBridge";
import { popups } from "../lib/popups";
import { selectPageStructure } from "../lib/pageSelectors";
import { isTemplate, templatePages } from "../lib/templates";
import { PageIcon } from "./PageIcon";

/** Chips shown before the rest go under "More…". */
export const STARTER_CHIPS = 4;
const FADE_MS = 120;

// Dismissed for the rest of the session, per page.
const dismissed = new Set<string>();

/** Test hook. */
export function resetPageStarterForTests() {
  dismissed.clear();
}

interface PageStarterProps {
  pageId: string;
  /** The page has nothing in it yet (one empty paragraph). */
  blank: boolean;
  readOnly: boolean;
}

/**
 * Under the title of an empty page: "Start with" and a few templates. Picking
 * one fills this page with the template (one undoable edit) and puts the cursor
 * in it. Fades out once the page has content.
 */
export function PageStarter({ pageId, blank, readOnly }: PageStarterProps) {
  const pages = useAppStore(selectPageStructure);
  const applyTemplate = useAppStore((state) => state.applyTemplate);
  const [hidden, setHidden] = useState(() => dismissed.has(pageId));
  const [busy, setBusy] = useState(false);
  const page = useMemo(() => pages.find((item) => item.id === pageId), [pages, pageId]);
  const templates = useMemo(() => (page && !isTemplate(pages, page) ? templatePages(pages) : []), [pages, page]);
  const wanted = blank && !readOnly && !hidden && templates.length > 0 && page?.kind === "page";
  // Stay mounted for the fade when the page stops being blank.
  const [shown, setShown] = useState(wanted);
  useEffect(() => {
    if (wanted) {
      setShown(true);
      return;
    }
    const timer = setTimeout(() => setShown(false), FADE_MS);
    return () => clearTimeout(timer);
  }, [wanted]);

  useEffect(() => setHidden(dismissed.has(pageId)), [pageId]);

  if (!shown || !templates.length) return null;

  const apply = async (templateId: string) => {
    if (busy) return;
    setBusy(true);
    try {
      if (!(await applyTemplate(templateId, pageId))) return;
      const handle = editorBridge.get(pageId);
      const first = handle?.getBlocks?.()[0];
      if (first && handle?.select) handle.select(first.id, { placement: "end" });
      else handle?.focus();
    } finally {
      setBusy(false);
    }
  };

  const chips = templates.slice(0, STARTER_CHIPS);
  const rest = templates.slice(STARTER_CHIPS);

  return (
    <div className={`page-starter${wanted ? "" : " is-leaving"}`} role="group" aria-label="Start with a template" aria-busy={busy || undefined}>
      <span className="page-starter-label">Start with</span>
      <ul className="page-starter-chips">
        {chips.map((template) => (
          <li key={template.id}>
            <button type="button" className="page-starter-chip" disabled={busy || !wanted} title={`Fill this page from “${template.title || "Untitled"}”`} onClick={() => void apply(template.id)}>
              <PageIcon value={template.icon} size={13} fallback={<LayoutTemplate size={13} aria-hidden="true" />} />
              <span>{template.title || "Untitled"}</span>
            </button>
          </li>
        ))}
        {rest.length ? (
          <li>
            <button
              type="button"
              className="page-starter-chip is-more"
              disabled={busy || !wanted}
              aria-haspopup="menu"
              onClick={(event) =>
                void popups.menuAt(
                  event.currentTarget,
                  rest.map((template) => ({ id: template.id, label: template.title || "Untitled", icon: template.icon || "layout-template", run: () => void apply(template.id) })),
                  { placement: "bottom-start" },
                )
              }
            >
              <MoreHorizontal size={13} aria-hidden="true" />
              <span>More…</span>
            </button>
          </li>
        ) : null}
      </ul>
      <button
        type="button"
        className="icon-button page-starter-dismiss"
        aria-label="Hide templates for this page"
        title="Hide"
        onClick={() => {
          dismissed.add(pageId);
          setHidden(true);
        }}
      >
        <X size={13} aria-hidden="true" />
      </button>
    </div>
  );
}
