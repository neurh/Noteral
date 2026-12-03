import { useEffect, useMemo, useState } from "react";
import { CornerDownLeft, LoaderCircle, Search } from "lucide-react";
import { useAppStore } from "../store";
import { api, errorMessage } from "../lib/api";
import { embeddableBlocks, type EmbeddableBlock } from "../lib/blockEmbed";
import { Modal } from "./Modal";
import { pageFromState } from "../lib/pageSelectors";

interface BlockPickerProps {
  pageId: string;
  onClose: () => void;
  onPick: (blockId: string) => void;
  /** A block that can't be picked (the one the embed would replace). */
  excludeBlockId?: string;
}

/** Second step of "Embed block": pick one of a page's top-level blocks. */
export function BlockPickerDialog({ pageId, onClose, onPick, excludeBlockId }: BlockPickerProps) {
  const page = useAppStore((state) => pageFromState(state, pageId));
  const [blocks, setBlocks] = useState<EmbeddableBlock[] | null>(null);
  const [problem, setProblem] = useState("");
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const state = useAppStore.getState();
    const workspaceId = state.workspace?.id;
    if (!workspaceId) return;
    void (async () => {
      try {
        // An open page may have edits that are not saved yet.
        if (state.documents[pageId]) await state.saveNow(pageId);
        const doc = await api.openPage(workspaceId, pageId);
        if (cancelled || useAppStore.getState().workspace?.id !== workspaceId) return;
        const titles = new Map(useAppStore.getState().pages.map((item) => [item.id, item.title]));
        setBlocks(embeddableBlocks(doc.docJson, (id) => titles.get(id)).filter((block) => block.id !== excludeBlockId));
      } catch (error) {
        if (!cancelled) setProblem(errorMessage(error));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pageId, excludeBlockId]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (blocks ?? []).filter((block) => !q || block.text.toLowerCase().includes(q)).slice(0, 200);
  }, [blocks, query]);

  useEffect(() => {
    if (index >= filtered.length) setIndex(Math.max(0, filtered.length - 1));
  }, [filtered.length, index]);

  function pick(blockId: string) {
    onPick(blockId);
    onClose();
  }

  const title = page?.title || "Untitled";
  return (
    <Modal open title="Embed a block" subtitle={`Pick a block from “${title}”. It stays in sync with the original.`} onClose={onClose} width="small">
      <div className="picker-search">
        <Search size={15} aria-hidden="true" />
        <input
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setIndex(0);
          }}
          placeholder="Find a block…"
          aria-label="Find a block"
          autoFocus
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setIndex((current) => Math.min(filtered.length - 1, current + 1));
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setIndex((current) => Math.max(0, current - 1));
            } else if (event.key === "Enter" && filtered[index]) {
              event.preventDefault();
              pick(filtered[index].id);
            }
          }}
        />
      </div>
      <div className="picker-list" role="listbox" aria-label="Blocks" aria-busy={blocks === null && !problem ? true : undefined}>
        {problem ? (
          <div className="empty-hint small"><p>Couldn't read “{title}”: {problem}</p></div>
        ) : blocks === null ? (
          <div className="empty-hint small"><p><LoaderCircle size={13} className="spin" aria-hidden="true" /> Loading blocks…</p></div>
        ) : filtered.length === 0 ? (
          <div className="empty-hint small"><p>{blocks.length ? "No blocks match." : "This page has no blocks to embed yet."}</p></div>
        ) : (
          filtered.map((block, blockIndex) => (
            <button
              key={block.id}
              type="button"
              role="option"
              aria-selected={blockIndex === index}
              className={`picker-item block-picker-item ${blockIndex === index ? "active" : ""}`}
              onMouseEnter={() => setIndex(blockIndex)}
              onClick={() => pick(block.id)}
            >
              <span className="block-picker-text">{block.text}</span>
              {blockIndex === index ? <CornerDownLeft size={13} className="picker-enter" /> : null}
            </button>
          ))
        )}
      </div>
    </Modal>
  );
}
