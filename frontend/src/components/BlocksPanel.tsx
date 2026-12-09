/**
 * The Blocks sidebar tab: every block the slash menu offers, grouped and
 * searchable. Click adds one at the cursor; drag one into the page to drop it
 * between blocks (BlockDropZone shows where). While a canvas is open it lists
 * what the canvas can add instead (canvasPalette): click adds one in the middle
 * of the view, drag one onto the board to drop it there.
 */
import { useEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent } from "react";
import { GripVertical, Search, X } from "lucide-react";
import { BLOCK_MENU_MIME, editorBridge, type BlockMenuEntry } from "../lib/editorBridge";
import { useContributions } from "../lib/contributions";
import { useAppStore } from "../store";
import { selectActiveKind } from "../lib/pageSelectors";
import { CANVAS_PALETTE_MIME, canvasHost } from "./canvas/canvasBridge";
import { canvasPaletteItems } from "./canvas/canvasPalette";
import { templateEntries, useUserTemplates } from "./canvas/canvasUserTemplates";

function matches(entry: BlockMenuEntry, query: string): boolean {
  if (!query) return true;
  const haystack = [entry.title, entry.subtext ?? "", entry.group, ...(entry.aliases ?? [])].join(" ").toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => haystack.includes(word));
}

function useBlockEntries(pageId: string): BlockMenuEntry[] {
  const { blockTypes } = useContributions();
  const [version, setVersion] = useState(0);
  useEffect(() => editorBridge.onHandlesChange((id) => id === pageId && setVersion((value) => value + 1)), [pageId]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => editorBridge.get(pageId)?.blockMenu?.() ?? [], [pageId, version, blockTypes]);
}

export function BlocksPanel() {
  const pageId = useAppStore((state) => state.activePageId);
  const onCanvas = useAppStore((state) => selectActiveKind(state) === "canvas");
  return onCanvas ? <CanvasBlocksPanel pageId={pageId} /> : <PageBlocksPanel pageId={pageId} />;
}

function PageBlocksPanel({ pageId }: { pageId: string }) {
  const entries = useBlockEntries(pageId);
  if (!entries.length) {
    return <div className="empty-hint small"><p>Open a page to add blocks to it.</p></div>;
  }
  return (
    <Palette
      entries={entries}
      mime={BLOCK_MENU_MIME}
      onAdd={(key) => editorBridge.get(pageId)?.insertMenuBlock?.(key)}
      hint="Click to add at the cursor, or drag into the page."
    />
  );
}

/** The canvas's cards, shapes, media, plugin cards and templates. */
function CanvasBlocksPanel({ pageId }: { pageId: string }) {
  const { cardTypes } = useContributions();
  const templates = useUserTemplates();
  const entries = useMemo(() => canvasPaletteItems(cardTypes, templateEntries(templates)), [cardTypes, templates]);
  return (
    <Palette
      entries={entries}
      mime={CANVAS_PALETTE_MIME}
      onAdd={(key) => canvasHost(pageId)?.insertItem?.(key)}
      hint="Click to add in the middle of the view, or drag onto the canvas."
    />
  );
}

function Palette({ entries, mime, onAdd, hint }: { entries: BlockMenuEntry[]; mime: string; onAdd: (key: string) => void; hint: string }) {
  const [query, setQuery] = useState("");
  const [dragging, setDragging] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);

  const groups = useMemo(() => {
    const out: { name: string; items: BlockMenuEntry[] }[] = [];
    for (const entry of entries) {
      if (!matches(entry, query.trim())) continue;
      const name = entry.group || "Other";
      let group = out.find((item) => item.name === name);
      if (!group) out.push((group = { name, items: [] }));
      group.items.push(entry);
    }
    return out;
  }, [entries, query]);

  const add = onAdd;
  const startDrag = (event: ReactDragEvent<HTMLButtonElement>, entry: BlockMenuEntry) => {
    event.dataTransfer.setData(mime, entry.key);
    event.dataTransfer.effectAllowed = "copy";
    const ghost = event.currentTarget.cloneNode(true) as HTMLElement;
    ghost.classList.add("block-palette-ghost");
    ghost.style.width = `${event.currentTarget.offsetWidth}px`;
    document.body.appendChild(ghost);
    event.dataTransfer.setDragImage(ghost, 18, 18);
    requestAnimationFrame(() => ghost.remove());
    setDragging(entry.key);
  };

  return (
    <div className="block-palette">
      <div className="block-palette-search">
        <Search size={14} aria-hidden="true" />
        <input
          ref={searchRef}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && query) {
              event.stopPropagation();
              setQuery("");
            }
            if (event.key === "Enter" && groups[0]?.items[0]) add(groups[0].items[0].key);
          }}
          placeholder="Search blocks"
          aria-label="Search blocks"
          spellCheck={false}
        />
        {query ? (
          <button type="button" className="block-palette-clear" aria-label="Clear search" onClick={() => { setQuery(""); searchRef.current?.focus(); }}>
            <X size={13} />
          </button>
        ) : null}
      </div>
      <p className="block-palette-hint">{hint}</p>
      {groups.length === 0 ? (
        <div className="empty-hint small"><p>No blocks match “{query.trim()}”.</p></div>
      ) : (
        groups.map((group) => (
          <section key={group.name} className="block-palette-group" aria-label={group.name}>
            <div className="sidebar-section-heading"><span>{group.name}</span></div>
            <div className="block-palette-grid">
              {group.items.map((entry) => (
                <button
                  key={entry.key}
                  type="button"
                  className={`block-palette-item ${dragging === entry.key ? "is-dragging" : ""}`}
                  draggable
                  title={entry.subtext ? `${entry.title} — ${entry.subtext}` : entry.title}
                  onClick={() => add(entry.key)}
                  onDragStart={(event) => startDrag(event, entry)}
                  onDragEnd={() => setDragging("")}
                >
                  <span className="block-palette-icon" aria-hidden="true">{entry.icon}</span>
                  <span className="block-palette-title">{entry.title}</span>
                  <GripVertical className="block-palette-grip" size={13} aria-hidden="true" />
                </button>
              ))}
            </div>
          </section>
        ))
      )}
    </div>
  );
}
