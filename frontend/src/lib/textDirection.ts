import type { ExtensionFactoryInstance } from "@blocknote/core";
import type { Node as ProseMirrorNode } from "prosemirror-model";
import { Plugin, PluginKey } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";

const directionKey = new PluginKey<DecorationSet>("noteralTextDirection");

/** Text blocks that read in the direction of their own text; code always reads left to right. */
export function directionalBlocks(doc: ProseMirrorNode): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    if (!node.type.spec.code && node.type.name !== "codeBlock") out.push({ from: pos, to: pos + node.nodeSize });
    return false;
  });
  return out;
}

function decorate(doc: ProseMirrorNode): DecorationSet {
  const decorations = directionalBlocks(doc).map((range) => Decoration.node(range.from, range.to, { dir: "auto" }));
  return decorations.length ? DecorationSet.create(doc, decorations) : DecorationSet.empty;
}

/**
 * Gives every text block `dir="auto"`, so a block whose first letter is Arabic,
 * Hebrew or Persian runs right to left (text, caret, list marker and checkbox
 * on the right) while Latin blocks stay left to right.
 */
export function textDirectionPlugin(): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: directionKey,
    state: {
      init: (_config, state) => decorate(state.doc),
      apply: (tr, value) => (tr.docChanged ? decorate(tr.doc) : value),
    },
    props: {
      decorations(state) {
        return directionKey.getState(state);
      },
    },
  });
}

export const textDirectionExtension: ExtensionFactoryInstance = () => ({
  key: "noteralTextDirection",
  prosemirrorPlugins: [textDirectionPlugin()],
});
