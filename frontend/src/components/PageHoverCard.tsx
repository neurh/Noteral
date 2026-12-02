import {
  FloatingPortal,
  autoUpdate,
  flip,
  offset,
  safePolygon,
  shift,
  useDismiss,
  useFloating,
  useHover,
  useInteractions,
} from "@floating-ui/react";
import { cloneElement, useEffect, useState, type ReactElement } from "react";
import { LoaderCircle } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { errorMessage } from "../lib/api";
import { editorBridge } from "../lib/editorBridge";
import { relativeTime } from "../lib/format";
import { openMarkdownLink } from "../lib/links";
import { Markdown } from "../lib/markdownView";
import { previewMarkdown, readPageDoc } from "../lib/pagePreview";
import { kindOf, useAppStore } from "../store";
import { KindIcon } from "./KindIcon";
import { PageIcon } from "./PageIcon";
import "../styles/page-preview.css";

/** Open after resting on a link this long; leave this long to close. */
export const HOVER_OPEN_MS = 450;
const HOVER_CLOSE_MS = 120;
const FOLDER_CHILDREN = 8;

// A held mouse button means a drag-select across the chip, not a hover.
let buttonsDown = 0;
if (typeof window !== "undefined") {
  window.addEventListener("mousedown", (event) => { buttonsDown = event.buttons; }, true);
  window.addEventListener("mouseup", (event) => { buttonsDown = event.buttons; }, true);
  window.addEventListener("blur", () => { buttonsDown = 0; });
}

/** A slash, `@` or `[[` menu is open: the pointer is choosing from it. */
function suggestionMenuOpen(): boolean {
  return typeof document !== "undefined" && !!document.querySelector(".bn-suggestion-menu");
}

function titleOf(pageId: string): string {
  return useAppStore.getState().pages.find((item) => item.id === pageId)?.title ?? "";
}

/** The page's newest JSON: its live editor (unsaved edits), then the loaded copy, else a read. */
function pageDoc(workspaceId: string, pageId: string, updatedAt: string): Promise<string> {
  const live = editorBridge.get(pageId)?.getJSON();
  if (live != null) return Promise.resolve(live);
  const loaded = useAppStore.getState().documents[pageId]?.docJson;
  if (loaded != null) return Promise.resolve(loaded);
  return readPageDoc(workspaceId, pageId, updatedAt);
}

type Body = { kind: "loading" } | { kind: "ok"; markdown: string } | { kind: "error"; message: string };

function PageHoverBody({ pageId, onOpenPage }: { pageId: string; onOpenPage: () => void }) {
  const workspaceId = useAppStore((state) => state.workspace?.id ?? "");
  const page = useAppStore(
    useShallow((state) => {
      const item = state.pages.find((entry) => entry.id === pageId);
      return item ? { title: item.title, icon: item.icon, kind: item.kind, parentId: item.parentId, updatedAt: item.updatedAt, deletedAt: item.deletedAt } : null;
    }),
  );
  const crumbs = useAppStore(
    useShallow((state) => {
      const names: string[] = [];
      const seen = new Set<string>([pageId]);
      let parentId = state.pages.find((entry) => entry.id === pageId)?.parentId ?? "";
      while (parentId && !seen.has(parentId) && names.length < 6) {
        seen.add(parentId);
        const parent = state.pages.find((entry) => entry.id === parentId);
        if (!parent) break;
        names.unshift(parent.title.trim() || "Untitled");
        parentId = parent.parentId;
      }
      return names;
    }),
  );
  const kind = kindOf(page);
  const children = useAppStore(
    useShallow((state) => (kind === "folder" || kind === "database" ? state.pages.filter((entry) => entry.parentId === pageId && !entry.deletedAt).map((entry) => entry.title.trim() || "Untitled") : [])),
  );
  const [body, setBody] = useState<Body>({ kind: "loading" });
  const gone = !page || !!page.deletedAt;
  const reads = !gone && kind !== "folder" && kind !== "database";
  const updatedAt = page?.updatedAt ?? "";

  useEffect(() => {
    if (!reads || !workspaceId) return;
    let cancelled = false;
    pageDoc(workspaceId, pageId, updatedAt)
      .then((docJson) => {
        if (cancelled || useAppStore.getState().workspace?.id !== workspaceId) return;
        setBody({ kind: "ok", markdown: previewMarkdown(docJson, titleOf) });
      })
      .catch((error) => {
        if (!cancelled) setBody({ kind: "error", message: errorMessage(error) });
      });
    return () => {
      cancelled = true;
    };
  }, [reads, workspaceId, pageId, updatedAt]);

  if (gone) {
    return <p className="page-hover-note">Missing page</p>;
  }

  const title = page.title.trim() || "Untitled";
  const edited = relativeTime(page.updatedAt);
  let content;
  if (kind === "folder") {
    content = children.length ? (
      <ul className="page-hover-children">
        {children.slice(0, FOLDER_CHILDREN).map((name, index) => <li key={index}>{name}</li>)}
        {children.length > FOLDER_CHILDREN ? <li className="page-hover-more">{children.length - FOLDER_CHILDREN} more</li> : null}
      </ul>
    ) : (
      <p className="page-hover-note">Empty folder</p>
    );
  } else if (kind === "database") {
    content = <p className="page-hover-note">Collection · {children.length} {children.length === 1 ? "row" : "rows"}</p>;
  } else if (body.kind === "loading") {
    content = (
      <p className="page-hover-note" aria-busy="true">
        <LoaderCircle size={13} className="spin" aria-hidden="true" /> Loading…
      </p>
    );
  } else if (body.kind === "error") {
    content = <p className="page-hover-note">Couldn't read this page: {body.message}</p>;
  } else if (!body.markdown.trim()) {
    content = <p className="page-hover-note">Empty page</p>;
  } else {
    content = (
      <div className="page-hover-body">
        <Markdown source={body.markdown} className="page-hover-md" onLink={openMarkdownLink} />
      </div>
    );
  }

  return (
    <>
      <button type="button" className="page-hover-head" onClick={onOpenPage} title={`Open ${title}`}>
        <span className="page-hover-icon" aria-hidden="true">
          <PageIcon value={page.icon} size={16} fallback={<KindIcon page={{ kind: page.kind }} size={15} />} />
        </span>
        <span className="page-hover-titles">
          {crumbs.length ? <span className="page-hover-crumbs">{crumbs.join(" / ")}</span> : null}
          <span className="page-hover-title">{title}</span>
        </span>
      </button>
      {edited ? <p className="page-hover-meta">Edited {edited}</p> : null}
      {content}
    </>
  );
}

/**
 * A preview card for a page link: rest the mouse on the chip to read the
 * start of the page without leaving the one on screen.
 */
export function PageHoverCard({ pageId, children }: { pageId: string; children: ReactElement<Record<string, unknown>> }) {
  const [open, setOpen] = useState(false);
  const selectPage = useAppStore((state) => state.selectPage);
  const { refs, floatingStyles, context } = useFloating({
    open,
    onOpenChange: (next) => {
      if (next && (buttonsDown || suggestionMenuOpen())) return;
      setOpen(next);
    },
    placement: "bottom-start",
    middleware: [offset(6), flip({ padding: 8 }), shift({ padding: 8 })],
    whileElementsMounted: autoUpdate,
  });
  const hover = useHover(context, { delay: { open: HOVER_OPEN_MS, close: HOVER_CLOSE_MS }, handleClose: safePolygon(), mouseOnly: true });
  const dismiss = useDismiss(context, { ancestorScroll: true });
  const { getReferenceProps, getFloatingProps } = useInteractions([hover, dismiss]);

  const reference = cloneElement(children, {
    ...getReferenceProps(children.props),
    ref: refs.setReference,
  });

  return (
    <>
      {reference}
      {open ? (
        <FloatingPortal>
          <div ref={refs.setFloating} style={floatingStyles} className="page-hover-card" role="dialog" aria-label="Page preview" {...getFloatingProps()}>
            <PageHoverBody
              pageId={pageId}
              onOpenPage={() => {
                setOpen(false);
                void selectPage(pageId);
              }}
            />
          </div>
        </FloatingPortal>
      ) : null}
    </>
  );
}
