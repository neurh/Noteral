import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Clock3, CornerDownLeft, FileText, Plus, Search, Terminal } from "lucide-react";
import { api } from "../lib/api";
import { useCommands } from "../lib/commands";
import { splitSnippet } from "../lib/format";
import { aliasMatch } from "../lib/mentionSearch";
import { openPageAtBlock } from "../lib/mentions";
import { pageTrail, pageTrailLabel } from "../lib/pagePath";
import { useAppStore } from "../store";

export interface PaletteItem {
  key: string;
  title: string;
  subtitle: string;
  group: "Recent" | "Pages" | "Create" | "Commands";
  /** Search snippet with \uE000/\uE001 around the matched words. */
  snippet?: string;
  /** Where the page sits, "Projects / Q3"; empty for a top-level page. */
  path?: string;
  shortcut?: string;
  icon: "page" | "recent" | "create" | "command";
  run: () => void;
}

const RECENT_LIMIT = 5;
const ICONS = { page: FileText, recent: Clock3, create: Plus, command: Terminal } as const;


/** A search snippet worth a second line: not empty and not just the title again. */
export function usefulSnippet(snippet: string, title: string): string | undefined {
  const plain = snippet.replace(/[\uE000\uE001]/g, "").trim();
  if (!plain) return undefined;
  if (plain.toLocaleLowerCase() === title.trim().toLocaleLowerCase()) return undefined;
  return snippet;
}

export function CommandPalette() {
  const open = useAppStore((state) => state.overlay === "palette");
  const setOverlay = useAppStore((state) => state.setOverlay);
  const selectPage = useAppStore((state) => state.selectPage);
  const pages = useAppStore((state) => state.pages);
  const recent = useAppStore((state) => state.recent);
  const activePageId = useAppStore((state) => state.activePageId);
  const createItem = useAppStore((state) => state.createItem);
  const workspace = useAppStore((state) => state.workspace);
  const commands = useCommands();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const [hits, setHits] = useState<Array<{ pageId: string; title: string; snippet: string; blockId?: string }>>([]);
  const [searching, setSearching] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setSelected(0);
    const timer = setTimeout(() => input.current?.focus(), 20);
    return () => clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const text = query.trim();
    if (!text) {
      setHits([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const results = workspace ? (await api.search(workspace.id, text, 8)) ?? [] : [];
        if (!cancelled) setHits(results);
      } catch {
        if (!cancelled) setHits([]);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, query, workspace?.id]);

  const items = useMemo(() => {
    const text = query.trim().toLowerCase();
    const pageMap = new Map(pages.map((page) => [page.id, page]));
    const pathOf = (pageId: string) => pageTrailLabel(pageTrail(pageMap, pageId));
    const seen = new Set<string>();
    const pageResults: PaletteItem[] = [];
    if (text) {
      // A page whose alias starts with what's typed ("Q3" for "Roadmap 2026") comes first.
      const aliasHits = pages
        .map((page) => ({ page, match: aliasMatch(page.data, text) }))
        .filter((entry) => entry.match && entry.match.score >= 59)
        .sort((a, b) => b.match!.score - a.match!.score)
        .slice(0, 5);
      for (const { page, match } of aliasHits) {
        seen.add(page.id);
        pageResults.push({
          key: `page:${page.id}`,
          title: page.title || "Untitled",
          subtitle: `Alias: ${match!.alias}`,
          path: pathOf(page.id),
          group: "Pages",
          icon: "page",
          run: () => void selectPage(page.id),
        });
      }
      for (const hit of hits) {
        const page = pageMap.get(hit.pageId);
        if (!page || seen.has(page.id)) continue;
        seen.add(page.id);
        pageResults.push({
          key: `page:${page.id}`,
          title: hit.title || page.title || "Untitled",
          subtitle: "",
          snippet: usefulSnippet(hit.snippet, hit.title || page.title),
          path: pathOf(page.id),
          group: "Pages",
          icon: "page",
          run: () => void openPageAtBlock(selectPage, page.id, hit.blockId),
        });
      }
      for (const page of pages) {
        if (seen.has(page.id)) continue;
        // Only alias text that contains the query, like titles here; not the initials match.
        const found = page.title.toLowerCase().includes(text) ? null : aliasMatch(page.data, text);
        const alias = found && found.score >= 29 ? found : null;
        if (!alias && !page.title.toLowerCase().includes(text)) continue;
        seen.add(page.id);
        pageResults.push({
          key: `page:${page.id}`,
          title: page.title || "Untitled",
          subtitle: alias ? `Alias: ${alias.alias}` : "",
          path: pathOf(page.id),
          group: "Pages",
          icon: "page",
          run: () => void selectPage(page.id),
        });
      }
    } else {
      // The pages you were just in, newest first; the store keeps the list current.
      for (const entry of recent) {
        if (pageResults.length >= RECENT_LIMIT) break;
        const page = pageMap.get(entry.id);
        if (!page || page.id === activePageId || page.deletedAt || seen.has(page.id)) continue;
        seen.add(page.id);
        pageResults.push({
          key: `recent:${page.id}`,
          title: page.title || "Untitled",
          subtitle: "",
          path: pathOf(page.id),
          group: "Recent",
          icon: "recent",
          run: () => void selectPage(page.id),
        });
      }
    }
    const title = query.trim();
    const create: PaletteItem[] =
      title && !pages.some((page) => !page.deletedAt && page.title.trim().toLowerCase() === text)
        ? [
            {
              key: "create:page",
              title: `Create page \u201c${title}\u201d`,
              subtitle: "",
              group: "Create",
              icon: "create",
              run: () => void createItem("page", "", { title }),
            },
          ]
        : [];
    const commandResults: PaletteItem[] = commands
      .filter((command) => {
        if (!text) return true;
        const haystack = `${command.title} ${command.category} ${command.keywords ?? ""}`.toLowerCase();
        return haystack.includes(text);
      })
      .slice(0, 40)
      .map((command) => ({
        key: `cmd:${command.id}`,
        title: command.title,
        subtitle: command.category,
        group: "Commands",
        shortcut: command.shortcut,
        icon: "command",
        run: () => void command.run(),
      }));
    return [...pageResults.slice(0, 6), ...create, ...commandResults];
  }, [activePageId, commands, createItem, hits, pages, query, recent, selectPage]);

  useEffect(() => {
    if (selected >= items.length) setSelected(Math.max(0, items.length - 1));
  }, [items.length, selected]);

  // Keep the highlighted row on screen while the arrows move through a long list.
  useEffect(() => {
    if (!open) return;
    document.getElementById(`palette-item-${selected}`)?.scrollIntoView({ block: "nearest" });
  }, [open, selected]);

  if (!open) return null;

  function run(item: PaletteItem | undefined) {
    if (!item) return;
    setOverlay(null);
    window.setTimeout(() => item.run(), 10);
  }

  return createPortal(
    <div className="palette-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setOverlay(null); }}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Command palette">
        <div className="palette-input-row">
          <Search size={18} aria-hidden="true" />
          <input
            ref={input}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setSelected(0);
            }}
            placeholder="Find a page or run a command…"
            aria-label="Find a page or run a command"
            aria-controls="palette-results"
            aria-activedescendant={items[selected] ? `palette-item-${selected}` : undefined}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setSelected((current) => Math.min(items.length - 1, current + 1));
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                setSelected((current) => Math.max(0, current - 1));
              } else if (event.key === "Enter") {
                event.preventDefault();
                run(items[selected]);
              } else if (event.key === "Escape") {
                event.preventDefault();
                setOverlay(null);
              }
            }}
          />
          <kbd className="palette-esc">esc</kbd>
        </div>
        <div className="palette-results" id="palette-results" role="listbox" aria-label="Results">
          {items.length === 0 ? (
            <div className="palette-empty"><CornerDownLeft size={16} /> No matching pages or commands</div>
          ) : null}
          {items.map((item, index) => {
            const Icon = ICONS[item.icon];
            // The create row closes the page results; it needs no heading of its own.
            const showGroup = item.group !== "Create" && (index === 0 || items[index - 1].group !== item.group);
            return (
              <div key={item.key}>
                {showGroup ? <div className="palette-group">{item.group}</div> : null}
                <button
                  type="button"
                  id={`palette-item-${index}`}
                  role="option"
                  aria-selected={index === selected}
                  className={`palette-item ${index === selected ? "active" : ""} ${item.snippet ? "has-snippet" : ""} ${item.group === "Create" ? "is-create" : ""}`}
                  onMouseEnter={() => setSelected(index)}
                  onClick={() => run(item)}
                >
                  <Icon size={15} className="palette-item-icon" aria-hidden="true" />
                  <span className="palette-item-line">
                    <span className="palette-item-title">{item.title}</span>
                    {item.path ? <span className="palette-item-path">{item.path}</span> : null}
                  </span>
                  {item.snippet ? (
                    <span className="palette-item-snippet">
                      {splitSnippet(item.snippet).map((part, partIndex) =>
                        part.mark ? <mark key={partIndex}>{part.text}</mark> : <span key={partIndex}>{part.text}</span>,
                      )}
                    </span>
                  ) : null}
                  {item.subtitle ? <span className="palette-item-subtitle">{item.subtitle}</span> : null}
                  {item.shortcut ? <kbd>{item.shortcut}</kbd> : null}
                </button>
              </div>
            );
          })}
        </div>
        <div className="palette-footer">
          <span><kbd>↑</kbd><kbd>↓</kbd> navigate</span>
          <span><kbd>↵</kbd> run</span>
          <span className="palette-hint">{searching ? "Searching pages…" : "Commands from plugins appear here too."}</span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
