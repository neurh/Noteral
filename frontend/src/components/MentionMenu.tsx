/**
 * The "@" menu in a page: mention a page (a chip that follows renames), create
 * one and link it, or drop in a date. Plugins add their own rows to it with
 * Plugin.registerMentions / registerSuggester({ trigger: "@" }) — see
 * PluginSuggesters.itemsFor.
 *
 * The "[[" menu (WikiLinkMenu) is the same page list for people coming from
 * Obsidian: it links a page or creates one, without the dates or plugin rows.
 */
import type { BlockNoteEditor } from "@blocknote/core";
import { SuggestionMenuController, type DefaultReactSuggestionItem } from "@blocknote/react";
import { CalendarDays, Clock, FilePlus2 } from "lucide-react";
import { pluginExtensions } from "../lib/pluginExtensions";
import { aliasMatch, formatMentionDate, mentionDates, rankMentionPages, titleScore, wikiLinkQuery } from "../lib/mentionSearch";
import { useAppStore } from "../store";
import { KindIcon } from "./KindIcon";
import { PageIcon } from "./PageIcon";
import { itemsFor, MENTION_TRIGGER, WIKI_TRIGGER } from "./PluginSuggesters";
import { pageFromState } from "../lib/pageSelectors";

type Editor = BlockNoteEditor<any, any, any>;

function insertPageMention(editor: Editor, pageId: string) {
  editor.insertInlineContent([{ type: "pageLink", props: { pageId } }, " "] as never);
}

function parentTitle(parentId: string | undefined): string | undefined {
  if (!parentId) return undefined;
  const parent = pageFromState(useAppStore.getState(), parentId);
  return parent ? `in ${parent.title || "Untitled"}` : undefined;
}

export { WIKI_TRIGGER };

/** Where the chosen row goes: the page editor, or another field (the page title). */
export interface MentionTarget {
  insertPage: (pageId: string) => void;
  insertText: (text: string) => void;
}

function editorTarget(editor: Editor): MentionTarget {
  return {
    insertPage: (pageId) => insertPageMention(editor, pageId),
    insertText: (text) => editor.insertInlineContent([{ type: "text", text, styles: { bold: false } }, " "] as never),
  };
}

/** The page and date rows of the "@" menu, inserting into `target`. */
export function mentionRows(target: MentionTarget, pageId: string, query: string, { dates = true }: { dates?: boolean } = {}): DefaultReactSuggestionItem[] {
  const state = useAppStore.getState();
  const recent = state.recent.map((page) => page.id);
  const pages = rankMentionPages(state.pages, recent, query, pageId, query.trim() ? 8 : 6);
  const items: DefaultReactSuggestionItem[] = pages.map((page) => {
    // Found by an alias rather than its title: say which, as the chip shows the title.
    const alias = aliasMatch(page.data, query);
    const byAlias = alias && alias.score > titleScore(page.title, query);
    return {
      title: page.title || "Untitled",
      subtext: byAlias ? [`Alias: ${alias.alias}`, parentTitle(page.parentId)].filter(Boolean).join(" · ") : parentTitle(page.parentId),
      group: "Pages",
      icon: (
        <span className="mention-page-icon">
          <PageIcon value={page.icon} size={15} fallback={<KindIcon page={page} size={15} />} />
        </span>
      ),
      onItemClick: () => target.insertPage(page.id),
    };
  });

  const title = query.trim();
  if (title && title.length <= 200 && !pages.some((page) => (page.title || "").toLowerCase() === title.toLowerCase() || aliasMatch(page.data, title)?.score === 99)) {
    items.push({
      title: `New page “${title}”`,
      subtext: "Create it inside this page and link it",
      group: "Pages",
      icon: <FilePlus2 size={16} />,
      onItemClick: () => {
        void useAppStore
          .getState()
          .createItem("page", pageId, { open: false, title })
          .then((created) => {
            if (created) target.insertPage(created.id);
          });
      },
    });
  }

  for (const date of dates ? mentionDates(query) : []) {
    const text = formatMentionDate(date);
    items.push({
      title: date.label,
      subtext: text,
      group: "Dates",
      icon: date.withTime ? <Clock size={16} /> : <CalendarDays size={16} />,
      onItemClick: () => target.insertText(text),
    });
  }
  return items;
}

export async function mentionItems(
  editor: Editor,
  pageId: string,
  query: string,
  { dates = true, plugins = true }: { dates?: boolean; plugins?: boolean } = {},
): Promise<DefaultReactSuggestionItem[]> {
  const items = mentionRows(editorTarget(editor), pageId, query, { dates });
  const suggesters = plugins ? pluginExtensions.getSuggesters().filter((item) => item.trigger === MENTION_TRIGGER) : [];
  if (suggesters.length) items.push(...(await itemsFor(editor, pageId, suggesters, MENTION_TRIGGER, query)));
  return items;
}

export function MentionMenu({ editor, pageId }: { editor: Editor; pageId: string }) {
  return <SuggestionMenuController triggerCharacter={MENTION_TRIGGER} getItems={(query: string) => mentionItems(editor, pageId, query)} />;
}

export function WikiLinkMenu({ editor, pageId }: { editor: Editor; pageId: string }) {
  return (
    <SuggestionMenuController
      triggerCharacter={WIKI_TRIGGER}
      getItems={async (query: string) => {
        const items = await mentionItems(editor, pageId, wikiLinkQuery(query), { dates: false, plugins: false });
        // A plugin suggester on "[[" adds its rows here rather than opening a second menu on the same keys.
        const suggesters = pluginExtensions.getSuggesters().filter((item) => item.trigger === WIKI_TRIGGER);
        if (suggesters.length) items.push(...(await itemsFor(editor, pageId, suggesters, WIKI_TRIGGER, query)));
        return items;
      }}
    />
  );
}
