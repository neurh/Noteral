/**
 * Markdown ⇄ stored page JSON for pages that are not open in an editor.
 *
 * Open pages go through their live editor (editorBridge) so undo and the cursor keep working.
 * Closed pages are converted with one headless BlockNote editor using the default schema.
 * Top-level embedded databases and custom blocks become marker lines that convert back
 * (see ./markdownEmbeds); nested ones and page links become readable placeholders.
 */
import { BlockNoteEditor } from "@blocknote/core";
import { blocksById, embedsToMarkdown, markdownToEmbedBlocks, type EmbedBlock } from "./markdownEmbeds";

export type JsonBlock = EmbedBlock;

export function newBlockId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `b${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
}

function parseMarkdown(markdown: string, previous: JsonBlock[]): JsonBlock[] {
  const known = blocksById(previous);
  return markdownToEmbedBlocks(markdown, (text) => editor().tryParseMarkdownToBlocks(text) as JsonBlock[], {
    lookup: (id) => known.get(id),
    newId: newBlockId,
  });
}

let headless: BlockNoteEditor | null = null;

function editor(): BlockNoteEditor {
  if (!headless) headless = BlockNoteEditor.create();
  return headless;
}

type TitleOf = (pageId: string) => string;

function sanitizeInline(content: unknown, titleOf: TitleOf): unknown {
  if (!Array.isArray(content)) return content;
  return content.map((item) => {
    if (item && typeof item === "object" && (item as { type?: string }).type === "pageLink") {
      const id = String((item as { props?: { pageId?: string } }).props?.pageId ?? "");
      return { type: "text", text: `[[${titleOf(id) || "Untitled"}]]`, styles: {} };
    }
    return item;
  });
}

function sanitize(blocks: JsonBlock[], titleOf: TitleOf): JsonBlock[] {
  return blocks.map((block) => {
    if (block.type === "database") {
      const id = String(block.props?.databaseId ?? block.props?.pageId ?? "");
      return { type: "paragraph", content: [{ type: "text", text: `[Collection: ${titleOf(id) || "Untitled"}]`, styles: {} }], children: [] };
    }
    if (block.type === "custom") {
      return { type: "paragraph", content: [{ type: "text", text: `[Custom block: ${String(block.props?.kind ?? "unknown")}]`, styles: {} }], children: [] };
    }
    if (block.type === "blockEmbed") {
      // A live copy of another page's block: one line, so embeds never recurse.
      const id = String(block.props?.pageId ?? "");
      return { type: "paragraph", content: [{ type: "text", text: `[Embedded block from: ${titleOf(id) || "Untitled"}]`, styles: {} }], children: [] };
    }
    if (block.type === "math") {
      // Nested equations: the headless editor has no math block, so keep the TeX readable.
      return { type: "paragraph", content: [{ type: "text", text: `$$ ${String(block.props?.latex ?? "").trim()} $$`, styles: {} }], children: sanitize(block.children ?? [], titleOf) };
    }
    const content = block.content && typeof block.content === "object" && !Array.isArray(block.content)
      ? block.content // tables keep their own structure
      : sanitizeInline(block.content, titleOf);
    return { ...block, content, children: sanitize(block.children ?? [], titleOf) };
  });
}

/**
 * Blocks → Markdown with every special block (databases, custom blocks,
 * embeds, equations) as a readable placeholder line, never a marker. For
 * showing a block somewhere else, not for round trips.
 */
export function blocksToReadableMarkdown(blocks: JsonBlock[], titleOf: TitleOf = () => ""): string {
  if (!blocks.length) return "";
  try {
    return editor().blocksToMarkdownLossy(sanitize(blocks, titleOf) as never).trim();
  } catch {
    return docJsonToText(JSON.stringify(blocks), titleOf);
  }
}

export function parseDocJson(docJson: string): JsonBlock[] {
  if (!docJson.trim()) return [];
  try {
    const parsed = JSON.parse(docJson);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Stored page JSON → Markdown. */
export function docJsonToMarkdown(docJson: string, titleOf: TitleOf = () => ""): string {
  const blocks = parseDocJson(docJson);
  if (!blocks.length) return "";
  try {
    return embedsToMarkdown(blocks, (run) => editor().blocksToMarkdownLossy(sanitize(run, titleOf) as never), titleOf).trim();
  } catch {
    return docJsonToText(docJson, titleOf);
  }
}

export function inlineText(content: unknown, titleOf: TitleOf): string {
  if (!Array.isArray(content)) return "";
  return content
    .map((item) => {
      if (!item || typeof item !== "object") return "";
      const node = item as { type?: string; text?: string; content?: unknown; props?: { pageId?: string } };
      if (node.type === "text") return node.text ?? "";
      if (node.type === "link") return inlineText(node.content, titleOf);
      if (node.type === "pageLink") return titleOf(node.props?.pageId ?? "") || "Untitled";
      return "";
    })
    .join("");
}

/** Stored page JSON → plain text, one block per line. */
export function docJsonToText(docJson: string, titleOf: TitleOf = () => ""): string {
  const lines: string[] = [];
  const walk = (blocks: JsonBlock[], depth: number) => {
    for (const block of blocks) {
      const text = block.type === "math" ? String(block.props?.latex ?? "") : inlineText(block.content, titleOf);
      if (text.trim()) lines.push("  ".repeat(depth) + text);
      walk(block.children ?? [], depth + 1);
    }
  };
  walk(parseDocJson(docJson), 0);
  return lines.join("\n");
}

/**
 * Markdown → page JSON ready to store. `previousDocJson` (the page's current document)
 * lets `<!-- block:ID -->` markers restore their custom blocks.
 */
export function markdownToDocJson(markdown: string, previousDocJson = ""): string {
  const blocks = markdown.trim() ? parseMarkdown(markdown, parseDocJson(previousDocJson)) : [];
  return JSON.stringify(blocks.length ? blocks : [{ type: "paragraph", content: [], children: [] }]);
}

/** Append Markdown to stored page JSON. */
export function appendMarkdown(docJson: string, markdown: string): string {
  const existing = parseDocJson(docJson);
  const last = existing[existing.length - 1];
  const lastEmpty = last && last.type === "paragraph" && !inlineText(last.content, () => "").trim() && !(last.children ?? []).length;
  const kept = lastEmpty ? existing.slice(0, -1) : existing;
  const added = markdown.trim() ? parseMarkdown(markdown, existing) : [];
  return JSON.stringify([...kept, ...added]);
}

/**
 * Markdown → BlockNote JSON blocks with the default schema, for imported Markdown: display
 * math (`$$ … $$`) becomes equation blocks, marker lines stay text.
 */
export function markdownToBlocks(markdown: string): JsonBlock[] {
  if (!markdown.trim()) return [];
  return markdownToEmbedBlocks(markdown, (text) => editor().tryParseMarkdownToBlocks(text) as JsonBlock[], { markers: false, newId: newBlockId });
}
