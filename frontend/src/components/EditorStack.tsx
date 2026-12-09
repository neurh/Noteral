import { LoaderCircle } from "lucide-react";
import { lazy, memo, Suspense } from "react";
import { useShallow } from "zustand/react/shallow";
import { type PaneNode } from "../lib/panes";
import { isGraphTab, isHomeTab, isCollectionTab, isTerminalTab, isWebTab, useAppStore } from "../store";
import { CollectionView } from "./collections/CollectionView";
import { BrowserView } from "../browser/BrowserView";
import { GraphView } from "./graph/GraphView";
import { HomeView } from "./HomeView";
import { PageView } from "./PageView";
import { CanvasView } from "./canvas/CanvasView";

// Kept mounted while hidden, so they must not re-render when something else changes.
const StackedBrowser = memo(BrowserView);
const StackedGraph = memo(GraphView);
// xterm and its renderer load with the first terminal tab, not at startup.
const StackedTerminal = memo(lazy(() => import("../terminal/TerminalView")));

interface EditorStackProps {
  pane: PaneNode;
}

/**
 * The stacked editors of one pane. Only the pane's active tab is visible; the
 * other tabs stay mounted so their editor state (scroll, cursor, bounds) is
 * preserved while switching.
 */
export function EditorStack({ pane }: EditorStackProps) {
  // Only this pane's documents: saving a page in another pane (dirty → saving →
  // saved, every autosave) must not re-render this stack.
  const documents = useAppStore(useShallow((state) => pane.tabs.map((tabId) => state.documents[tabId])));

  return (
    <div className="editor-stack">
      {pane.tabs.map((tabId, index) => {
        if (isHomeTab(tabId)) {
          return pane.activeTabId === tabId ? <HomeView key={tabId} tabId={tabId} /> : null;
        }
        if (isGraphTab(tabId)) {
          // Stays mounted, like the browser, so the layout, camera and search survive a tab switch.
          return <StackedGraph key={tabId} paneId={pane.id} active={pane.activeTabId === tabId} />;
        }
        if (isCollectionTab(tabId)) {
          return pane.activeTabId === tabId ? <CollectionView key={tabId} tabId={tabId} /> : null;
        }
        if (isTerminalTab(tabId)) {
          // Terminals stay mounted so the screen and the connection survive a tab switch.
          return (
            <Suspense key={tabId} fallback={null}>
              <StackedTerminal tabId={tabId} active={pane.activeTabId === tabId} />
            </Suspense>
          );
        }
        if (isWebTab(tabId)) {
          // Browser tabs stay mounted so a live page keeps its state between switches.
          return <StackedBrowser key={tabId} tabId={tabId} active={pane.activeTabId === tabId} />;
        }
        const page = documents[index];
        if (!page) {
          const active = pane.activeTabId === tabId;
          return (
            <div
              key={tabId}
              className={`page-pane page-loading${active ? " active" : ""}`}
              aria-hidden={!active}
            >
              <LoaderCircle size={20} className="spin" />
              <span>Opening page…</span>
            </div>
          );
        }
        if (page.kind === "canvas") {
          return <CanvasView key={`${page.id}:${page.loadVersion}`} page={page} active={pane.activeTabId === tabId} />;
        }
        return (
          <PageView
            key={`${page.id}:${page.loadVersion}`}
            page={page}
            active={pane.activeTabId === tabId}
          />
        );
      })}
    </div>
  );
}
