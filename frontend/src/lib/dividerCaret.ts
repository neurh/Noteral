import type { ExtensionFactoryInstance } from "@blocknote/core";
import type { ResolvedPos } from "prosemirror-model";
import { NodeSelection, Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "prosemirror-state";

const BLOCK = "blockContainer";
const DIVIDER = "divider";

/** The id of the innermost block around a position, if any. */
function blockIdAt($pos: ResolvedPos): string | null {
  for (let depth = $pos.depth; depth > 0; depth--) {
    const node = $pos.node(depth);
    if (node.type.name === BLOCK) return node.attrs.id ? String(node.attrs.id) : null;
  }
  return null;
}

/**
 * When the line being typed in turns into a divider (the `---` shortcut),
 * BlockNote leaves the divider itself node-selected: the caret
 * disappears and the selection toolbar opens empty above the line, a small
 * ring that stays until the next click. This moves the caret to the line
 * under the divider instead, the way the shortcut reads: an empty paragraph
 * right after it is reused, otherwise one is added.
 *
 * Returns null when the transaction did not turn the caret's block into a
 * divider.
 */
export function caretBelowNewDivider(oldState: EditorState, newState: EditorState): Transaction | null {
  const selection = newState.selection;
  if (!(selection instanceof NodeSelection) || selection.node.type.name !== DIVIDER) return null;
  const before = oldState.selection;
  if (!(before instanceof TextSelection)) return null;
  const container = selection.$from.parent;
  if (container.type.name !== BLOCK) return null;
  const id = container.attrs.id ? String(container.attrs.id) : null;
  if (!id || blockIdAt(before.$from) !== id) return null;
  // Already a divider before (selecting one with the arrow keys): leave it alone.
  if (before.$from.parent.type.name === DIVIDER) return null;

  const after = selection.$from.after();
  const next = newState.doc.resolve(after).nodeAfter;
  const tr = newState.tr;
  const nextContent = next?.type.name === BLOCK ? next.firstChild : null;
  if (nextContent && nextContent.type.name === "paragraph" && nextContent.content.size === 0) {
    tr.setSelection(TextSelection.create(tr.doc, after + 2));
  } else {
    const { schema } = newState;
    const paragraph = schema.nodes.paragraph?.create();
    const block = paragraph ? schema.nodes[BLOCK]?.createAndFill(null, paragraph) : null;
    if (!block) return null;
    tr.insert(after, block);
    tr.setSelection(TextSelection.create(tr.doc, after + 2));
  }
  // Only scrolls when the new line would be off screen.
  return tr.scrollIntoView();
}

const dividerCaretKey = new PluginKey("noteralDividerCaret");

export const dividerCaretExtension: ExtensionFactoryInstance = () => ({
  key: "noteralDividerCaret",
  prosemirrorPlugins: [
    new Plugin({
      key: dividerCaretKey,
      appendTransaction(transactions, oldState, newState) {
        if (!transactions.some((tr) => tr.docChanged)) return null;
        return caretBelowNewDivider(oldState, newState);
      },
    }),
  ],
});
