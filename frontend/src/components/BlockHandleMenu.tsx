import { BlockInsertLines, writeInsertGeometry } from "./BlockInsertLines";
import { ContributedMenuItems } from "./ContributedMenuItems";
import { useHideHandlesWhileTyping } from "./handlesWhileTyping";
import { useAppStore } from "../store";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import type { Block } from "@blocknote/core";
import { SideMenuExtension } from "@blocknote/core/extensions";
import {
  DragHandleMenu,
  SideMenu,
  SideMenuController,
  TableHandlesController,
  TableColumnHeaderItem,
  TableRowHeaderItem,
  blockTypeSelectItems,
  useBlockNoteEditor,
  useComponentsContext,
  useExtension,
  useExtensionState,
  usePortalElement,
  type FloatingUIOptions,
  type SideMenuProps,
} from "@blocknote/react";
import { ArrowDown, ArrowUp, Copy, FileInput, FilePlus2, Lightbulb, Link, Palette, Repeat2, Shapes, Trash2 } from "lucide-react";
import {
  canMoveBlocks,
  containsBlockType,
  duplicateBlocks,
  existingBlocks,
  extractToPage,
  hasInlineContent,
  moveBlocks,
  removeBlocks,
  requestMoveBlocks,
  setBlocksColor,
  setDividerStyle,
  targetBlockIds,
  turnBlocksInto,
  type ColorKind,
} from "../lib/blockActions";
import { selectBlocks, selectedBlockIds } from "../lib/blockSelection";
import { pageHref } from "../lib/pageHref";
import { BLOCK_COLORS as COLORS, MOD, SHIFT, colorName, isItemFor, typeName } from "../lib/blockMenu";
import { DIVIDER_STYLES, allDividers, dividerStyleOf } from "./DividerBlock";

type AnyBlock = Block<any, any, any>;


/**
 * The block side menu: one handle (drag to move, click for the block menu) and
 * the insert lines on the block's top and bottom edges.
 */
export function NoteralSideMenu(props: SideMenuProps) {
  return (
    <SideMenu {...props} dragHandleMenu={BlockHandleMenu}>
      <BlockInsertLines />
      <BlockHandleButton />
    </SideMenu>
  );
}

/**
 * The handle's mark: a 2×3 grid of dots, the familiar "take hold here" grip,
 * drawn on whole pixels so it stays crisp at 1x.
 */
const GRIP_DOTS: [number, number][] = [[6, 4], [10, 4], [6, 8], [10, 8], [6, 12], [10, 12]];

function GripIcon() {
  return (
    <svg className="block-handle-icon" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      {GRIP_DOTS.map(([cx, cy]) => <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="1.25" />)}
    </svg>
  );
}

/**
 * BlockNote's drag handle with Noteral's grip: draggable, opens the block menu
 * on click, freezes the side menu while that menu is open.
 */
function BlockHandleButton() {
  const Components = useComponentsContext()!;
  const portalElement = useContext(MenuPortalContext);
  const sideMenu = useExtension(SideMenuExtension);
  const block = useExtensionState(SideMenuExtension, { selector: (state) => state?.block }) as AnyBlock | undefined;
  if (!block) return null;
  return (
    <Components.Generic.Menu.Root
      onOpenChange={(open: boolean) => (open ? sideMenu.freezeMenu() : sideMenu.unfreezeMenu())}
      position="left"
      portalElement={portalElement}
    >
      <Components.Generic.Menu.Trigger>
        <Components.SideMenu.Button
          label="Drag to move · Click for options"
          draggable
          onDragStart={(event) => sideMenu.blockDragStart(event, block)}
          onDragEnd={() => sideMenu.blockDragEnd()}
          className="bn-button block-handle"
          icon={<GripIcon />}
        />
      </Components.Generic.Menu.Trigger>
      <BlockHandleMenu />
    </Components.Generic.Menu.Root>
  );
}

type FloatingMiddleware = Exclude<NonNullable<NonNullable<FloatingUIOptions["useFloatingOptions"]>["middleware"]>[number], false | null | undefined>;

/** The element BlockNote positions the side menu against (the block's DOM). */
function referenceElement(reference: unknown): Element | undefined {
  if (reference instanceof Element) return reference;
  return (reference as { contextElement?: Element } | undefined)?.contextElement;
}

/** Top edge (viewport px) of the part of `element` its scroll containers show. */
function visibleTop(element: Element): number {
  let top = 0;
  for (let node = element.parentElement; node; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY;
    if (overflow === "auto" || overflow === "scroll" || overflow === "overlay") top = Math.max(top, node.getBoundingClientRect().top);
  }
  return top;
}

/** Centre (viewport px) of an element's first line of text. */
function firstLineMiddle(element: Element): number {
  const style = getComputedStyle(element);
  const fontSize = parseFloat(style.fontSize) || 16;
  const lineHeight = parseFloat(style.lineHeight) || fontSize * 1.3;
  return element.getBoundingClientRect().top + (parseFloat(style.paddingTop) || 0) + (parseFloat(style.borderTopWidth) || 0) + lineHeight / 2;
}

/**
 * Where the handle should line up inside a block: the middle of its first
 * line of text, or of the title row for a database. Headings carry their
 * spacing as top padding and code blocks pad their box, so centring on the
 * block (or using BlockNote's fixed per-level offsets, tuned for its own CSS)
 * leaves the six dots above or below the text.
 */
export function handleAnchorMiddle(block: Element): number | undefined {
  const content = block.matches(".bn-block-content") ? block : block.querySelector(".bn-block-content");
  if (!content) return undefined;
  const inline = content.querySelector(".bn-inline-content");
  if (inline && !inline.closest("table")) return firstLineMiddle(inline);
  // A divider has no text: centre on its line (the block's padding is not even around it).
  const rule = content.matches('[data-content-type="divider"]') ? content.querySelector("hr") : null;
  if (rule) {
    const rect = rule.getBoundingClientRect();
    return rect.top + rect.height / 2;
  }
  const anchor = content.querySelector("[data-handle-anchor], .db-inline-title, tr");
  if (anchor) {
    const rect = anchor.getBoundingClientRect();
    return rect.top + Math.min(rect.height, 32) / 2;
  }
  return undefined;
}

/** Lines the side menu up with the first line of the hovered block. */
const alignToFirstLine: FloatingMiddleware = {
  name: "noteralAlignToFirstLine",
  fn: ({ rects, elements }) => {
    const element = referenceElement(elements.reference);
    const middle = element && handleAnchorMiddle(element);
    if (middle === undefined || !element) return {};
    // Viewport px → floating coordinates (`rects` are relative to the offset parent).
    const shift = rects.reference.y - elements.reference.getBoundingClientRect().top;
    const aligned = middle + shift - rects.floating.height / 2;
    return Number.isFinite(aligned) ? { y: aligned } : {};
  },
};

/**
 * Keeps the handle of a tall block (a database) beside the block's visible
 * part. The menu sits at the block's top, so once that top scrolls out of view
 * it would float over whatever is above the scroll container.
 */
const keepInView: FloatingMiddleware = {
  name: "noteralKeepInView",
  fn: ({ y, rects, elements }) => {
    const element = referenceElement(elements.reference);
    if (!element) return {};
    // Viewport px → floating coordinates (`rects` are relative to the offset parent).
    const shift = rects.reference.y - elements.reference.getBoundingClientRect().top;
    const min = visibleTop(element) + shift + 4;
    const max = rects.reference.y + rects.reference.height - rects.floating.height;
    return { y: Math.max(y, Math.min(min, max)) };
  },
};

/**
 * Tells the insert lines where the block's edges are, relative to the menu's
 * final position. Runs last, so it sees where the menu actually lands.
 */
const insertLineGeometry: FloatingMiddleware = {
  name: "noteralInsertLines",
  fn: ({ x, y, rects, elements }) => {
    writeInsertGeometry(elements.floating, {
      top: rects.reference.y - y,
      bottom: rects.reference.y + rects.reference.height - y,
      blockLeft: rects.reference.x - x,
      blockWidth: rects.reference.width,
    });
    // A tall block scrolled past its top: "add above" would land out of
    // sight, so that line steps aside (styles.css, `data-top-hidden`).
    const element = referenceElement(elements.reference);
    const hidden = !!element && element.getBoundingClientRect().top < visibleTop(element) - 1;
    if (hidden) elements.floating.dataset.topHidden = "";
    else delete elements.floating.dataset.topHidden;
    return {};
  },
};

// Passing middleware replaces BlockNote's own (an offset with fixed heading
// nudges), so the alignment here covers every block type.
const blockOptions: Partial<FloatingUIOptions> = { useFloatingOptions: { middleware: [alignToFirstLine, insertLineGeometry] } };
/** Blocks often taller than the pane: their handle follows the visible part instead of leaving with the block's top. */
const TALL_BLOCKS = new Set(["database", "table"]);
const tallBlockOptions: Partial<FloatingUIOptions> = { useFloatingOptions: { middleware: [alignToFirstLine, keepInView, insertLineGeometry] } };

/**
 * The page whose editor the side menu belongs to. With split panes the active
 * page can be another pane's, so the menu reads it from here.
 */
const SideMenuPageContext = createContext<string | undefined>(undefined);

/** Where the block menu opens: the editor's own portal, outside the clipped handle layer. */
const MenuPortalContext = createContext<HTMLElement | null>(null);

/**
 * The editor's in-page controls: the block side menu (aligned to each block's
 * first line, kept in view on database blocks) and the table handles.
 *
 * They render into a layer inside the page's scroll pane, which positions
 * them (it is `position: relative`), so the pane clips them: a handle of a
 * block scrolled under the pane's edge, or a table's add-row/column button,
 * never paints over the tab bar, the page header, a sidebar or the next split
 * pane. The block menu itself still opens in the editor's portal, so a long
 * menu is not cut off by the pane.
 */
export function NoteralSideMenuController({ pageId }: { pageId?: string }) {
  const type = useExtensionState(SideMenuExtension, { selector: (state) => state?.block?.type }) as string | undefined;
  const menuPortal = usePortalElement();
  // Inside the editor's container, so BlockNote already counts it as editor UI.
  const [layer, setLayer] = useState<HTMLElement | null>(null);
  useHideHandlesWhileTyping(layer);
  return (
    <SideMenuPageContext.Provider value={pageId}>
      <MenuPortalContext.Provider value={menuPortal}>
        <div className="editor-handle-layer" ref={setLayer} />
        {layer ? (
          <>
            <SideMenuController sideMenu={NoteralSideMenu} floatingUIOptions={type && TALL_BLOCKS.has(type) ? tallBlockOptions : blockOptions} portalElement={layer} />
            <TableHandlesController portalElement={layer} />
          </>
        ) : null}
      </MenuPortalContext.Provider>
    </SideMenuPageContext.Provider>
  );
}

/**
 * The menu behind the six dots. It acts on the block selection when the block
 * is part of it, otherwise on that one block — which it selects while open, so
 * it's always clear what the menu will change.
 */
export function BlockHandleMenu() {
  const editor = useBlockNoteEditor<any, any, any>();
  const Components = useComponentsContext()!;
  const block = useExtensionState(SideMenuExtension, { selector: (state) => state?.block }) as AnyBlock | undefined;
  const editorPageId = useContext(SideMenuPageContext);

  const ids = useMemo(() => (block ? targetBlockIds(editor, block.id) : []), [editor, block]);

  if (!block) return <DragHandleMenu>{null}</DragHandleMenu>;

  const blocks = existingBlocks(editor, ids);
  const textBlocks = blocks.filter(hasInlineContent);
  const allText = blocks.length > 0 && textBlocks.length === blocks.length;
  const typeItems = [
    ...blockTypeSelectItems(editor),
    // Noteral's own text block; BlockNote's list only knows the defaults.
    { name: "Callout", type: "callout", icon: Lightbulb as unknown as ReturnType<typeof blockTypeSelectItems>[number]["icon"] },
  ].filter((item) => item.type in editor.schema.blockSchema);
  const current = typeItems.find((item) => isItemFor(item, blocks));
  const colorable = (kind: ColorKind) => blocks.some((b) => kind in (b.props as object));
  const heading = blocks.length > 1 ? `${blocks.length} blocks` : (current?.name ?? typeName(block));
  const Item = Components.Generic.Menu.Item;
  const pageId = editorPageId ?? activePageId();
  // A collection block is the collection itself; moving it would orphan its rows' home.
  const canExtract = !!pageId && editor.isEditable && blocks.length > 0 && !containsBlockType(blocks, ["database"]);

  const copyBlockLink = () => {
    if (!pageId) return;
    const notify = useAppStore.getState().notify;
    void navigator.clipboard
      ?.writeText(pageHref(pageId, block.id))
      .then(() => notify("Link copied", "success"))
      .catch(() => notify("Couldn't copy the link.", "error"));
  };

  const turnIntoPage = () => {
    if (!pageId) return;
    const state = useAppStore.getState();
    void extractToPage(editor, ids, pageId, { extract: state.extractBlocksToPage, notify: state.notify });
  };

  return (
    <DragHandleMenu>
      <SelectWhileOpen blockId={block.id} />
      <Components.Generic.Menu.Label className="bn-menu-label handle-menu-heading">{heading}</Components.Generic.Menu.Label>

      {allText && typeItems.length > 0 && (
        <Components.Generic.Menu.Root position="right" sub portalElement={null}>
          <Components.Generic.Menu.Trigger sub>
            <Item className="bn-menu-item handle-menu-item" subTrigger icon={<Repeat2 size={16} />}>
              Turn into
            </Item>
          </Components.Generic.Menu.Trigger>
          <Components.Generic.Menu.Dropdown sub className="bn-menu-dropdown handle-menu-dropdown">
            {typeItems.map((item) => {
              const Icon = item.icon;
              return (
                <Item
                  key={`${item.type}-${JSON.stringify(item.props ?? {})}`}
                  className="bn-menu-item handle-menu-item"
                  icon={<Icon size={16} />}
                  checked={current === item}
                  onClick={() => turnBlocksInto(editor, ids, { type: item.type, props: item.props })}
                >
                  {item.name}
                </Item>
              );
            })}
          </Components.Generic.Menu.Dropdown>
        </Components.Generic.Menu.Root>
      )}

      {(colorable("textColor") || colorable("backgroundColor")) && (
        <Components.Generic.Menu.Root position="right" sub portalElement={null}>
          <Components.Generic.Menu.Trigger sub>
            <Item className="bn-menu-item handle-menu-item" subTrigger icon={<Palette size={16} />}>
              Color
            </Item>
          </Components.Generic.Menu.Trigger>
          <Components.Generic.Menu.Dropdown sub className="bn-menu-dropdown handle-menu-dropdown handle-color-menu">
            {(["textColor", "backgroundColor"] as const).filter(colorable).map((kind) => (
              <ColorSection key={kind} kind={kind} blocks={blocks} onPick={(color) => setBlocksColor(editor, ids, kind, color)} />
            ))}
          </Components.Generic.Menu.Dropdown>
        </Components.Generic.Menu.Root>
      )}

      {allDividers(blocks) && <DividerStyleMenu blocks={blocks} onPick={(style) => setDividerStyle(editor, ids, style)} />}

      <Components.Generic.Menu.Divider className="bn-menu-divider" />

      <Item className="bn-menu-item handle-menu-item" icon={<Copy size={16} />} onClick={() => duplicateBlocks(editor, ids)}>
        <MenuText label="Duplicate" keys={`${MOD}D`} />
      </Item>
      {blocks.length === 1 && pageId && (
        <Item className="bn-menu-item handle-menu-item" icon={<Link size={16} />} onClick={copyBlockLink}>
          <MenuText label="Copy link to block" />
        </Item>
      )}
      <Item
        className="bn-menu-item handle-menu-item"
        icon={<ArrowUp size={16} />}
        disabled={!canMoveBlocks(editor, ids, -1)}
        onClick={() => moveBlocks(editor, ids, -1)}
      >
        <MenuText label="Move up" keys={`${MOD}${SHIFT}↑`} />
      </Item>
      <Item
        className="bn-menu-item handle-menu-item"
        icon={<ArrowDown size={16} />}
        disabled={!canMoveBlocks(editor, ids, 1)}
        onClick={() => moveBlocks(editor, ids, 1)}
      >
        <MenuText label="Move down" keys={`${MOD}${SHIFT}↓`} />
      </Item>
      {canExtract && (
        <Item className="bn-menu-item handle-menu-item" icon={<FilePlus2 size={16} />} onClick={turnIntoPage}>
          <MenuText label="Turn into page" />
        </Item>
      )}
      {canExtract && pageId && (
        <Item className="bn-menu-item handle-menu-item" icon={<FileInput size={16} />} onClick={() => requestMoveBlocks(editor, pageId, ids)}>
          <MenuText label="Move to…" />
        </Item>
      )}

      {blocks.length === 1 && (
        <>
          <TableRowHeaderItem>Header row</TableRowHeaderItem>
          <TableColumnHeaderItem>Header column</TableColumnHeaderItem>
        </>
      )}

      {blocks.length === 1 ? (
        <ContributedMenuItems
          context={{
            menu: "block",
            pageId,
            blockId: block.id,
            blockType: block.type === "custom" ? String((block.props as { kind?: string }).kind ?? "") : block.type,
          }}
          onDone={() => editor.focus()}
          separator={<Components.Generic.Menu.Divider className="bn-menu-divider" />}
          renderItem={(item, run, icon) => (
            <Item className={`bn-menu-item handle-menu-item${item.danger ? " is-danger" : ""}`} icon={icon} onClick={run}>
              <MenuText label={item.title} keys="" />
            </Item>
          )}
        />
      ) : null}

      <Components.Generic.Menu.Divider className="bn-menu-divider" />

      <Item className="bn-menu-item handle-menu-item is-danger" icon={<Trash2 size={16} />} onClick={() => removeBlocks(editor, ids)}>
        <MenuText label={blocks.length > 1 ? `Delete ${blocks.length} blocks` : "Delete"} keys="Del" />
      </Item>
    </DragHandleMenu>
  );
}

/**
 * BlockNote mounts the handle menu whenever the handle shows (on hover), but the
 * dropdown's children exist only while it's open, so this runs on open alone.
 */
function activePageId(): string | undefined {
  const state = useAppStore.getState();
  return state.activePageId || undefined;
}

function SelectWhileOpen({ blockId }: { blockId: string }) {
  const editor = useBlockNoteEditor<any, any, any>();
  useEffect(() => {
    const view = editor.prosemirrorView;
    if (!selectedBlockIds(view.state.selection).includes(blockId)) selectBlocks(view, [blockId]);
    return () => {
      // The menu took focus; hand it back so the selection's keys keep working,
      // unless the click that closed the menu went somewhere else.
      requestAnimationFrame(() => {
        // Focus lands on the body, or back on the handle, once the menu closes.
        // Either way keys like Ctrl+Z would go nowhere, so the editor takes it.
        const active = document.activeElement;
        const lost = !active || active === document.body || !!active.closest(".bn-side-menu, .side-menu, [role='menu']");
        if (lost && !editor.prosemirrorView.isDestroyed) {
          editor.prosemirrorView.focus();
        }
      });
    };
  }, [editor, blockId]);
  return null;
}

function MenuText({ label, keys }: { label: string; keys?: string }) {
  return (
    <span className="handle-menu-text">
      <span>{label}</span>
      {keys && <kbd className="handle-menu-keys">{keys}</kbd>}
    </span>
  );
}

/** Style submenu for dividers: each choice shows a short preview of the line. */
function DividerStyleMenu({ blocks, onPick }: { blocks: AnyBlock[]; onPick: (style: string) => void }) {
  const Components = useComponentsContext()!;
  const styles = new Set(blocks.map((b) => dividerStyleOf((b.props as Record<string, unknown>).lineStyle)));
  const current = styles.size === 1 ? [...styles][0] : undefined;
  return (
    <Components.Generic.Menu.Root position="right" sub portalElement={null}>
      <Components.Generic.Menu.Trigger sub>
        <Components.Generic.Menu.Item className="bn-menu-item handle-menu-item" subTrigger icon={<Shapes size={16} />}>
          Style
        </Components.Generic.Menu.Item>
      </Components.Generic.Menu.Trigger>
      <Components.Generic.Menu.Dropdown sub className="bn-menu-dropdown handle-menu-dropdown handle-color-menu">
        <Components.Generic.Menu.Label className="bn-menu-label handle-menu-heading">Line style</Components.Generic.Menu.Label>
        {DIVIDER_STYLES.map((style) => (
          <Components.Generic.Menu.Item
            key={style.value}
            className="bn-menu-item handle-menu-item"
            checked={current === style.value}
            icon={
              <span className="divider-style-swatch" aria-hidden>
                <hr className="divider-rule" data-line-style={style.value} />
              </span>
            }
            onClick={() => onPick(style.value)}
          >
            {style.label}
          </Components.Generic.Menu.Item>
        ))}
      </Components.Generic.Menu.Dropdown>
    </Components.Generic.Menu.Root>
  );
}

function ColorSection({ kind, blocks, onPick }: { kind: ColorKind; blocks: AnyBlock[]; onPick: (color: string) => void }) {
  const Components = useComponentsContext()!;
  const values = new Set(blocks.filter((b) => kind in (b.props as object)).map((b) => String((b.props as Record<string, unknown>)[kind] ?? "default")));
  const current = values.size === 1 ? [...values][0] : undefined;
  // A divider's colour is its line's: a line swatch, not a letter.
  const line = kind === "textColor" && allDividers(blocks);
  return (
    <>
      <Components.Generic.Menu.Label className="bn-menu-label handle-menu-heading">
        {line ? "Line" : kind === "textColor" ? "Text" : "Background"}
      </Components.Generic.Menu.Label>
      {COLORS.map((color) => (
        <Components.Generic.Menu.Item
          key={color}
          className="bn-menu-item handle-menu-item"
          checked={current === color}
          icon={
            <span
              className={`handle-swatch is-${kind === "textColor" ? "text" : "background"}${line ? " is-line" : ""}`}
              {...(kind === "textColor" ? { "data-text-color": color } : { "data-background-color": color })}
            >
              {kind === "textColor" && !line ? "A" : null}
            </span>
          }
          onClick={() => onPick(color)}
        >
          {colorName(color)}
        </Components.Generic.Menu.Item>
      ))}
    </>
  );
}
