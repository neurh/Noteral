/**
 * The "#" menu in a page: as soon as you type # where a tag can start, it
 * offers the workspace's existing tags (most used first, matching what you
 * type, sub-tags by their last part) so the same tag gets spelled the same way
 * everywhere. It never forces a choice: keep typing and a space ends the tag.
 * Plugins that registered a "#" suggester add their rows to this menu.
 */
import type { BlockNoteEditor } from "@blocknote/core";
import { SuggestionMenu } from "@blocknote/core/extensions";
import { SuggestionMenuController, type DefaultReactSuggestionItem } from "@blocknote/react";
import { Hash } from "lucide-react";
import type { Transaction } from "prosemirror-state";
import { useCallback, useEffect } from "react";
import { api } from "../lib/api";
import { pluginExtensions } from "../lib/pluginExtensions";
import { rankTagSuggestions, tagPagesLabel, tagSuggestions, type TagSuggestion } from "../lib/tagSuggest";
import { canStartTag, isTagQuery, normalizeTags } from "../lib/tags";
import { useAppStore } from "../store";
import { itemsFor, TAG_TRIGGER } from "./PluginSuggesters";

type Editor = BlockNoteEditor<any, any, any>;

/** How long a fetched tag list is reused before the next # refreshes it. */
const CACHE_MS = 20_000;

let cache: { workspaceId: string; at: number; tags: TagSuggestion[] } | null = null;
let inflight: { workspaceId: string; done: Promise<void> } | null = null;

function cachedTags(workspaceId: string): TagSuggestion[] {
  return cache && cache.workspaceId === workspaceId ? cache.tags : [];
}

/** Fetch the workspace's tags unless a fresh list is already cached. */
export function refreshTagSuggestions(workspaceId: string, maxAge = CACHE_MS): Promise<void> {
  if (!workspaceId) return Promise.resolve();
  if (cache && cache.workspaceId === workspaceId && Date.now() - cache.at < maxAge) return Promise.resolve();
  if (inflight && inflight.workspaceId === workspaceId) return inflight.done;
  const done = api
    .listTags(workspaceId)
    .then((tags) => {
      cache = { workspaceId, at: Date.now(), tags: tagSuggestions(normalizeTags(tags)) };
    })
    .catch(() => {
      // No suggestions this time; the next # tries again.
    })
    .finally(() => {
      if (inflight?.done === done) inflight = null;
    });
  inflight = { workspaceId, done };
  return done;
}

function pluginSuggesters() {
  return pluginExtensions.getSuggesters().filter((item) => item.trigger === TAG_TRIGGER);
}

/** Whether a # typed at the cursor would start a tag (not glued to a word, not in code or a link). */
function tagCanStartAt(tr: Transaction): boolean {
  const { $from } = tr.selection;
  if (!tr.selection.empty || $from.parent.type.spec.code) return false;
  if ($from.marks().some((mark) => mark.type.name === "code" || mark.type.name === "link")) return false;
  const before = $from.parent.textBetween(Math.max(0, $from.parentOffset - 2), $from.parentOffset, undefined, "￼");
  return canStartTag(before);
}

function closeMenu(editor: Editor, query: string) {
  const menu = editor.getExtension(SuggestionMenu);
  // Only close the menu this answer was for, not one the user has typed past.
  if (menu && menu.store.state?.triggerCharacter === TAG_TRIGGER && menu.store.state.query === query) menu.closeMenu();
}

// Whether the open # menu started where a tag can (a plugin "#" menu can open anywhere).
let openedAsTag = false;

export async function tagItems(editor: Editor, pageId: string, workspaceId: string, query: string, startedAsTag = openedAsTag): Promise<DefaultReactSuggestionItem[]> {
  const plugins = pluginSuggesters();
  const asTag = startedAsTag && isTagQuery(query);
  if (!asTag && !plugins.length) {
    closeMenu(editor, query);
    return [];
  }
  if (asTag && !query) await refreshTagSuggestions(workspaceId);
  const items: DefaultReactSuggestionItem[] = asTag
    ? rankTagSuggestions(cachedTags(workspaceId), query).map((tag) => ({
        title: `#${tag.name}`,
        subtext: tagPagesLabel(tag.pages),
        group: "Tags",
        icon: <Hash size={16} />,
        onItemClick: () => editor.insertInlineContent([{ type: "text", text: `#${tag.name}`, styles: {} }, " "] as never),
      }))
    : [];
  if (plugins.length) items.push(...(await itemsFor(editor, pageId, plugins, TAG_TRIGGER, query)));
  if (!items.length) closeMenu(editor, query);
  return items;
}

export function TagMenu({ editor, pageId }: { editor: Editor; pageId: string }) {
  const workspaceId = useAppStore((state) => state.workspace?.id ?? "");
  useEffect(() => {
    void refreshTagSuggestions(workspaceId);
  }, [workspaceId]);
  const shouldOpen = useCallback(
    (tr: Transaction) => {
      // Keep the list fresh for the next #, so a tag written a minute ago shows up.
      void refreshTagSuggestions(workspaceId);
      openedAsTag = tagCanStartAt(tr) && cachedTags(workspaceId).length > 0;
      return openedAsTag || pluginSuggesters().length > 0;
    },
    [workspaceId],
  );
  return (
    <SuggestionMenuController
      triggerCharacter={TAG_TRIGGER}
      shouldOpen={shouldOpen}
      getItems={(query: string) => tagItems(editor, pageId, workspaceId, query)}
    />
  );
}
