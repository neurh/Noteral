import { createReactBlockSpec, useEditorChange } from "@blocknote/react";
import type { BlockNoteEditor } from "@blocknote/core";
import { useState } from "react";
import { ListTree } from "lucide-react";

interface TocEntry {
  id: string;
  text: string;
  level: number;
}

type LooseBlock = { id: string; type: string; props?: Record<string, unknown>; content?: unknown; children?: LooseBlock[] };

function inlineText(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return content
    .map((part: { type?: string; text?: string; content?: unknown }) => {
      if (part.type === "text") return part.text ?? "";
      if (part.type === "link") return inlineText(part.content);
      return "";
    })
    .join("");
}

/** Every heading in the document, in reading order, children included. */
export function tocEntries(blocks: readonly LooseBlock[]): TocEntry[] {
  const out: TocEntry[] = [];
  const walk = (list: readonly LooseBlock[]) => {
    for (const block of list) {
      if (block.type === "heading") {
        const text = inlineText(block.content).trim();
        if (text) out.push({ id: block.id, text, level: Math.min(Math.max(Number(block.props?.level ?? 1), 1), 6) });
      }
      if (block.children?.length) walk(block.children);
    }
  };
  walk(blocks);
  return out;
}

function sameEntries(a: TocEntry[], b: TocEntry[]) {
  return a.length === b.length && a.every((entry, i) => entry.id === b[i].id && entry.text === b[i].text && entry.level === b[i].level);
}

function scrollToHeading(editor: BlockNoteEditor<any, any, any>, id: string) {
  // Scope to this editor: the same page can be open in two panes.
  const root = editor.domElement;
  const target = root ? [...root.querySelectorAll<HTMLElement>(".bn-block-outer[data-id]")].find((element) => element.dataset.id === id) : undefined;
  if (!target) return;
  target.scrollIntoView({ behavior: "smooth", block: "start" });
  target.classList.add("is-flash");
  window.setTimeout(() => target.classList.remove("is-flash"), 1200);
}

function TableOfContents({ editor }: { editor: BlockNoteEditor<any, any, any> }) {
  const [entries, setEntries] = useState(() => tocEntries(editor.document as LooseBlock[]));
  useEditorChange(() => {
    const next = tocEntries(editor.document as LooseBlock[]);
    setEntries((current) => (sameEntries(current, next) ? current : next));
  }, editor);

  const top = entries.reduce((min, entry) => Math.min(min, entry.level), 6);
  return (
    <nav className="toc-block" contentEditable={false} aria-label="Table of contents">
      <div className="toc-head">
        <ListTree size={14} aria-hidden="true" />
        <span>Contents</span>
      </div>
      {entries.length ? (
        <ol className="toc-list">
          {entries.map((entry) => (
            <li key={entry.id} data-level={entry.level} style={{ paddingLeft: (Math.min(entry.level, top + 3) - top) * 16 }}>
              <button
                type="button"
                className="toc-link"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => scrollToHeading(editor, entry.id)}
              >
                {entry.text}
              </button>
            </li>
          ))}
        </ol>
      ) : (
        <p className="toc-empty">Headings you add to this page will be listed here.</p>
      )}
    </nav>
  );
}

/** A live table of contents: every heading on the page, click to jump. */
export const tocBlockSpec = createReactBlockSpec(
  { type: "toc", propSchema: {}, content: "none" },
  {
    render: ({ editor }) => <TableOfContents editor={editor as BlockNoteEditor<any, any, any>} />,
    toExternalHTML: ({ editor }) => {
      const entries = tocEntries(editor.document as LooseBlock[]);
      return (
        <ul>
          {entries.map((entry) => (
            <li key={entry.id}>{entry.text}</li>
          ))}
        </ul>
      );
    },
  },
);
