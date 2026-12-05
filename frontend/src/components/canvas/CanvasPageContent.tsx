/**
 * Rich, read-only content for canvas cards: the start of a page's blocks as
 * the editor draws them (compact), a live mini database, and a folder's items.
 * Everything here is for a card on the board: buttons stop the press so the
 * canvas doesn't start a drag, and scroll areas carry `canvas-scroll`.
 */
import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  ArrowUpRight,
  Blocks,
  Check,
  ChevronRight,
  Columns3,
  FileText,
  Film,
  Image as ImageIcon,
  LayoutGrid,
  Link2Off,
  List,
  ListTree,
  Music,
  Paperclip,
  Plus,
  Table2,
  Trash2,
} from "lucide-react";
import { useAppStore, kindOf } from "../../store";
import type { PageMeta } from "../../lib/api";
import { parseDocJson, type JsonBlock } from "../../lib/markdownDoc";
import { previewBlocks } from "../../lib/pagePreview";
import { openMarkdownLink } from "../../lib/links";
import { openPageOrExplain } from "../../lib/mentions";
import { pageFromState, trashedFromState } from "../../lib/pageSelectors";
import { CODE_LANGUAGES, codeLanguageId } from "../../lib/codeLanguages";
import { parseRefs } from "../../lib/databaseRefs";
import { coverStyle } from "../../lib/covers";
import { openRowIn } from "../../lib/rowPeek";
import { defaultTemplateId } from "../../lib/databaseTemplates";
import { useContributions } from "../../lib/contributions";
import {
  TITLE_ID,
  applyView,
  canGroupBy,
  groupRows,
  NO_GROUP,
  newView,
  propertyById,
  seedForView,
  visiblePropertyIds,
  type DatabaseRow,
  type DatabaseView,
  type Property,
  type ViewType,
} from "../../lib/database";
import { useDatabase, type DatabaseApi } from "../database/useDatabase";
import { CellDisplay } from "../database/CellValue";
import { cardLines } from "../database/CardProperty";
import { OptionChip, PropertyIcon, ViewGlyph } from "../database/parts";
import { addRowFromTemplate } from "../database/templateActions";
import { renderTex } from "../MathBlock";
import { Favicon } from "../../browser/WebTabIcon";
import { PageIcon } from "../PageIcon";
import { KindIcon } from "../KindIcon";
import { dividerStyleOf } from "../DividerBlock";

/** Presses on card controls must not start a canvas drag or selection box. */
const stop = (event: ReactPointerEvent) => event.stopPropagation();

const COLORS = new Set(["gray", "brown", "red", "orange", "yellow", "green", "blue", "purple", "pink"]);

/** BlockNote colour names → the app's tone classes (same palette as database options and callouts). */
function colorClasses(textColor: unknown, backgroundColor: unknown): string {
  let out = "";
  if (typeof textColor === "string" && COLORS.has(textColor)) out += ` cpc-fg-${textColor}`;
  if (typeof backgroundColor === "string" && COLORS.has(backgroundColor)) out += ` cpc-bg-${backgroundColor}`;
  return out;
}

function alignStyle(value: unknown): CSSProperties | undefined {
  return value === "center" || value === "right" || value === "justify" ? { textAlign: value } : undefined;
}

function titleOfPage(page: { title?: string } | undefined): string {
  return page?.title?.trim() || "Untitled";
}

function hostOf(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function fileNameOf(url: string): string {
  const clean = url.split(/[?#]/)[0];
  const last = clean.slice(clean.lastIndexOf("/") + 1);
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

// ── Pure helpers ──────────────────────────────────────────────────────────

/**
 * The number each block in a sibling list shows, or null for blocks that are
 * not numbered list items. A run of numbered items counts up from 1 (or from
 * the first item's `start`); any other block ends the run.
 */
export function listNumbers(blocks: JsonBlock[]): (number | null)[] {
  const out: (number | null)[] = [];
  let next = 0;
  let inRun = false;
  for (const block of blocks) {
    if (block.type !== "numberedListItem") {
      out.push(null);
      inRun = false;
      continue;
    }
    const start = Number(block.props?.start);
    if (!inRun) next = Number.isInteger(start) && start > 0 ? start : 1;
    out.push(next);
    next += 1;
    inRun = true;
  }
  return out;
}

/** Plain text of inline content (for code blocks and fallbacks). */
export function inlineText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((item) => {
      if (!item || typeof item !== "object") return "";
      const node = item as { type?: string; text?: unknown; content?: unknown };
      if (typeof node.text === "string") return node.text;
      if (node.type === "link") return inlineText(node.content);
      return "";
    })
    .join("");
}

interface TableCellData {
  content: unknown;
  header: boolean;
  colspan: number;
  className: string;
  style?: CSSProperties;
}

/** A BlockNote table's rows and cells, normalized (old cells are bare inline arrays). */
export function tableRows(content: unknown): { rows: TableCellData[][]; total: number } {
  const table = content && typeof content === "object" && !Array.isArray(content) ? (content as { rows?: unknown; headerRows?: unknown; headerCols?: unknown }) : null;
  const rawRows = Array.isArray(table?.rows) ? (table!.rows as unknown[]) : [];
  const headerRows = Number(table?.headerRows) || 0;
  const headerCols = Number(table?.headerCols) || 0;
  const rows = rawRows.map((raw, r) => {
    const cells = raw && typeof raw === "object" && Array.isArray((raw as { cells?: unknown }).cells) ? ((raw as { cells: unknown[] }).cells) : [];
    return cells.map((cell, c): TableCellData => {
      const header = r < headerRows || c < headerCols;
      if (Array.isArray(cell)) return { content: cell, header, colspan: 1, className: "" };
      const node = (cell ?? {}) as { content?: unknown; props?: Record<string, unknown> };
      const props = node.props ?? {};
      return {
        content: node.content ?? [],
        header,
        colspan: Math.max(1, Number(props.colspan) || 1),
        className: colorClasses(props.textColor, props.backgroundColor),
        style: alignStyle(props.textAlignment),
      };
    });
  });
  return { rows, total: rows.length };
}

// ── Inline content ────────────────────────────────────────────────────────

/** Pages by id, read without subscribing to save timestamps. */
function usePage(pageId: string) {
  return useAppStore(
    useShallow((state) => {
      const page = pageFromState(state, pageId);
      return page ? { id: page.id, title: page.title, icon: page.icon, kind: page.kind, data: page.kind === "custom" ? page.data : undefined } : null;
    }),
  );
}

function PageLinkChip({ pageId }: { pageId: string }) {
  const page = usePage(pageId);
  const trashed = useAppStore((state) => (page ? undefined : trashedFromState(state, pageId)?.title));
  if (!page) {
    return (
      <span className={`page-link ${trashed !== undefined ? "is-trashed" : "missing"}`} title={trashed !== undefined ? "In the trash" : "Deleted, or inside a trashed page"}>
        <span className="page-link-icon">{trashed !== undefined ? <Trash2 size={11} /> : <Link2Off size={11} />}</span>
        <span className="page-link-title">{trashed !== undefined ? trashed.trim() || "Untitled" : "Missing page"}</span>
      </span>
    );
  }
  return (
    <button type="button" className="page-link cpc-page-link" onPointerDown={stop} onClick={() => openPageOrExplain(page.id)} title={`Open ${titleOfPage(page)}`}>
      <span className="page-link-icon">
        <PageIcon value={page.icon} size={12} fallback={<KindIcon page={page} size={11} />} />
      </span>
      <span className="page-link-title">{titleOfPage(page)}</span>
    </button>
  );
}

function styled(text: ReactNode, styles: Record<string, unknown> | undefined, key: number): ReactNode {
  if (!styles) return <Fragment key={key}>{text}</Fragment>;
  let node: ReactNode = text;
  if (styles.code) node = <code className="cpc-code-inline">{node}</code>;
  if (styles.bold) node = <strong>{node}</strong>;
  if (styles.italic) node = <em>{node}</em>;
  if (styles.underline) node = <u>{node}</u>;
  if (styles.strike) node = <s>{node}</s>;
  const colors = colorClasses(styles.textColor, styles.backgroundColor);
  if (colors) node = <span className={`cpc-mark${colors}`}>{node}</span>;
  return <Fragment key={key}>{node}</Fragment>;
}

function Inline({ content }: { content: unknown }) {
  if (typeof content === "string") return <>{content}</>;
  if (!Array.isArray(content)) return null;
  return (
    <>
      {content.map((item, index) => {
        if (!item || typeof item !== "object") return null;
        const node = item as { type?: string; text?: unknown; styles?: Record<string, unknown>; href?: unknown; content?: unknown; props?: Record<string, unknown> };
        if (node.type === "link") {
          const href = typeof node.href === "string" ? node.href : "";
          return (
            <a
              key={index}
              className="cpc-link"
              href={href}
              title={href}
              onPointerDown={stop}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                if (href) openMarkdownLink(href);
              }}
            >
              <Inline content={node.content} />
            </a>
          );
        }
        if (node.type === "pageLink") return <PageLinkChip key={index} pageId={String(node.props?.pageId ?? "")} />;
        if (typeof node.text === "string") return styled(node.text, node.styles, index);
        return null;
      })}
    </>
  );
}

function hasInline(content: unknown): boolean {
  return Array.isArray(content) && content.some((item) => item && typeof item === "object" && ((item as { type?: string }).type !== "text" || !!(item as { text?: string }).text));
}

// ── Blocks ────────────────────────────────────────────────────────────────

interface BlockContext {
  pageId?: string;
  docJson: string;
}

function Children({ blocks, ctx, className = "" }: { blocks: JsonBlock[] | undefined; ctx: BlockContext; className?: string }) {
  if (!blocks?.length) return null;
  return (
    <div className={`cpc-children ${className}`}>
      <BlockList blocks={blocks} ctx={ctx} />
    </div>
  );
}

function BlockList({ blocks, ctx }: { blocks: JsonBlock[]; ctx: BlockContext }) {
  const numbers = listNumbers(blocks);
  return (
    <>
      {blocks.map((block, index) => (
        <BlockView key={block.id ?? index} block={block} ctx={ctx} number={numbers[index]} />
      ))}
    </>
  );
}

function Toggle({ head, children, className, hasChildren }: { head: ReactNode; children: ReactNode; className: string; hasChildren: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`${className}${open ? " is-open" : ""}`}>
      <div className="cpc-toggle-row">
        <button
          type="button"
          className={`cpc-toggle-button${hasChildren ? "" : " is-empty"}`}
          aria-expanded={open}
          aria-label={open ? "Collapse" : "Expand"}
          onPointerDown={stop}
          onClick={(event) => {
            event.stopPropagation();
            setOpen(!open);
          }}
        >
          <ChevronRight size={13} />
        </button>
        <div className="cpc-toggle-head">{head}</div>
      </div>
      {open ? hasChildren ? children : <div className="cpc-children cpc-toggle-empty">Empty toggle</div> : null}
    </div>
  );
}

function FileChip({ icon, url, name, caption }: { icon: ReactNode; url: string; name: string; caption: string }) {
  const label = name || (url ? fileNameOf(url) : "") || "No file";
  return (
    <div className="cpc-file">
      <span className="cpc-file-chip" title={url || undefined}>
        <span className="cpc-file-icon">{icon}</span>
        <span className="cpc-file-name">{label}</span>
      </span>
      {caption ? <div className="cpc-caption">{caption}</div> : null}
    </div>
  );
}

function MathView({ latex }: { latex: string }) {
  const html = useMemo(() => (latex.trim() ? renderTex(latex) : ""), [latex]);
  if (!html) return <div className="cpc-math is-empty">Empty equation</div>;
  return <div className="cpc-math canvas-scroll" dangerouslySetInnerHTML={{ __html: html }} />;
}

function Bookmark({ url, title, description }: { url: string; title: string; description: string }) {
  if (!url) return <div className="cpc-muted-chip">Empty bookmark</div>;
  const host = hostOf(url);
  return (
    <button type="button" className="cpc-bookmark" onPointerDown={stop} onClick={() => openMarkdownLink(url)} title={url}>
      <span className="cpc-bookmark-text">
        <span className="cpc-bookmark-title">{title.trim() || host}</span>
        {description.trim() ? <span className="cpc-bookmark-desc">{description}</span> : null}
        <span className="cpc-bookmark-host">
          <Favicon location={url} size={12} />
          <span>{host}</span>
        </span>
      </span>
    </button>
  );
}

function EmbedChip({ pageId, blockId }: { pageId: string; blockId: string }) {
  const page = usePage(pageId);
  return (
    <button type="button" className="cpc-muted-chip is-button" onPointerDown={stop} onClick={() => pageId && openPageOrExplain(pageId, blockId || undefined)} disabled={!page}>
      <span className="cpc-chip-icon">{page ? <PageIcon value={page.icon} size={12} fallback={<KindIcon page={page} size={12} />} /> : <Link2Off size={12} />}</span>
      <span className="cpc-chip-text">
        Embedded block from <strong>{page ? titleOfPage(page) : "a missing page"}</strong>
      </span>
    </button>
  );
}

function childrenOf(pages: PageMeta[], parentId: string): PageMeta[] {
  return pages.filter((page) => page.parentId === parentId && !page.deletedAt).sort((a, b) => a.position - b.position);
}

function Subpages({ pageId }: { pageId?: string }) {
  const children = useAppStore(useShallow((state) => (pageId ? childrenOf(state.pages, pageId) : [])));
  return (
    <div className="cpc-subpages">
      <div className="cpc-section-label">
        <ListTree size={12} /> Subpages{children.length ? <span className="cpc-count">{children.length}</span> : null}
      </div>
      {children.length ? (
        <div className="cpc-subpage-list">
          {children.slice(0, 12).map((child) => (
            <button key={child.id} type="button" className="cpc-subpage" onPointerDown={stop} onClick={() => openPageOrExplain(child.id)}>
              <span className="cpc-chip-icon"><PageIcon value={child.icon} size={12} fallback={<KindIcon page={child} size={12} />} /></span>
              <span className="cpc-chip-text">{titleOfPage(child)}</span>
            </button>
          ))}
          {children.length > 12 ? <span className="cpc-more">+{children.length - 12} more</span> : null}
        </div>
      ) : (
        <div className="cpc-empty-line">No subpages yet</div>
      )}
    </div>
  );
}

function Contents({ docJson }: { docJson: string }) {
  const headings = useMemo(() => {
    const out: { level: number; text: string }[] = [];
    for (const block of parseDocJson(docJson)) {
      if (block.type !== "heading") continue;
      const text = inlineText(block.content).trim();
      if (text) out.push({ level: Math.min(3, Math.max(1, Number(block.props?.level) || 1)), text });
    }
    return out;
  }, [docJson]);
  return (
    <div className="cpc-toc">
      <div className="cpc-section-label"><List size={12} /> Contents</div>
      {headings.length ? (
        headings.slice(0, 10).map((heading, index) => (
          <div key={index} className={`cpc-toc-item level-${heading.level}`}>{heading.text}</div>
        ))
      ) : (
        <div className="cpc-empty-line">No headings</div>
      )}
      {headings.length > 10 ? <span className="cpc-more">+{headings.length - 10} more</span> : null}
    </div>
  );
}

function CustomChip({ kind }: { kind: string }) {
  const { blockTypeMap } = useContributions();
  const def = blockTypeMap.get(kind);
  return (
    <div className="cpc-muted-chip">
      <span className="cpc-chip-icon">{def?.icon ? <PageIcon value={def.icon} size={12} fallback={<Blocks size={12} />} /> : <Blocks size={12} />}</span>
      <span className="cpc-chip-text">{def?.title || kind || "Custom block"}</span>
      {!def ? <span className="cpc-chip-note">unavailable</span> : null}
    </div>
  );
}

function CodeBlock({ block }: { block: JsonBlock }) {
  const text = inlineText(block.content);
  const lines = text.split("\n");
  const shown = lines.length > 14 ? lines.slice(0, 14).join("\n") : text;
  const language = codeLanguageId(block.props?.language);
  const name = CODE_LANGUAGES[language]?.name ?? (language && language !== "text" ? language : "");
  return (
    <div className="cpc-code">
      {name ? <span className="cpc-code-lang">{name}</span> : null}
      <pre className="canvas-scroll">
        <code>{shown || " "}</code>
      </pre>
      {lines.length > 14 ? <div className="cpc-code-more">+{lines.length - 14} more lines</div> : null}
    </div>
  );
}

const TABLE_ROWS = 6;

function TableBlock({ content }: { content: unknown }) {
  const { rows, total } = tableRows(content);
  if (!rows.length) return null;
  return (
    <div className="cpc-table-wrap canvas-scroll">
      <table className="cpc-table">
        <tbody>
          {rows.slice(0, TABLE_ROWS).map((cells, r) => (
            <tr key={r}>
              {cells.map((cell, c) => {
                const Tag = cell.header ? "th" : "td";
                return (
                  <Tag key={c} colSpan={cell.colspan > 1 ? cell.colspan : undefined} className={cell.className.trim() || undefined} style={cell.style}>
                    <Inline content={cell.content} />
                  </Tag>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {total > TABLE_ROWS ? <div className="cpc-table-more">+{total - TABLE_ROWS} more {total - TABLE_ROWS === 1 ? "row" : "rows"}</div> : null}
    </div>
  );
}

function DatabaseBlockView({ block }: { block: JsonBlock }) {
  const refs = parseRefs(block.props?.views);
  const databaseId = String(block.props?.databaseId || refs[0]?.db || "");
  const viewId = refs.find((ref) => ref.db === databaseId)?.view;
  return (
    <div className="cpc-db-block">
      <DatabaseCard databaseId={databaseId} viewId={viewId} compact />
    </div>
  );
}

function BlockView({ block, ctx, number }: { block: JsonBlock; ctx: BlockContext; number: number | null }) {
  const props = block.props ?? {};
  const type = block.type ?? "paragraph";
  const colors = colorClasses(props.textColor, props.backgroundColor);
  const style = alignStyle(props.textAlignment);
  const content = <Inline content={block.content} />;
  const children = block.children ?? [];

  switch (type) {
    case "paragraph":
      return (
        <div className={`cpc-block cpc-paragraph${colors}`} style={style}>
          {hasInline(block.content) ? <p className="cpc-text">{content}</p> : <p className="cpc-text cpc-blank" aria-hidden="true" />}
          <Children blocks={children} ctx={ctx} />
        </div>
      );
    case "heading": {
      const level = Math.min(3, Math.max(1, Number(props.level) || 1));
      const Tag = `h${level}` as "h1" | "h2" | "h3";
      const head = <Tag className="cpc-heading-text">{content}</Tag>;
      if (props.isToggleable === true || props.isToggleable === "true") {
        return (
          <Toggle className={`cpc-block cpc-heading level-${level} cpc-toggle${colors}`} head={head} hasChildren={children.length > 0}>
            <Children blocks={children} ctx={ctx} />
          </Toggle>
        );
      }
      return (
        <div className={`cpc-block cpc-heading level-${level}${colors}`} style={style}>
          {head}
          <Children blocks={children} ctx={ctx} />
        </div>
      );
    }
    case "bulletListItem":
    case "numberedListItem":
      return (
        <div className={`cpc-block cpc-list-item${colors}`} style={style}>
          <div className="cpc-list-row">
            <span className={`cpc-marker${type === "numberedListItem" ? " is-number" : ""}`} aria-hidden="true">
              {type === "numberedListItem" ? `${number ?? 1}.` : <span className="cpc-bullet" />}
            </span>
            <p className="cpc-text">{content}</p>
          </div>
          <Children blocks={children} ctx={ctx} className="is-list" />
        </div>
      );
    case "checkListItem": {
      const checked = props.checked === true || props.checked === "true";
      return (
        <div className={`cpc-block cpc-list-item cpc-check${checked ? " is-checked" : ""}${colors}`} style={style}>
          <div className="cpc-list-row">
            <span className="cpc-marker" aria-hidden="true">
              <span className={`cpc-checkbox${checked ? " is-checked" : ""}`}>{checked ? <Check size={10} strokeWidth={3} /> : null}</span>
            </span>
            <p className="cpc-text" aria-label={checked ? "Done" : undefined}>{content}</p>
          </div>
          <Children blocks={children} ctx={ctx} className="is-list" />
        </div>
      );
    }
    case "toggleListItem":
      return (
        <Toggle className={`cpc-block cpc-toggle${colors}`} head={<p className="cpc-text">{content}</p>} hasChildren={children.length > 0}>
          <Children blocks={children} ctx={ctx} className="is-list" />
        </Toggle>
      );
    case "quote":
      return (
        <div className={`cpc-block cpc-quote${colors}`} style={style}>
          <p className="cpc-text">{content}</p>
          <Children blocks={children} ctx={ctx} />
        </div>
      );
    case "codeBlock":
      return (
        <div className="cpc-block">
          <CodeBlock block={block} />
        </div>
      );
    case "divider":
      return <hr className={`cpc-block cpc-divider divider-rule${colors}`} data-line-style={dividerStyleOf(block.props?.lineStyle)} />;
    case "table":
      return (
        <div className="cpc-block">
          <TableBlock content={block.content} />
        </div>
      );
    case "image": {
      const url = String(props.url ?? "");
      const caption = String(props.caption ?? "");
      return (
        <figure className="cpc-block cpc-image" style={style}>
          {url ? (
            <img src={url} alt={caption || String(props.name ?? "")} loading="lazy" draggable={false} />
          ) : (
            <div className="cpc-image-empty"><ImageIcon size={16} /> No image</div>
          )}
          {caption ? <figcaption className="cpc-caption">{caption}</figcaption> : null}
        </figure>
      );
    }
    case "video":
    case "audio":
    case "file":
    case "pdf": {
      const icon = type === "video" ? <Film size={13} /> : type === "audio" ? <Music size={13} /> : type === "pdf" ? <FileText size={13} /> : <Paperclip size={13} />;
      return (
        <div className="cpc-block">
          <FileChip icon={icon} url={String(props.url ?? "")} name={String(props.name ?? "")} caption={String(props.caption ?? "")} />
        </div>
      );
    }
    case "callout":
      return (
        <div className="cpc-block">
          <div className={`cpc-callout tone-${String(props.tone || "default")}`}>
            <span className="cpc-callout-icon" aria-hidden="true">{String(props.icon || "💡")}</span>
            <div className="cpc-callout-text">
              <p className="cpc-text">{content}</p>
              <Children blocks={children} ctx={ctx} />
            </div>
          </div>
        </div>
      );
    case "math":
      return (
        <div className="cpc-block">
          <MathView latex={String(props.latex ?? "")} />
        </div>
      );
    case "bookmark":
      return (
        <div className="cpc-block">
          <Bookmark url={String(props.url ?? "")} title={String(props.title ?? "")} description={String(props.description ?? "")} />
        </div>
      );
    case "blockEmbed":
      return (
        <div className="cpc-block">
          <EmbedChip pageId={String(props.pageId ?? "")} blockId={String(props.blockId ?? "")} />
        </div>
      );
    case "subpages":
      return (
        <div className="cpc-block">
          <Subpages pageId={ctx.pageId} />
        </div>
      );
    case "toc":
      return (
        <div className="cpc-block">
          <Contents docJson={ctx.docJson} />
        </div>
      );
    case "database":
      return (
        <div className="cpc-block">
          <DatabaseBlockView block={block} />
        </div>
      );
    case "custom":
      return (
        <div className="cpc-block">
          <CustomChip kind={String(props.kind ?? "")} />
        </div>
      );
    default: {
      const text = hasInline(block.content);
      if (!text && !children.length) return null;
      return (
        <div className={`cpc-block cpc-paragraph${colors}`} style={style}>
          {text ? <p className="cpc-text">{content}</p> : null}
          <Children blocks={children} ctx={ctx} />
        </div>
      );
    }
  }
}

/**
 * The start of a page's BlockNote document, drawn like the editor at card
 * scale. `pageId` (the page the document belongs to) fills a Subpages block.
 */
export function PageBlocks({ docJson, maxBlocks, pageId }: { docJson: string; maxBlocks?: number; pageId?: string }) {
  const blocks = useMemo(() => previewBlocks(docJson, maxBlocks ?? 24, 2400), [docJson, maxBlocks]);
  const ctx = useMemo(() => ({ pageId, docJson }), [pageId, docJson]);
  if (!blocks.length) return <p className="cpc-empty-line cpc-blocks-empty">Empty page</p>;
  return (
    <div className="cpc-blocks">
      <BlockList blocks={blocks} ctx={ctx} />
    </div>
  );
}

// ── Database card ─────────────────────────────────────────────────────────

export type CardLayout = "table" | "board" | "list" | "gallery";

const LAYOUTS: { id: CardLayout; name: string; icon: (size: number) => ReactNode }[] = [
  { id: "table", name: "Table", icon: (size) => <Table2 size={size} /> },
  { id: "board", name: "Board", icon: (size) => <Columns3 size={size} /> },
  { id: "list", name: "List", icon: (size) => <List size={size} /> },
  { id: "gallery", name: "Gallery", icon: (size) => <LayoutGrid size={size} /> },
];

function layoutOf(type: ViewType): CardLayout {
  return type === "board" || type === "list" || type === "gallery" ? type : "table";
}

function entries(count: number): string {
  return `${count} ${count === 1 ? "entry" : "entries"}`;
}

/** The width of an element in layout pixels (unaffected by the canvas zoom transform). */
function useWidth<T extends HTMLElement>(): [RefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    setWidth(element.offsetWidth);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

/**
 * A live mini database for a canvas card. `compact` (a collection inside a
 * page card) shows the database's name instead of the view tabs and drops
 * the layout switcher. Safe for any id: only a database page reads its rows.
 */
export function DatabaseCard(props: { databaseId: string; viewId?: string; layout?: CardLayout; compact?: boolean; onPick?: (patch: { viewId?: string; layout?: CardLayout }) => void }) {
  const { databaseId } = props;
  const state = useAppStore(
    useShallow((app) => {
      const meta = pageFromState(app, databaseId);
      if (meta) return { kind: kindOf(meta), trashed: !!meta.deletedAt, title: meta.title };
      const trashed = trashedFromState(app, databaseId);
      return trashed ? { kind: kindOf(trashed), trashed: true, title: trashed.title } : null;
    }),
  );
  if (!databaseId || !state) return <p className="cpc-db-missing">This collection no longer exists.</p>;
  if (state.trashed) return <p className="cpc-db-missing">“{state.title.trim() || "Untitled"}” is in the trash.</p>;
  if (state.kind !== "database") return <p className="cpc-db-missing">This page is not a collection.</p>;
  return <DatabaseCardBody {...props} />;
}

function DatabaseCardBody({ databaseId, viewId, layout: layoutProp, compact, onPick }: { databaseId: string; viewId?: string; layout?: CardLayout; compact?: boolean; onPick?: (patch: { viewId?: string; layout?: CardLayout }) => void }) {
  const db = useDatabase(databaseId);
  const { schema, meta } = db;
  const [ref, width] = useWidth<HTMLDivElement>();
  const tabs = useMemo(() => {
    const shared = schema.views.filter((view) => !view.owner);
    const picked = viewId ? schema.views.find((view) => view.id === viewId) : undefined;
    return picked && picked.owner ? [picked, ...shared] : shared.length ? shared : schema.views;
  }, [schema.views, viewId]);
  const view: DatabaseView = useMemo(
    () => (viewId ? schema.views.find((item) => item.id === viewId) : undefined) ?? tabs[0] ?? newView("table", schema),
    [schema, tabs, viewId],
  );
  const rows = useMemo(() => applyView(db.rows, schema, view, ""), [db.rows, schema, view]);
  const layout = layoutProp ?? layoutOf(view.type);
  const [adding, setAdding] = useState(false);

  const open = (rowId: string) => void openRowIn(view.openIn ?? "modal", rowId, rows.map((row) => row.id));
  async function add() {
    if (adding) return;
    setAdding(true);
    try {
      const seed = seedForView(schema, view);
      const templateId = defaultTemplateId(schema, view, db.templates);
      if (templateId) await addRowFromTemplate(databaseId, templateId, seed.values, { fallbackTitle: seed.title });
      else await db.addRow(seed.values, seed.title);
    } finally {
      setAdding(false);
    }
  }

  const count = rows.length === db.rows.length ? entries(rows.length) : `${rows.length} of ${entries(db.rows.length)}`;
  const addButton = (
    <button type="button" className="cpc-icon-button" title="New entry" aria-label="New entry" onPointerDown={stop} onClick={() => void add()} disabled={adding}>
      <Plus size={14} />
    </button>
  );

  let body: ReactNode;
  if (!db.rows.length) {
    body = (
      <div className="cpc-db-empty">
        <span className="cpc-db-empty-icon"><Table2 size={18} /></span>
        <span className="cpc-db-empty-title">No entries yet</span>
        <span className="cpc-db-empty-hint">Add the first one to {meta?.title.trim() || "this collection"}.</span>
        <button type="button" className="cpc-button" onPointerDown={stop} onClick={() => void add()} disabled={adding}>
          <Plus size={13} /> New entry
        </button>
      </div>
    );
  } else if (!rows.length) {
    body = (
      <div className="cpc-db-empty">
        <span className="cpc-db-empty-title">No entries match “{view.name}”</span>
        <span className="cpc-db-empty-hint">Its filters hide all {entries(db.rows.length)}.</span>
      </div>
    );
  } else if (layout === "board") {
    body = <BoardLayout db={db} view={view} rows={rows} open={open} />;
  } else if (layout === "list") {
    body = <ListLayout db={db} view={view} rows={rows} open={open} />;
  } else if (layout === "gallery") {
    body = <GalleryLayout db={db} view={view} rows={rows} open={open} width={width} />;
  } else {
    body = <TableLayout db={db} view={view} rows={rows} open={open} width={width} />;
  }

  const more = layout !== "board" && rows.length > LIMITS[layout] ? (
    <button type="button" className="cpc-db-all" onPointerDown={stop} onClick={() => openPageOrExplain(databaseId)}>
      Show all {rows.length} in the database <ArrowUpRight size={12} />
    </button>
  ) : null;

  return (
    <div ref={ref} className={`cpc-db layout-${layout}${compact ? " is-compact" : ""}`}>
      <div className="cpc-db-head">
        {compact ? (
          <button type="button" className="cpc-db-name" onPointerDown={stop} onClick={() => openPageOrExplain(databaseId)} title="Open collection">
            <span className="cpc-chip-icon"><PageIcon value={meta?.icon} size={13} fallback={<Table2 size={13} />} /></span>
            <span className="cpc-chip-text">{meta?.title.trim() || "Untitled"}</span>
            {tabs.length > 1 || view.owner ? <span className="cpc-db-view-name">· {view.name}</span> : null}
          </button>
        ) : (
          <div className="cpc-db-tabs canvas-scroll" role="tablist">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={tab.id === view.id}
                className={`cpc-db-tab${tab.id === view.id ? " is-active" : ""}`}
                onPointerDown={stop}
                onClick={() => onPick?.({ viewId: tab.id })}
              >
                <ViewGlyph view={tab} size={12} />
                <span>{tab.name}</span>
              </button>
            ))}
          </div>
        )}
        <span className="cpc-db-count">{count}</span>
        {!compact ? (
          <span className="cpc-db-layouts" role="group" aria-label="Layout">
            {LAYOUTS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`cpc-icon-button${item.id === layout ? " is-active" : ""}`}
                title={item.name}
                aria-label={item.name}
                aria-pressed={item.id === layout}
                onPointerDown={stop}
                onClick={() => onPick?.({ layout: item.id })}
              >
                {item.icon(13)}
              </button>
            ))}
          </span>
        ) : null}
        {addButton}
      </div>
      {body}
      {more}
    </div>
  );
}

const LIMITS: Record<CardLayout, number> = { table: 12, list: 10, gallery: 6, board: 5 };

interface LayoutProps {
  db: DatabaseApi;
  view: DatabaseView;
  rows: DatabaseRow[];
  open: (rowId: string) => void;
}

function RowTitle({ row, view, onOpen }: { row: DatabaseRow; view: DatabaseView; onOpen: () => void }) {
  const icon = view.showIcons !== false;
  return (
    <button type="button" className="cpc-row-title" onPointerDown={stop} onClick={onOpen} title={row.meta.title || "Untitled"}>
      {icon ? <span className="cpc-row-icon"><PageIcon value={row.meta.icon} size={13} fallback={<FileText size={13} />} /></span> : null}
      <span className={`cpc-row-title-text${row.meta.title.trim() ? "" : " is-untitled"}`}>{row.meta.title.trim() || "Untitled"}</span>
    </button>
  );
}

function TableLayout({ db, view, rows, open, width }: LayoutProps & { width: number }) {
  const ids = visiblePropertyIds(db.schema, view).filter((id) => id !== TITLE_ID);
  // About 120px a column after the title; never fewer than one, never more than four.
  const fit = width ? Math.max(1, Math.min(4, Math.floor((width - 150) / 120))) : 3;
  const properties = ids.slice(0, fit).map((id) => propertyById(db.schema, id)).filter((property): property is Property => !!property);
  const hidden = ids.length - properties.length;
  const shown = rows.slice(0, LIMITS.table);
  return (
    <div className="cpc-table-wrap cpc-db-table-wrap canvas-scroll">
      <table className="cpc-db-table">
        <colgroup>
          <col className="cpc-col-title" />
          {properties.map((property) => <col key={property.id} />)}
        </colgroup>
        <thead>
          <tr>
            <th>
              <span className="cpc-th">
                <PropertyIcon type="text" size={12} typeOnly />
                <span className="cpc-th-name">{db.schema.titleName || "Name"}</span>
              </span>
            </th>
            {properties.map((property, index) => (
              <th key={property.id}>
                <span className="cpc-th">
                  <PropertyIcon property={property} size={12} />
                  <span className="cpc-th-name">{property.name}</span>
                  {hidden > 0 && index === properties.length - 1 ? <span className="cpc-th-more" title={`${hidden} more ${hidden === 1 ? "property" : "properties"}`}>+{hidden}</span> : null}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map((row) => (
            <tr key={row.id}>
              <td className="cpc-td-title">
                <RowTitle row={row} view={view} onOpen={() => open(row.id)} />
              </td>
              {properties.map((property) => (
                <td key={property.id} className={`cpc-td type-${property.type}`} onPointerDown={stop}>
                  <span className="cpc-cell"><CellDisplay property={property} row={row} compact db={db} /></span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The property a board groups by: the view's, or the first select / status. */
function boardProperty(db: DatabaseApi, view: DatabaseView): Property | undefined {
  const chosen = view.groupBy ? propertyById(db.schema, view.groupBy) : undefined;
  if (chosen && canGroupBy(chosen)) return chosen;
  return db.schema.properties.find((property) => property.type === "status") ?? db.schema.properties.find((property) => property.type === "select");
}

function PropertyLines({ db, view, row, hide, max }: { db: DatabaseApi; view: DatabaseView; row: DatabaseRow; hide?: string; max: number }) {
  const lines = cardLines(db, view, row, hide).filled.slice(0, max);
  if (!lines.length) return null;
  return (
    <div className="cpc-props">
      {lines.map((property) => (
        <span key={property.id} className={`cpc-prop type-${property.type}`} title={property.name} onPointerDown={stop}>
          <CellDisplay property={property} row={row} compact db={db} />
        </span>
      ))}
    </div>
  );
}

function BoardLayout({ db, view, rows, open }: LayoutProps) {
  const property = boardProperty(db, view);
  const hiddenGroups = new Set(view.hiddenGroups ?? []);
  const groups = groupRows(rows, property).filter((group) => !hiddenGroups.has(group.id) && !(group.id === NO_GROUP && !group.rows.length && property));
  const status = property?.type === "status";
  return (
    <div className="cpc-board canvas-scroll">
      {groups.map((group) => (
        <div key={group.id} className={`cpc-board-col${view.colorColumns ? ` is-tinted tone-${group.color}` : ""}`}>
          <div className="cpc-board-head">
            {property ? (
              group.option ? <OptionChip option={group.option} status={status} /> : <OptionChip color={group.color}>{group.name}</OptionChip>
            ) : (
              <span className="cpc-board-all">{group.name}</span>
            )}
            <span className="cpc-count">{group.rows.length}</span>
          </div>
          <div className="cpc-board-cards">
            {group.rows.slice(0, LIMITS.board).map((row) => (
              <div key={row.id} className="cpc-board-card">
                <RowTitle row={row} view={view} onOpen={() => open(row.id)} />
                <PropertyLines db={db} view={view} row={row} hide={property?.id} max={2} />
              </div>
            ))}
            {group.rows.length > LIMITS.board ? <div className="cpc-more">+{group.rows.length - LIMITS.board} more</div> : null}
            {!group.rows.length ? <div className="cpc-board-none">No entries</div> : null}
          </div>
        </div>
      ))}
    </div>
  );
}

function ListLayout({ db, view, rows, open }: LayoutProps) {
  return (
    <div className="cpc-list">
      {rows.slice(0, LIMITS.list).map((row) => (
        <div key={row.id} className="cpc-list-entry">
          <RowTitle row={row} view={{ ...view, showIcons: true }} onOpen={() => open(row.id)} />
          <PropertyLines db={db} view={view} row={row} max={2} />
        </div>
      ))}
    </div>
  );
}

function GalleryLayout({ db, view, rows, open, width }: LayoutProps & { width: number }) {
  const columns = width && width < 300 ? 2 : width >= 520 ? 3 : 2;
  return (
    <div className="cpc-gallery" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
      {rows.slice(0, LIMITS.gallery).map((row) => {
        const cover = view.cardPreview === "none" ? undefined : coverStyle(row.meta.cover);
        return (
          <div key={row.id} className="cpc-gallery-card">
            {view.cardPreview !== "none" ? (
              <button type="button" className={`cpc-gallery-cover${cover ? "" : " is-plain"}`} style={cover} onPointerDown={stop} onClick={() => open(row.id)} aria-label={`Open ${row.meta.title || "Untitled"}`} tabIndex={-1}>
                {!cover ? <PageIcon value={row.meta.icon} size={22} fallback={<FileText size={18} />} /> : null}
              </button>
            ) : null}
            <div className="cpc-gallery-body">
              <RowTitle row={row} view={view} onOpen={() => open(row.id)} />
              <PropertyLines db={db} view={view} row={row} max={1} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ── Folder card ───────────────────────────────────────────────────────────

const KIND_NAMES: Record<string, string> = { page: "Page", folder: "Folder", database: "Collection", canvas: "Canvas", custom: "Item" };
const FOLDER_LIMIT = 10;

/** A folder's items, in tree order; each opens on click. */
export function FolderCard({ folderId }: { folderId: string }) {
  const exists = useAppStore((state) => !!pageFromState(state, folderId));
  const children = useAppStore(useShallow((state) => childrenOf(state.pages, folderId)));
  if (!exists) return <p className="cpc-db-missing">This folder no longer exists.</p>;
  if (!children.length) {
    return (
      <div className="cpc-folder">
        <p className="cpc-empty-line">Empty folder</p>
      </div>
    );
  }
  return (
    <div className="cpc-folder">
      {children.slice(0, FOLDER_LIMIT).map((child) => (
        <button key={child.id} type="button" className="cpc-folder-item" onPointerDown={stop} onClick={() => openPageOrExplain(child.id)}>
          <span className="cpc-row-icon"><PageIcon value={child.icon} size={14} fallback={<KindIcon page={child} size={14} />} /></span>
          <span className={`cpc-row-title-text${child.title.trim() ? "" : " is-untitled"}`}>{titleOfPage(child)}</span>
          <span className="cpc-folder-kind">{KIND_NAMES[kindOf(child)] ?? "Page"}</span>
        </button>
      ))}
      {children.length > FOLDER_LIMIT ? (
        <button type="button" className="cpc-db-all" onPointerDown={stop} onClick={() => openPageOrExplain(folderId)}>
          +{children.length - FOLDER_LIMIT} more <ArrowUpRight size={12} />
        </button>
      ) : null}
    </div>
  );
}
