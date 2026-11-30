/**
 * The "@" menu in a page: mention a page (a chip that follows renames), create
 * one and link it, or drop in a date. Plugins add their own rows to it with
 * Plugin.registerMentions / registerSuggester({ trigger: "@" }) — see
 * PluginSuggesters.itemsFor.
 */
import type { BlockNoteEditor } from "@blocknote/core";
import { SuggestionMenuController, type DefaultReactSuggestionItem } from "@blocknote/react";
import { CalendarDays, Clock, FilePlus2 } from "lucide-react";
import { pluginExtensions } from "../lib/pluginExtensions";
import { formatMentionDate, mentionDates, rankMentionPages } from "../lib/mentionSearch";
import { useAppStore } from "../store";
import { KindIcon } from "./KindIcon";
import { PageIcon } from "./PageIcon";
import { itemsFor, MENTION_TRIGGER } from "./PluginSuggesters";

type Editor = BlockNoteEditor<any, any, any>;

function insertPageMention(editor: Editor, pageId: string) {
  editor.insertInlineContent([{ type: "pageLink", props: { pageId } }, " "] as never);
}

function parentTitle(parentId: string | undefined): string | undefined {
  if (!parentId) return undefined;
  const parent = useAppStore.getState().pages.find((page) => page.id === parentId);
  return parent ? `in ${parent.title || "Untitled"}` : undefined;
}

export async function mentionItems(editor: Editor, pageId: string, query: string): Promise<DefaultReactSuggestionItem[]> {
  const state = useAppStore.getState();
  const recent = state.recent.map((page) => page.id);
  const pages = rankMentionPages(state.pages, recent, query, pageId, query.trim() ? 8 : 6);
  const items: DefaultReactSuggestionItem[] = pages.map((page) => ({
    title: page.title || "Untitled",
    subtext: parentTitle(page.parentId),
    group: "Pages",
    icon: (
      <span className="mention-page-icon">
        <PageIcon value={page.icon} size={15} fallback={<KindIcon page={page} size={15} />} />
      </span>
    ),
    onItemClick: () => insertPageMention(editor, page.id),
  }));

  const title = query.trim();
  if (title && title.length <= 200 && !pages.some((page) => (page.title || "").toLowerCase() === title.toLowerCase())) {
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
            if (created) insertPageMention(editor, created.id);
          });
      },
    });
  }

  for (const date of mentionDates(query)) {
    const text = formatMentionDate(date);
    items.push({
      title: date.label,
      subtext: text,
      group: "Dates",
      icon: date.withTime ? <Clock size={16} /> : <CalendarDays size={16} />,
      onItemClick: () => editor.insertInlineContent([{ type: "text", text, styles: { bold: false } }, " "] as never),
    });
  }

  const plugins = pluginExtensions.getSuggesters().filter((item) => item.trigger === MENTION_TRIGGER);
  if (plugins.length) items.push(...(await itemsFor(editor, pageId, plugins, MENTION_TRIGGER, query)));
  return items;
}

export function MentionMenu({ editor, pageId }: { editor: Editor; pageId: string }) {
  return <SuggestionMenuController triggerCharacter={MENTION_TRIGGER} getItems={(query: string) => mentionItems(editor, pageId, query)} />;
}
