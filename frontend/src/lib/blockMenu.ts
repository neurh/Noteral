import type { Block } from "@blocknote/core";

/**
 * Labels, colours and icons shared by the block menus: the menu behind the
 * block handle (BlockHandleMenu) and the editor's right-click menu
 * (EditorContextMenu).
 */

type AnyBlock = Block<any, any, any>;

export const BLOCK_COLORS = ["default", "gray", "brown", "red", "orange", "yellow", "green", "blue", "purple", "pink"] as const;

export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent);
/** Shortcut prefixes as menus print them: "Ctrl+" / "⌘". */
export const MOD = isMac ? "⌘" : "Ctrl+";
export const SHIFT = isMac ? "⇧" : "Shift+";

export function colorName(color: string): string {
  return color === "default" ? "Default" : color[0].toUpperCase() + color.slice(1);
}

/** True when every block already is `item` (a "Turn into" entry). */
export function isItemFor(item: { type: string; props?: Record<string, unknown> }, blocks: AnyBlock[]): boolean {
  if (!blocks.length) return false;
  return blocks.every(
    (b) =>
      b.type === item.type &&
      Object.entries(item.props ?? {}).every(([key, value]) => (b.props as Record<string, unknown>)[key] === value),
  );
}

/** A block's type as a heading: "Paragraph", "Bullet list item", "Collection". */
export function typeName(block: Pick<AnyBlock, "type">): string {
  if (block.type === "database") return "Collection";
  const spaced = block.type.replace(/([A-Z])/g, " $1");
  return spaced[0].toUpperCase() + spaced.slice(1).toLowerCase();
}

/** Lucide icon name for a "Turn into" entry. */
export function blockTypeGlyph(item: { type: string; props?: Record<string, unknown> }): string {
  switch (item.type) {
    case "heading": {
      const level = Number(item.props?.level ?? 1);
      return level >= 1 && level <= 6 ? `heading-${level}` : "heading";
    }
    case "quote":
      return "quote";
    case "bulletListItem":
      return "list";
    case "numberedListItem":
      return "list-ordered";
    case "checkListItem":
      return "list-checks";
    case "toggleListItem":
      return "list-collapse";
    case "codeBlock":
      return "code";
    case "callout":
      return "lightbulb";
    default:
      return "type";
  }
}
