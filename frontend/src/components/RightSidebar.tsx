import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { Blocks, ChevronRight, Copy, ExternalLink, Heading1, Heading2, Heading3, Heading4, Heading5, Heading6, Link2, List, MessagesSquare, RefreshCw, SlidersHorizontal, Waypoints } from "lucide-react";
import { AssistantPanel } from "../assistant/AssistantPanel";
import { BlocksPanel } from "./BlocksPanel";
import { LinksPanel } from "./LinksPanel";
import { api, errorMessage } from "../lib/api";
import { editorBridge } from "../lib/editorBridge";
import { formatDate } from "../lib/format";
import { useSidebarMotion } from "../lib/sidebarMotion";
import { confirmDiscard, kindOf, useAppStore } from "../store";
import { PagePropertiesSection, RowPropertiesSection } from "./PropertiesPanel";
import { pluginRuntime } from "../plugins/runtime";
import { Markdown } from "../lib/markdownView";
import { openMarkdownLink } from "../lib/links";
import { BUILTIN_SIDEBAR_TAB_INFO, useContributions } from "../lib/contributions";
import type { SidebarTabContribution } from "../lib/contributions";
import { useCustomizations } from "../lib/customizations";
import { LEFT_SIDEBAR_TABS, availableTabs, resolveSidebar } from "../lib/sidebarLayout";
import { LeftTabBody, isLeftTab, leftTabMeta } from "./LeftSidebarTabs";
import { SidebarStack, type SidebarTabMeta } from "./SidebarStack";
import { LocalGraph } from "./graph";
import { PageIcon } from "./PageIcon";
import { ViewFrame } from "./ViewFrame";
import { pageFromState, selectActiveKind } from "../lib/pageSelectors";

const BUILTIN_ICONS: Record<string, typeof List> = { outline: List, blocks: Blocks, graph: Waypoints, backlinks: Link2, info: SlidersHorizontal, assistant: MessagesSquare };

function tabMeta(key: string, contributed: Map<string, SidebarTabContribution>): SidebarTabMeta {
  if (isLeftTab(key)) return leftTabMeta(key);
  const builtin = BUILTIN_SIDEBAR_TAB_INFO[key];
  if (builtin) {
    const Icon = BUILTIN_ICONS[key] ?? List;
    return { key, title: builtin.title, icon: <Icon size={15} /> };
  }
  const tab = contributed.get(key);
  const title = tab?.title ?? key;
  const letter = <span className="right-tab-letter" aria-hidden="true">{title.trim().charAt(0).toUpperCase() || "?"}</span>;
  return { key, title, owner: tab?.owner.name, icon: <PageIcon value={tab?.icon ?? ""} size={15} fallback={letter} /> };
}

/** Whether a built-in inspector tab exists for the open item's kind ("" when nothing is open). */
export function tabExistsFor(key: string, kind: string): boolean {
  if (key === "graph") return kind === "page";
  if (key === "blocks") return kind === "page" || kind === "canvas";
  if (key === "outline" || key === "backlinks") return kind !== "canvas";
  return true;
}

/**
 * Every tab either sidebar can show (page tabs, inspector tabs, plugin tabs), with titles,
 * icons and bodies. Both sidebars use it, so any tab can be moved or shown on either side.
 */
export function useSidebarCatalog() {
  const snapshot = useContributions();
  const contributed = useMemo(() => new Map(snapshot.sidebarTabs.map((tab) => [tab.key, tab])), [snapshot.sidebarTabs]);
  // The Blocks and Graph tabs only exist while a page (something with an editor) is open. A
  // canvas has its own Blocks tab (the cards it can add) and no Outline or Links tabs.
  const kind = useAppStore(selectActiveKind);
  const available = useMemo(
    () => [...LEFT_SIDEBAR_TABS, ...availableTabs(snapshot.sidebarTabs.map((tab) => tab.key)).filter((key) => tabExistsFor(key, kind))],
    [snapshot.sidebarTabs, kind],
  );
  const meta = useCallback((key: string) => tabMeta(key, contributed), [contributed]);
  const renderBody = useCallback((key: string) => <TabBody tabKey={key} contribution={contributed.get(key)} />, [contributed]);
  return { available, meta, renderBody };
}

export function RightSidebar() {
  const open = useAppStore((state) => state.settings.rightOpen);
  const width = useAppStore((state) => state.settings.rightWidth);
  const focused = useAppStore((state) => state.rightTab);
  const focusSeq = useAppStore((state) => state.rightTabSeq);
  const setFocused = useAppStore((state) => state.setRightTab);
  const updateSettings = useAppStore((state) => state.updateSettings);
  const persistSettings = useAppStore((state) => state.persistSettingsNow);
  const doc = useCustomizations();
  const resizing = useRef<{ x: number; width: number } | null>(null);
  const asideRef = useRef<HTMLElement | null>(null);

  const { available, meta, renderBody } = useSidebarCatalog();
  const assistant = useMemo(() => resolveSidebar(doc.sidebar, available, "right").some((group) => group.active === "assistant"), [doc.sidebar, available]);

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      const start = resizing.current;
      if (!start) return;
      updateSettings({ rightWidth: Math.max(240, Math.min(900, start.width + start.x - event.clientX)) }, false);
    };
    const onUp = () => {
      if (!resizing.current) return;
      resizing.current = null;
      document.body.classList.remove("resizing");
      void persistSettings();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    window.addEventListener("blur", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("blur", onUp);
    };
  }, [updateSettings, persistSettings]);

  const shown = useSidebarMotion(open, asideRef, "right");

  if (!shown) return null;

  return (
    <aside className={`right-sidebar${assistant ? " is-assistant" : ""}`} ref={asideRef} style={{ width }} aria-label="Inspector">
      <div
        className="resize-handle resize-handle-right"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize inspector"
        title="Drag to resize inspector"
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          // Keep the pointer while it crosses an embedded frame (custom views, plugin panels).
          try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* not capturable */ }
          resizing.current = { x: event.clientX, width: asideRef.current?.getBoundingClientRect().width ?? width };
          document.body.classList.add("resizing");
        }}
      />
      <SidebarStack
        side="right"
        available={available}
        layout={doc.sidebar}
        meta={meta}
        renderBody={renderBody}
        focused={focused}
        focusSeq={focusSeq}
        onFocus={setFocused}
        contentClassName="right-content"
        label="Inspector"
      />
    </aside>
  );
}

function TabBody({ tabKey, contribution }: { tabKey: string; contribution?: SidebarTabContribution }) {
  if (isLeftTab(tabKey)) return <LeftTabBody tabKey={tabKey} />;
  if (tabKey === "assistant") return <AssistantPanel />;
  if (tabKey === "blocks") return <BlocksPanel />;
  if (tabKey === "graph") return <GraphPanel />;
  if (BUILTIN_SIDEBAR_TAB_INFO[tabKey]) return <BuiltinPanel tab={tabKey} />;
  if (!contribution) return <div className="empty-hint small"><p>This tab is not available right now.</p></div>;
  const { view, owner } = contribution;
  if (view.html) {
    return (
      <ViewFrame
        surface="sidebar"
        key={contribution.key}
        viewKey={contribution.key}
        html={view.html}
        owner={owner}
        permissions={contribution.permissions}
        fill
        className="sidebar-view-frame"
        title={contribution.title}
      />
    );
  }
  return (
    <div className="sidebar-markdown-tab">
      <div className="sidebar-section-heading"><span>{contribution.title}</span></div>
      <div className="plugin-panel">
        <Markdown source={view.markdown ?? ""} className="plugin-panel-body" onLink={openMarkdownLink} />
        {view.actions?.length && owner.kind === "plugin" ? (
          <div className="plugin-panel-actions">
            {view.actions.map((action) => (
              <button key={action.id} type="button" className="secondary-button" onClick={() => pluginRuntime.panelAction(owner.id, contribution.id, action.id)}>
                {action.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

const HEADING_ICONS = [Heading1, Heading2, Heading3, Heading4, Heading5, Heading6];

function OutlineIcon({ level, toggle }: { level: number; toggle?: boolean }) {
  const Icon = HEADING_ICONS[Math.min(Math.max(level, 1), 6) - 1];
  return (
    <span className={`outline-icon ${toggle ? "is-toggle" : ""}`} aria-hidden="true">
      <Icon size={14} strokeWidth={2} />
      {toggle ? <ChevronRight className="outline-toggle" size={9} strokeWidth={3} /> : null}
    </span>
  );
}

const KIND_LABELS: Record<string, string> = { page: "Page", database: "Collection", folder: "Folder", custom: "Custom page" };

export function BuiltinPanel({ tab }: { tab: string }) {
  const outline = useAppStore((state) => state.outline);
  const readingId = useAppStore((state) => (state.activeHeading?.pageId === state.activePageId ? state.activeHeading.id : ""));
  const setActiveHeading = useAppStore((state) => state.setActiveHeading);
  const outlineList = useRef<HTMLElement>(null);
  const outlineMarker = useRef<HTMLSpanElement>(null);
  // The page whose heading the marker shows, "" while it is hidden.
  const markerPage = useRef("");
  // While the outline itself is being scrolled, leave its scroll position alone.
  const outlineScrolledAt = useRef(0);
  const backlinks = useAppStore((state) => state.backlinks);
  const activeId = useAppStore((state) => state.activePageId);
  const page = useAppStore((state) => state.documents[state.activePageId]);
  const workspace = useAppStore((state) => state.workspace);
  const liveWords = useAppStore((state) => state.liveWordCount);
  const liveBlocks = useAppStore((state) => state.liveBlockCount);
  const notify = useAppStore((state) => state.notify);
  const kindOfPage = page?.kind || "page";
  const parentIsDatabase = useAppStore((state) => kindOf(pageFromState(state, page?.parentId)) === "database");
  // Indent from the outline's shallowest heading, so a page of H2s starts flush.
  const topLevel = outline.reduce((min, item) => Math.min(min, Math.min(item.level, 4)), 4);
  const readMinutes = Math.max(1, Math.round(liveWords / 230));

  async function copyId(id: string) {
    try {
      await navigator.clipboard.writeText(id);
      notify("Page ID copied.", "success");
    } catch (error) {
      notify(errorMessage(error), "error");
    }
  }

  async function exportPage(kind: "json" | "markdown") {
    if (!workspace || !activeId) return;
    try {
      const result = kind === "json" ? await api.exportJson(workspace.id, activeId) : await api.exportMarkdown(workspace.id, activeId);
      if (result) notify(`Exported to ${result.path}`, "success");
    } catch (error) {
      notify(errorMessage(error), "error");
    }
  }

  useEffect(() => {
    if (!readingId || Date.now() - outlineScrolledAt.current < 800) return;
    const list = outlineList.current;
    const item = list ? [...list.querySelectorAll<HTMLElement>("[data-outline-id]")].find((element) => element.dataset.outlineId === readingId) : undefined;
    item?.scrollIntoView?.({ block: "nearest" });
  }, [readingId]);

  // One marker slides from heading to heading as the page is read, instead of
  // the highlight jumping between rows. On another page, or after no heading,
  // it appears in place rather than sliding in from the last spot.
  useLayoutEffect(() => {
    const list = outlineList.current;
    const marker = outlineMarker.current;
    if (!list || !marker) {
      markerPage.current = "";
      return;
    }
    const item = readingId ? [...list.querySelectorAll<HTMLElement>("[data-outline-id]")].find((element) => element.dataset.outlineId === readingId) : undefined;
    if (!item) {
      marker.classList.remove("is-shown");
      markerPage.current = "";
      return;
    }
    const pageId = page?.id ?? "";
    const slide = markerPage.current === pageId;
    if (!slide) marker.classList.add("is-placing");
    marker.style.transform = `translateY(${item.offsetTop}px)`;
    marker.style.height = `${item.offsetHeight}px`;
    marker.classList.add("is-shown");
    if (!slide) {
      void marker.offsetWidth;
      marker.classList.remove("is-placing");
    }
    markerPage.current = pageId;
  }, [readingId, outline, page?.id, tab]);

  if (!page) return <div className="empty-hint small"><p>Open a page to see its details.</p></div>;
  return (
    <>
      {page && tab === "outline" ? (
        <div className="outline-panel">
          <div className="sidebar-section-heading"><span>On this page</span></div>
          {outline.length === 0 ? (
            <div className="empty-hint small"><p>Add headings and they will appear here.</p></div>
          ) : (
            <nav aria-label="Page outline" className="outline-list" ref={outlineList} onWheel={() => (outlineScrolledAt.current = Date.now())} onTouchMove={() => (outlineScrolledAt.current = Date.now())}>
              <span className="outline-marker" ref={outlineMarker} aria-hidden="true" />
              {outline.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`outline-item${item.id === readingId ? " is-current" : ""}`}
                  aria-current={item.id === readingId ? "location" : undefined}
                  data-outline-id={item.id}
                  style={{ paddingLeft: 6 + (Math.min(item.level, 4) - topLevel) * 14 }}
                  data-level={item.level}
                  onClick={() => {
                    setActiveHeading(page.id, item.id, true);
                    editorBridge.get(page.id)?.scrollToBlock(item.id);
                  }}
                  title={`${item.toggle ? "Toggle heading" : "Heading"} ${item.level}: ${item.text}`}
                >
                  <OutlineIcon level={item.level} toggle={item.toggle} />
                  <span className="outline-text">{item.text}</span>
                </button>
              ))}
            </nav>
          )}
        </div>
      ) : null}
      {page && tab === "backlinks" ? <LinksPanel pageId={page.id} backlinks={backlinks} /> : null}
      {page && tab === "info" ? (
        <div className="info-panel">
          {kindOfPage === "page" ? (
            <>
              <div className="sidebar-section-heading"><span>Properties</span></div>
              {parentIsDatabase ? <RowPropertiesSection databaseId={page.parentId} rowId={page.id} /> : <PagePropertiesSection pageId={page.id} />}
            </>
          ) : null}
          <div className="sidebar-section-heading"><span>Info</span></div>
          <div className="info-stats">
            <div className="info-stat"><strong>{liveWords.toLocaleString()}</strong><span>{liveWords === 1 ? "word" : "words"}</span></div>
            <div className="info-stat"><strong>{liveBlocks.toLocaleString()}</strong><span>{liveBlocks === 1 ? "block" : "blocks"}</span></div>
            <div className="info-stat"><strong>{readMinutes}</strong><span>min read</span></div>
          </div>
          <dl className="info-list">
            <div><dt>Created</dt><dd title={page.createdAt}>{formatDate(page.createdAt)}</dd></div>
            <div><dt>Updated</dt><dd title={page.updatedAt}>{formatDate(page.updatedAt)}</dd></div>
            <div><dt>Type</dt><dd>{KIND_LABELS[kindOfPage] ?? kindOfPage}</dd></div>
            <div><dt>Workspace</dt><dd>{workspace?.name ?? "—"}</dd></div>
            <div>
              <dt>Page ID</dt>
              <dd className="info-id">
                <span className="mono" title={page.id}>{page.id}</span>
                <button type="button" className="info-copy" onClick={() => void copyId(page.id)} title="Copy page ID" aria-label="Copy page ID">
                  <Copy size={12} />
                </button>
              </dd>
            </div>
          </dl>
          <div className="info-actions">
            <button type="button" className="secondary-button" onClick={() => void exportPage("markdown")}><ExternalLink size={14} /> Markdown</button>
            <button type="button" className="secondary-button" onClick={() => void exportPage("json")}><ExternalLink size={14} /> JSON</button>
            <button type="button" className="secondary-button" onClick={() => void (async () => { if (await confirmDiscard(page.id)) void useAppStore.getState().reloadPage(page.id); })()} title="Reload from disk"><RefreshCw size={14} /> Reload</button>
          </div>
        </div>
      ) : null}
    </>
  );
}

function GraphPanel() {
  const pageId = useAppStore((state) => state.activePageId);
  if (!pageId) return <div className="empty-hint small"><p>Open a page to see its links.</p></div>;
  return (
    <div className="graph-panel">
      <LocalGraph pageId={pageId} fill />
    </div>
  );
}
