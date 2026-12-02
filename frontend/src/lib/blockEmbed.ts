/**
 * Embedded blocks: a live, read-only copy of one block (and the blocks nested
 * in it) from another page. The embed stores only the source page and block
 * ids; the view reads the source page's saved document and shows the block as
 * Markdown, so it follows the source after each save.
 */
import { blocksToReadableMarkdown, inlineText, parseDocJson, type JsonBlock } from "./markdownDoc";
import { blocksById } from "./markdownEmbeds";

export type EmbedSourceState =
  | { kind: "ok"; markdown: string }
  | { kind: "missing-page" }
  | { kind: "trashed-page" }
  | { kind: "missing-block" };

/** The block with this id anywhere in a stored document (children included), or null. */
export function findEmbedSource(docJson: string, blockId: string): JsonBlock | null {
  if (!blockId) return null;
  return blocksById(parseDocJson(docJson)).get(blockId) ?? null;
}

/** What an embed of `blockId` shows, from the source page's stored document. */
export function embedMarkdown(docJson: string, blockId: string, titleOf: (pageId: string) => string | undefined): EmbedSourceState {
  const block = findEmbedSource(docJson, blockId);
  if (!block) return { kind: "missing-block" };
  return { kind: "ok", markdown: blocksToReadableMarkdown([block], (id) => titleOf(id) ?? "") };
}

/** Blocks that can't be embedded: embeds of embeds, and blocks with no readable text of their own. */
const UNEMBEDDABLE = new Set(["blockEmbed", "database", "subpages", "toc"]);

export interface EmbeddableBlock {
  id: string;
  type: string;
  /** One line of text describing the block. */
  text: string;
}

const TYPE_LABELS: Record<string, string> = {
  image: "Image",
  video: "Video",
  audio: "Audio",
  file: "File",
  pdf: "PDF",
  table: "Table",
  codeBlock: "Code",
  math: "Equation",
  bookmark: "Bookmark",
  divider: "Divider",
  custom: "Custom block",
};

/** A page's top-level blocks that can be embedded, one line of text each. Empty paragraphs are left out. */
export function embeddableBlocks(docJson: string, titleOf: (pageId: string) => string | undefined): EmbeddableBlock[] {
  const out: EmbeddableBlock[] = [];
  for (const block of parseDocJson(docJson)) {
    const type = String(block.type ?? "");
    if (!block.id || UNEMBEDDABLE.has(type)) continue;
    let text = inlineText(block.content, (id) => titleOf(id) ?? "").replace(/\s+/g, " ").trim();
    if (!text && type === "math") text = String(block.props?.latex ?? "").trim();
    if (!text && type === "bookmark") text = String(block.props?.title ?? block.props?.url ?? "").trim();
    if (!text && (type === "image" || type === "file" || type === "pdf" || type === "video" || type === "audio")) text = String(block.props?.name ?? block.props?.caption ?? "").trim();
    if (!text && type === "table") text = tableText(block.content);
    if (!text && type === "paragraph") continue;
    const label = TYPE_LABELS[type];
    out.push({ id: block.id, type, text: text ? (label && type !== "codeBlock" ? `${label}: ${text}` : text) : label ?? "Block" });
  }
  return out;
}

function tableText(content: unknown): string {
  const rows = (content as { rows?: { cells?: unknown[] }[] } | undefined)?.rows;
  if (!Array.isArray(rows)) return "";
  const cells: string[] = [];
  for (const row of rows) {
    for (const cell of row.cells ?? []) {
      const inline = Array.isArray(cell) ? cell : (cell as { content?: unknown })?.content;
      const text = inlineText(inline, () => "").trim();
      if (text) cells.push(text);
      if (cells.length >= 4) return cells.join(" · ");
    }
  }
  return cells.join(" · ");
}

/** Whether an embed placed at `hostBlockId` on `hostPageId` would show that very block (and so nothing). */
export function embedsItself(hostPageId: string, hostBlockId: string | undefined, pageId: string, blockId: string): boolean {
  return hostPageId === pageId && !!hostBlockId && hostBlockId === blockId;
}
