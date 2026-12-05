/**
 * The page editor's text styles, with the two colour marks ranked first.
 * ProseMirror nests marks by rank, so with BlockNote's default order a bold
 * word inside a highlight split the highlight into three spans, each with its
 * own rounded ends. Ranked first, a highlight is one span around everything in it.
 */
import { defaultStyleSpecs } from "@blocknote/core";

const { backgroundColor, textColor, ...rest } = defaultStyleSpecs;

export const editorStyleSpecs = { backgroundColor, textColor, ...rest };
