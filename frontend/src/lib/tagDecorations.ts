import type { ExtensionFactoryInstance } from "@blocknote/core";
import type { Node as ProseMirrorNode } from "prosemirror-model";
import { Plugin, PluginKey } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";
import { findTags } from "./tags";

export const TAG_CLASS = "inline-tag";

const tagKey = new PluginKey<DecorationSet>("noteralTags");

/** Inline marks whose text is never read as a tag. */
const UNTAGGABLE_MARKS = new Set(["code", "link"]);

/** The #tags in a document, as ranges: code, code blocks and link text are skipped. */
export function tagRanges(doc: ProseMirrorNode): { from: number; to: number; name: string }[] {
  const out: { from: number; to: number; name: string }[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    if (node.type.spec.code || node.type.name === "codeBlock") return false;
    let text = "";
    const taggable: boolean[] = [];
    node.forEach((child) => {
      if (child.isText) {
        const value = child.text ?? "";
        const ok = !child.marks.some((mark) => UNTAGGABLE_MARKS.has(mark.type.name));
        text += value;
        for (let i = 0; i < value.length; i++) taggable.push(ok);
      } else {
        // Inline nodes (page links, mentions) take their size in positions.
        text += "￼".repeat(child.nodeSize);
        for (let i = 0; i < child.nodeSize; i++) taggable.push(false);
      }
    });
    if (!text.includes("#")) return false;
    for (const match of findTags(text, (index) => taggable[index] ?? false)) {
      out.push({ from: pos + 1 + match.from, to: pos + 1 + match.to, name: match.name });
    }
    return false;
  });
  return out;
}

function decorate(doc: ProseMirrorNode): DecorationSet {
  const decorations = tagRanges(doc).map((range) => Decoration.inline(range.from, range.to, { class: TAG_CLASS, "data-tag": range.name }));
  return decorations.length ? DecorationSet.create(doc, decorations) : DecorationSet.empty;
}

/** Paints every #tag in the editor as a tag chip (see `.inline-tag`); clicks are handled by the page view. */
export function tagHighlightPlugin(): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: tagKey,
    state: {
      init: (_config, state) => decorate(state.doc),
      apply: (tr, value) => (tr.docChanged ? decorate(tr.doc) : value),
    },
    props: {
      decorations(state) {
        return tagKey.getState(state);
      },
    },
  });
}

export const tagHighlightExtension: ExtensionFactoryInstance = () => ({
  key: "noteralTags",
  prosemirrorPlugins: [tagHighlightPlugin()],
});

/** The tag under a click inside the editor, if any. */
export function tagAt(target: EventTarget | null): string | null {
  const element = target instanceof Element ? target : null;
  return element?.closest<HTMLElement>(`.bn-inline-content .${TAG_CLASS}[data-tag]`)?.dataset.tag ?? null;
}
