/**
 * The divider, with a colour. BlockNote's own divider has no props; this one
 * keeps its `<hr>`, its `---` shortcut and its HTML parsing, and adds the
 * standard `textColor` prop so the block menu's Color picker can tint the line,
 * and a `lineStyle` (solid, dashed, wave, …) picked under the menu's Style.
 * BlockNote writes the prop as `data-text-color` on the block, the palette's
 * text colour becomes the block's `color`, and the line is drawn in
 * `currentColor` (styles/blocks.css). Markdown has no colour, so a coloured
 * divider still exports as `---`.
 */
import { createBlockSpec, createExtension, defaultProps } from "@blocknote/core";
import type { EditorState } from "prosemirror-state";

/**
 * Whether `---` may turn the caret's line into a divider: only when nothing
 * follows the caret. BlockNote's own rule fires on `---` typed at the start
 * of any line and replaces the whole line, so the text after the caret was lost.
 */
export function dividerShortcutApplies(state: EditorState): boolean {
  const { $from, empty } = state.selection;
  return empty && $from.parent.isTextblock && $from.parentOffset === $from.parent.content.size;
}

const dividerShortcut = createExtension({
  key: "divider-block-shortcuts",
  inputRules: [
    {
      find: /^---$/,
      replace: ({ editor }) =>
        dividerShortcutApplies(editor.prosemirrorState) ? { type: "divider", props: {}, content: [] } : undefined,
    },
  ],
});

/** A divider's look (block menu → Style). "line" is the original soft rule that fades at both ends. */
export const DIVIDER_STYLES = [
  { value: "line", label: "Soft line" },
  { value: "solid", label: "Solid" },
  { value: "thick", label: "Thick" },
  { value: "dashed", label: "Dashed" },
  { value: "dotted", label: "Dotted" },
  { value: "double", label: "Double" },
  { value: "wave", label: "Wave" },
  { value: "diamond", label: "Diamond" },
  { value: "dots", label: "Three dots" },
] as const;

export type DividerStyle = (typeof DIVIDER_STYLES)[number]["value"];

const STYLE_VALUES = DIVIDER_STYLES.map((style) => style.value) as DividerStyle[];

/** A stored style, or the default for anything unknown. */
export function dividerStyleOf(value: unknown): DividerStyle {
  return STYLE_VALUES.includes(value as DividerStyle) ? (value as DividerStyle) : "line";
}

export const dividerBlockSpec = createBlockSpec(
  {
    type: "divider",
    // BlockNote writes a prop that is not its default as `data-line-style` on the block (styles/blocks.css).
    propSchema: { textColor: defaultProps.textColor, lineStyle: { default: "line" as DividerStyle, values: STYLE_VALUES } },
    content: "none",
  },
  {
    meta: { isolating: false },
    parse: (element) => (element.tagName === "HR" ? {} : undefined),
    render: () => ({ dom: document.createElement("hr") }),
  },
  // The `---` input rule, only on a line with nothing after the caret.
  [dividerShortcut],
);

/** True when every block is a divider: the colour then belongs to the line, not text. */
export const allDividers = (blocks: readonly { type: string }[]): boolean =>
  blocks.length > 0 && blocks.every((block) => block.type === "divider");
