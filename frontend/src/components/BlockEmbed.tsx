import { createReactBlockSpec } from "@blocknote/react";
import { useEffect, useState } from "react";
import { ArrowUpRight, LoaderCircle, Trash2, Unlink } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { errorMessage } from "../lib/api";
import { embedMarkdown, type EmbedSourceState } from "../lib/blockEmbed";
import { openMarkdownLink } from "../lib/links";
import { Markdown } from "../lib/markdownView";
import { openPageAtBlock } from "../lib/mentions";
import { readPageDoc } from "../lib/pagePreview";
import { useAppStore } from "../store";
import { KindIcon } from "./KindIcon";
import { PageIcon } from "./PageIcon";
import { pageFromState } from "../lib/pageSelectors";

/**
 * What each embed last showed, by `pageId:blockId`, so printing and "Export
 * HTML" (which render blocks synchronously) carry the block's text instead
 * of only its source.
 */
const shown = new Map<string, string>();

type ViewState = EmbedSourceState | { kind: "loading" } | { kind: "error"; message: string };

function titleOf(pageId: string): string | undefined {
  return pageFromState(useAppStore.getState(), pageId)?.title;
}

function BlockEmbedView({ pageId, blockId, editable, onRemove }: { pageId: string; blockId: string; editable: boolean; onRemove: () => void }) {
  const workspaceId = useAppStore((state) => state.workspace?.id);
  // Only what the card shows and when to re-read: not the whole page record.
  const source = useAppStore(
    useShallow((state) => {
      const page = pageFromState(state, pageId);
      return page ? { title: page.title, icon: page.icon, kind: page.kind, updatedAt: page.updatedAt, deletedAt: page.deletedAt } : null;
    }),
  );
  const selectPage = useAppStore((state) => state.selectPage);
  const [view, setView] = useState<ViewState>({ kind: "loading" });
  const updatedAt = source?.updatedAt;
  const gone = !source;
  const trashed = !!source?.deletedAt;

  useEffect(() => {
    if (!workspaceId || !pageId || !blockId) return;
    if (gone) {
      setView({ kind: "missing-page" });
      return;
    }
    if (trashed) {
      setView({ kind: "trashed-page" });
      return;
    }
    let cancelled = false;
    readPageDoc(workspaceId, pageId, updatedAt ?? "")
      .then((docJson) => {
        // A workspace switch while reading: this answer is for the old one.
        if (cancelled || useAppStore.getState().workspace?.id !== workspaceId) return;
        const next = embedMarkdown(docJson, blockId, titleOf);
        if (next.kind === "ok") shown.set(`${pageId}:${blockId}`, next.markdown);
        else shown.delete(`${pageId}:${blockId}`);
        setView(next);
      })
      .catch((error) => {
        if (!cancelled) setView({ kind: "error", message: errorMessage(error) });
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId, pageId, blockId, updatedAt, gone, trashed]);

  const title = source?.title.trim() || "Untitled";
  const open = () => void openPageAtBlock(selectPage, pageId, blockId);
  const removeButton = editable ? (
    <button type="button" className="block-embed-remove" onMouseDown={(event) => event.preventDefault()} onClick={onRemove}>
      <Trash2 size={13} aria-hidden="true" />
      Remove embed
    </button>
  ) : null;

  let body;
  if (!pageId || !blockId) {
    body = <p className="block-embed-note">This embed doesn't point at a block.</p>;
  } else if (view.kind === "loading") {
    body = (
      <p className="block-embed-note" aria-busy="true">
        <LoaderCircle size={13} className="spin" aria-hidden="true" /> Loading…
      </p>
    );
  } else if (view.kind === "missing-page") {
    body = <p className="block-embed-note">The embedded page is gone.</p>;
  } else if (view.kind === "trashed-page") {
    body = <p className="block-embed-note">The embedded page “{title}” is in the trash.</p>;
  } else if (view.kind === "missing-block") {
    body = <p className="block-embed-note">This block was deleted from “{title}”.</p>;
  } else if (view.kind === "error") {
    body = <p className="block-embed-note">Couldn't read “{title}”: {view.message}</p>;
  } else {
    body = view.markdown.trim() ? <Markdown source={view.markdown} className="block-embed-body" onLink={openMarkdownLink} /> : <p className="block-embed-note">The embedded block is empty.</p>;
  }
  const broken = view.kind !== "ok" && view.kind !== "loading";

  return (
    <div className={`block-embed${broken ? " is-broken" : ""}`} contentEditable={false}>
      <div className="block-embed-head">
        {source ? (
          <span className="block-embed-icon" aria-hidden="true">
            <PageIcon value={source.icon} size={13} fallback={<KindIcon page={{ kind: source.kind }} size={13} />} />
          </span>
        ) : (
          <Unlink size={13} aria-hidden="true" />
        )}
        <span className="block-embed-from">
          From <span className="block-embed-title">{source ? title : "a missing page"}</span>
        </span>
        {source && !trashed ? (
          <button type="button" className="block-embed-open" onMouseDown={(event) => event.preventDefault()} onClick={open} title={`Open “${title}” at this block`}>
            Open
            <ArrowUpRight size={13} aria-hidden="true" />
          </button>
        ) : null}
      </div>
      {body}
      {broken ? removeButton : null}
    </div>
  );
}

/** A live, read-only copy of a block from another page (see lib/blockEmbed). */
export const blockEmbedSpec = createReactBlockSpec(
  { type: "blockEmbed", propSchema: { pageId: { default: "" }, blockId: { default: "" } }, content: "none" },
  {
    render: ({ block, editor }) => (
      <BlockEmbedView
        pageId={block.props.pageId}
        blockId={block.props.blockId}
        editable={editor.isEditable}
        onRemove={() => editor.removeBlocks([block.id])}
      />
    ),
    toExternalHTML: ({ block }) => {
      const from = `Embedded block from: ${titleOf(block.props.pageId) || "Untitled"}`;
      const markdown = shown.get(`${block.props.pageId}:${block.props.blockId}`)?.trim();
      if (!markdown) return <blockquote>{from}</blockquote>;
      return (
        <blockquote>
          <Markdown source={markdown} />
          <p><small>{from}</small></p>
        </blockquote>
      );
    },
  },
);
