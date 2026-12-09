import { useMemo, useRef, useState } from "react";
import type {
  CSSProperties,
  DragEvent as ReactDragEvent,
  PointerEvent as ReactPointerEvent,
  RefObject,
} from "react";
import { hasTabDrag, readTabDrag } from "../lib/dragTab";
import {
  paneList,
  placeLayout,
  type PaneDropZone,
  type PaneNode,
  type PaneRect,
  type SplitterPlacement,
} from "../lib/panes";
import { isVirtualTab, useAppStore } from "../store";
import { EditorStack } from "./EditorStack";
import { PageHeader } from "./PageHeader";
import { TabStrip } from "./TabStrip";

/** How close to an edge a tab has to be dropped to split instead of move. */
const EDGE_ZONE = 0.32;

/** A length along one axis: a share of the pane area plus a pixel nudge. */
function at(share: number, px = 0): string {
  const percent = `${+(share * 100).toFixed(4)}%`;
  return px ? `calc(${percent} + ${px}px)` : percent;
}

/** A pane's edge that is not the area's edge has a 1px divider on it; the pane starts past it. */
function edge(value: number): number {
  return value > 1e-6 ? 1 : 0;
}

function paneStyle(rect: PaneRect): CSSProperties {
  const left = edge(rect.x);
  const top = edge(rect.y);
  return {
    position: "absolute",
    display: "flex",
    minWidth: 0,
    minHeight: 0,
    left: at(rect.x, left),
    top: at(rect.y, top),
    width: at(rect.w, -left),
    height: at(rect.h, -top),
  };
}

const SOLO_RECT: PaneRect = { x: 0, y: 0, w: 1, h: 1 };

/**
 * The panes of the main panel. Every leaf of the layout tree is a real editor pane with its own
 * tab bar; splits lay them out in rows/columns with draggable dividers between them.
 *
 * Panes are drawn side by side as children of one element, keyed by pane id, and placed from
 * the tree (`placeLayout`) instead of being nested inside split elements. Closing the other
 * half of a split, splitting a pane or maximizing one changes the tree around a pane, and with
 * nesting React had to throw that pane away and build it again (its editor, page header, tab
 * strip and scroll position), which showed as the whole pane flashing.
 */
export function Panes() {
  const layout = useAppStore((state) => state.layout);
  const maximizedPaneId = useAppStore((state) => state.maximizedPaneId);
  const focusMode = useAppStore((state) => state.focusMode);
  const focusedPaneId = useAppStore((state) => state.focusedPaneId);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const placed = useMemo(() => placeLayout(layout), [layout]);
  // Focus mode shows the focused pane alone without touching the saved
  // maximized pane, so leaving it restores the split exactly as it was.
  const requestedSolo = maximizedPaneId || (focusMode ? focusedPaneId : "");
  const soloId = requestedSolo && placed.panes.some((item) => item.pane.id === requestedSolo) ? requestedSolo : "";

  return (
    <div className="panes-root" ref={rootRef}>
      {placed.panes.map(({ pane, rect }) => {
        // The other panes stay mounted (hidden) while one is shown alone, so they come back as
        // they were rather than being rebuilt.
        const hidden = Boolean(soloId) && pane.id !== soloId;
        const style = paneStyle(soloId ? SOLO_RECT : rect);
        if (hidden) style.display = "none";
        return (
          <div key={pane.id} className="pane-slot" style={style}>
            <PaneView pane={pane} />
          </div>
        );
      })}
      {soloId ? null : placed.splitters.map((splitter) => <Splitter key={`${splitter.splitId}:${splitter.index}`} splitter={splitter} rootRef={rootRef} />)}
    </div>
  );
}

function Splitter({ splitter, rootRef }: { splitter: SplitterPlacement; rootRef: RefObject<HTMLDivElement | null> }) {
  const resizeSplit = useAppStore((state) => state.resizeSplit);
  const resetSplit = useAppStore((state) => state.resetSplit);
  const dragging = useRef(false);
  const lastPosition = useRef(0);
  const [active, setActive] = useState(false);
  const row = splitter.dir === "row";
  const axis = row ? "clientX" : "clientY";
  const { rect } = splitter;

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragging.current = true;
    lastPosition.current = event[axis];
    setActive(true);
    document.body.classList.add("is-pane-resizing");
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return;
    const area = rootRef.current?.getBoundingClientRect();
    if (!area) return;
    // The split's size in pixels: its share of the pane area.
    const total = row ? area.width * splitter.split.w : area.height * splitter.split.h;
    if (!total) return;
    const current = event[axis];
    const delta = (current - lastPosition.current) / total;
    lastPosition.current = current;
    if (delta) resizeSplit(splitter.splitId, splitter.index, delta);
  };

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return;
    dragging.current = false;
    setActive(false);
    document.body.classList.remove("is-pane-resizing");
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const style: CSSProperties = row
    ? { position: "absolute", left: at(rect.x), top: at(rect.y, edge(rect.y)), width: 1, height: at(rect.h, -edge(rect.y)) }
    : { position: "absolute", top: at(rect.y), left: at(rect.x, edge(rect.x)), height: 1, width: at(rect.w, -edge(rect.x)) };

  return (
    <div
      className={`pane-splitter is-${splitter.dir}${active ? " is-dragging" : ""}`}
      style={style}
      role="separator"
      aria-orientation={row ? "vertical" : "horizontal"}
      title="Drag to resize · double-click to reset"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
      onDoubleClick={() => resetSplit(splitter.splitId)}
    />
  );
}

function PaneView({ pane }: { pane: PaneNode }) {
  const focused = useAppStore((state) => state.focusedPaneId === pane.id);
  const paneCount = useAppStore((state) => paneList(state.layout).length);
  const focusPane = useAppStore((state) => state.focusPane);
  const dropTabInPane = useAppStore((state) => state.dropTabInPane);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const [zone, setZone] = useState<PaneDropZone | null>(null);
  // Every pane with a page shows its own header, focused or not, so the page
  // chrome does not jump around when focus moves between panes.
  const showHeader = Boolean(pane.activeTabId) && !isVirtualTab(pane.activeTabId);

  const zoneFor = (event: ReactDragEvent): PaneDropZone => {
    const rect = bodyRef.current?.getBoundingClientRect();
    if (!rect || !rect.width || !rect.height) return "center";
    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;
    const candidates: Array<[PaneDropZone, number]> = [
      ["left", x],
      ["right", 1 - x],
      ["top", y],
      ["bottom", 1 - y],
    ];
    let best: PaneDropZone = "center";
    let bestDistance = EDGE_ZONE;
    for (const [side, distance] of candidates) {
      if (distance < bestDistance) {
        best = side;
        bestDistance = distance;
      }
    }
    return best;
  };

  const onDragOver = (event: ReactDragEvent) => {
    if (!hasTabDrag(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    setZone(zoneFor(event));
  };

  const onDragLeave = (event: ReactDragEvent) => {
    const next = event.relatedTarget as Node | null;
    if (next && event.currentTarget.contains(next)) return;
    setZone(null);
  };

  const onDrop = (event: ReactDragEvent) => {
    if (!hasTabDrag(event.dataTransfer)) return;
    event.preventDefault();
    const tabId = readTabDrag(event.dataTransfer);
    const target = zone ?? zoneFor(event);
    setZone(null);
    if (tabId) dropTabInPane(tabId, pane.id, target);
  };

  return (
    <section
      className={[
        "pane",
        focused ? "is-focused" : "",
        zone ? `drop-${zone}` : "",
      ]
        .filter(Boolean)
        .join(" ")}
      aria-label={paneCount > 1 ? "Pane" : "Editor"}
      onMouseDownCapture={() => {
        if (!focused) focusPane(pane.id);
      }}
    >
      <TabStrip pane={pane} />
      {showHeader ? <PageHeader pageId={pane.activeTabId} /> : null}
      <div
        className="pane-body"
        ref={bodyRef}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        <EditorStack pane={pane} />
        {zone ? (
          <div className={`pane-drop-hint is-${zone}`} aria-hidden="true">
            {zone === "center" ? <div className="pane-drop-center" /> : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}
