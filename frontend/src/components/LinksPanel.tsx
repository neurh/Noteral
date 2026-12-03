import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowUpRight, ChevronRight, Link2 } from "lucide-react";
import { KindIcon } from "./KindIcon";
import { PageIcon } from "./PageIcon";
import { useLiveLinks } from "../lib/liveLinks";
import { isPageReadOnly } from "../lib/pageProperties";
import { api, errorMessage, type MentionSnippet, type PageMention } from "../lib/api";
import { mentionTotal, moreMentionsLabel, openPageAtBlock, snippetKey } from "../lib/mentions";
import { useAppStore } from "../store";
import "../styles/mentions.css";
import { pageFromState, selectPageStructure } from "../lib/pageSelectors";

interface LinkedPage {
  id: string;
  title: string;
  icon?: string;
  kind?: string;
  data?: string;
  parentId?: string;
}

/** The Links tab: pages this one links to, pages that link here (with the
 *  sentence around each link), and pages that name it without a link. */
export function LinksPanel({ pageId, backlinks }: { pageId: string; backlinks: LinkedPage[] }) {
  // Structure only: saves that just bump updatedAt don't re-render this.
  const pages = useAppStore(selectPageStructure);
  const workspaceId = useAppStore((state) => state.workspace?.id ?? "");
  const pageTitle = useAppStore((state) => pageFromState(state, pageId)?.title ?? "");
  const selectPage = useAppStore((state) => state.selectPage);
  const outgoingIds = useLiveLinks(pageId);
  const byId = useMemo(() => new Map(pages.map((item) => [item.id, item])), [pages]);
  const outgoing = outgoingIds.map((id) => byId.get(id)).filter((item): item is (typeof pages)[number] => Boolean(item) && item?.id !== pageId);
  const parentTitle = (id?: string) => (id ? byId.get(id)?.title || "Untitled" : "");

  const [mentions, setMentions] = useState<{ pageId: string; linked: PageMention[]; unlinked: PageMention[] } | null>(null);
  const [showUnlinked, setShowUnlinked] = useState(false);
  const [linking, setLinking] = useState("");

  const load = useCallback(async () => {
    if (!workspaceId) return;
    try {
      const result = await api.getPageMentions(workspaceId, pageId);
      const tidy = (items: PageMention[] | null) => (items ?? []).map((item) => ({ ...item, snippets: item.snippets ?? [] }));
      setMentions({ pageId, linked: tidy(result.linked), unlinked: tidy(result.unlinked) });
    } catch (error) {
      console.warn("Could not load mentions", error);
    }
  }, [workspaceId, pageId]);

  // Reload when the page changes, when its title changes (that is what an
  // unlinked mention matches), and whenever the store refreshes backlinks.
  useEffect(() => {
    void load();
  }, [load, backlinks, pageTitle]);

  useEffect(() => setShowUnlinked(false), [pageId]);

  const current = mentions?.pageId === pageId ? mentions : null;
  // Snippets come from the server; the store's backlinks list stays the source
  // of which pages link, so a fresh link shows before mentions reload.
  const linkedSnippets = new Map((current?.linked ?? []).map((item) => [item.page.id, item]));
  const incoming = backlinks.filter((item) => item.id !== pageId).map((item) => byId.get(item.id) ?? item);
  // A page can be in both lists: it links once and names this page elsewhere.
  const unlinked = current?.unlinked ?? [];

  const openAt = (id: string, blockId: string) => openPageAtBlock(selectPage, id, blockId);

  async function linkMention(source: PageMention, snippet: MentionSnippet, index: number) {
    const key = snippetKey(source.page.id, snippet, index);
    const state = useAppStore.getState();
    if (!workspaceId || linking) return;
    setLinking(key);
    try {
      // Save pending edits first so the link is made on what is on screen; the
      // page reloads afterwards, which would drop edits that did not save.
      if (state.documents[source.page.id] && !(await state.saveNow(source.page.id))) {
        state.notify(`“${source.page.title || "Untitled"}” has changes that couldn't be saved, so the link wasn't made.`, "error");
        return;
      }
      await api.linkMention(workspaceId, source.page.id, snippet.blockId, pageId);
      if (useAppStore.getState().documents[source.page.id]) await useAppStore.getState().reloadPage(source.page.id);
      await useAppStore.getState().refreshBacklinks();
      await load();
      state.notify(`Linked “${pageTitle || "Untitled"}” in ${source.page.title || "Untitled"}.`, "success");
    } catch (error) {
      state.notify(`Could not link the mention: ${errorMessage(error)}`, "error");
      void load();
    } finally {
      setLinking("");
    }
  }

  const pageRow = (item: LinkedPage, title: string, onClick: () => void) => {
    const parent = parentTitle(item.parentId);
    return (
      <button type="button" className="link-item" onClick={onClick} title={title}>
        <span className="link-item-icon" aria-hidden="true">
          <PageIcon value={item.icon ?? ""} size={14} fallback={<KindIcon page={item} size={14} />} />
        </span>
        <span className="link-item-text">
          <span className="link-item-title">{item.title || "Untitled"}</span>
          {parent ? <span className="link-item-parent">{parent}</span> : null}
        </span>
        <ArrowUpRight className="link-item-go" size={13} aria-hidden="true" />
      </button>
    );
  };

  const snippets = (mention: PageMention, canLink: boolean) => (
    <div className="mention-snippets">
      {(mention.snippets ?? []).map((snippet, index) => {
        const key = snippetKey(mention.page.id, snippet, index);
        return (
          <div className="mention-snippet" key={key}>
            <button
              type="button"
              className="mention-snippet-text"
              onClick={() => void openAt(mention.page.id, snippet.blockId)}
              title={`Open ${mention.page.title || "Untitled"} at this line`}
            >
              {snippet.before}
              <mark>{snippet.match}</mark>
              {snippet.after}
            </button>
            {canLink && snippet.linkable && !isPageReadOnly(byId.get(mention.page.id)?.data ?? mention.page.data) ? (
              <button
                type="button"
                className="mention-link-button"
                disabled={Boolean(linking)}
                aria-busy={linking === key}
                onClick={() => void linkMention(mention, snippet, index)}
                title={`Turn this “${snippet.match}” into a link to this page`}
              >
                <Link2 size={12} aria-hidden="true" />
                {linking === key ? "Linking…" : "Link"}
              </button>
            ) : null}
          </div>
        );
      })}
      {moreMentionsLabel(mention) ? <div className="mention-more">{moreMentionsLabel(mention)}</div> : null}
    </div>
  );

  return (
    <div className="backlinks-panel">
      <section className="link-section" aria-label="Links to">
        <div className="sidebar-section-heading">
          <span>Links to</span>
          <span className="link-count" aria-label={`${outgoing.length} pages`}>{outgoing.length}</span>
        </div>
        {outgoing.length ? (
          <div className="link-list" role="list">
            {outgoing.map((item) => (
              <div role="listitem" key={item.id}>
                {pageRow(item, `Open ${item.title || "Untitled"}`, () => void selectPage(item.id))}
              </div>
            ))}
          </div>
        ) : (
          <div className="empty-hint small"><p>This page doesn’t mention other pages. Type @ to link one.</p></div>
        )}
      </section>
      <section className="link-section" aria-label="Linked from">
        <div className="sidebar-section-heading">
          <span>Linked from</span>
          <span className="link-count" aria-label={`${incoming.length} pages`}>{incoming.length}</span>
        </div>
        {incoming.length ? (
          <div className="link-list" role="list">
            {incoming.map((item) => {
              const mention = linkedSnippets.get(item.id);
              return (
                <div role="listitem" key={item.id} className="mention-page">
                  {pageRow(item, `${item.title || "Untitled"} links here`, () => void selectPage(item.id))}
                  {mention?.snippets?.length ? snippets(mention, false) : null}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="empty-hint small"><p>No pages link here yet.</p></div>
        )}
      </section>
      {current && unlinked.length ? (
        <section className="link-section" aria-label="Unlinked mentions">
          <div className="sidebar-section-heading">
            <button
              type="button"
              className="mention-toggle"
              aria-expanded={showUnlinked}
              onClick={() => setShowUnlinked((open) => !open)}
            >
              <ChevronRight size={12} aria-hidden="true" className="mention-toggle-chevron" />
              Unlinked mentions
            </button>
            <span className="link-count" aria-label={`${mentionTotal(unlinked)} mentions`}>{mentionTotal(unlinked)}</span>
          </div>
          {showUnlinked ? (
            <>
              <p className="mention-hint">Pages that name “{pageTitle}” without linking to it.</p>
              <div className="link-list" role="list">
                {unlinked.map((mention) => (
                  <div role="listitem" key={mention.page.id} className="mention-page">
                    {pageRow(mention.page, `Open ${mention.page.title || "Untitled"}`, () => void selectPage(mention.page.id))}
                    {snippets(mention, true)}
                  </div>
                ))}
              </div>
            </>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
