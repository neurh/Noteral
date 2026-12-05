import { useMemo } from "react";
import { LoaderCircle } from "lucide-react";
import { useAppStore } from "../../store";
import { COLLECTION_LABELS, collectionOf, type Collection } from "../../lib/collectionTab";
import { buildEntries, needsScan } from "../../lib/collections";
import { COLLECTION_ICONS } from "./CollectionIcon";
import { useCollectionsData, useCollectionsRefresh } from "./collectionsData";
import "../../styles/collections.css";

// The Collections sidebar tab: every kind of thing in the workspace, with
// how many there are. Each opens a tab that lists all of them.

const SECTIONS: { title: string; items: Collection[] }[] = [
  { title: "Pages", items: ["pages", "folders", "databases", "canvases", "templates", "journal"] },
  { title: "Work", items: ["tasks", "tags"] },
  { title: "On your pages", items: ["notes", "images", "files", "links", "code", "math", "blocks"] },
];

export function CollectionsPanel() {
  useCollectionsRefresh();
  const pages = useAppStore((state) => state.pages);
  const activeTabId = useAppStore((state) => state.activeTabId);
  const openCollectionTab = useAppStore((state) => state.openCollectionTab);
  const tasks = useCollectionsData((state) => state.tasks);
  const tags = useCollectionsData((state) => state.tags);
  const items = useCollectionsData((state) => state.items);
  const loading = useCollectionsData((state) => state.loading);
  const active = collectionOf(activeTabId);

  const counts = useMemo(() => {
    const source = { pages, tasks, tags, items };
    const out = new Map<Collection, { count: number | null; note: string }>();
    for (const section of SECTIONS) {
      for (const key of section.items) {
        const waiting = (needsScan(key) && !items) || (key === "tasks" && !tasks) || (key === "tags" && !tags);
        if (waiting) {
          out.set(key, { count: null, note: "" });
          continue;
        }
        const entries = buildEntries(key, source);
        let note = "";
        if (key === "tasks") {
          const open = entries.filter((entry) => !entry.task?.checked).length;
          const overdue = entries.filter((entry) => entry.facet === "Overdue").length;
          const dueToday = entries.filter((entry) => entry.facet === "Today").length;
          // The count is the open tasks; the note only flags what needs attention.
          note = overdue ? `${overdue} overdue` : dueToday ? `${dueToday} today` : !open && entries.length ? "All done" : "";
          out.set(key, { count: open, note });
          continue;
        }
        out.set(key, { count: entries.length, note });
      }
    }
    return out;
  }, [pages, tasks, tags, items]);

  return (
    <nav className="collections-panel" aria-label="Library">
      {SECTIONS.map((section) => (
        <section key={section.title} className="collections-section">
          <h3 className="collections-heading">{section.title}</h3>
          <ul className="collections-list">
            {section.items.map((key) => {
              const Icon = COLLECTION_ICONS[key];
              const info = counts.get(key);
              const empty = info?.count === 0 && !info.note;
              return (
                <li key={key}>
                  <button
                    type="button"
                    className={`collections-row${active === key ? " active" : ""}${empty ? " empty" : ""}`}
                    aria-current={active === key ? "page" : undefined}
                    onClick={() => openCollectionTab(key)}
                    title={COLLECTION_LABELS[key].description}
                    data-tip-side="right"
                  >
                    <span className={`collections-icon c-${key}`} aria-hidden="true">
                      <Icon size={14} />
                    </span>
                    <span className="collections-name">{COLLECTION_LABELS[key].title}</span>
                    {info?.note ? <span className={`collections-note${info.note.includes("overdue") ? " warn" : ""}`}>{info.note}</span> : null}
                    <span className="collections-count">
                      {info?.count == null ? (loading ? <LoaderCircle size={11} className="spin" aria-label="Counting" /> : "–") : info.count.toLocaleString()}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </nav>
  );
}
