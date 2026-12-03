import { createReactInlineContentSpec } from "@blocknote/react";
import { Link2Off, Trash2 } from "lucide-react";
import { explainTrashedPage } from "../lib/mentions";
import { useAppStore } from "../store";
import { KindIcon } from "./KindIcon";
import { PageHoverCard } from "./PageHoverCard";
import { PageIcon } from "./PageIcon";
import { pageFromState, trashedFromState } from "../lib/pageSelectors";

export function PageLinkChip({ pageId }: { pageId: string }) {
  const page = useAppStore((state) => pageFromState(state, pageId));
  const trashed = useAppStore((state) => (page ? undefined : trashedFromState(state, pageId)));
  const selectPage = useAppStore((state) => state.selectPage);
  if (!page && trashed) {
    const title = trashed.title.trim() || "Untitled";
    return (
      <button
        type="button"
        className="page-link is-trashed"
        contentEditable={false}
        title="In the trash. Click to restore"
        aria-label={`${title}, in the trash`}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          explainTrashedPage(pageId, title);
        }}
      >
        <span className="page-link-icon"><Trash2 size={12} /></span>
        <span className="page-link-title">{title}</span>
      </button>
    );
  }
  if (!page) {
    return (
      <span className="page-link missing" contentEditable={false} title="Deleted, or inside a trashed page">
        <span className="page-link-icon"><Link2Off size={12} /></span>
        <span className="page-link-title">Missing page</span>
      </span>
    );
  }
  return (
    <PageHoverCard pageId={page.id}>
      <button
        type="button"
        className="page-link"
        contentEditable={false}
        aria-label={`Open ${page.title.trim() || "Untitled"}`}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          void selectPage(page.id);
        }}
      >
        <span className="page-link-icon">
          <PageIcon value={page.icon} size={13} fallback={<KindIcon page={page} size={12} />} />
        </span>
        <span className="page-link-title">{page.title || "Untitled"}</span>
      </button>
    </PageHoverCard>
  );
}

export const pageLinkSpec = createReactInlineContentSpec(
  {
    type: "pageLink",
    content: "none",
    propSchema: {
      pageId: { default: "" },
    },
  },
  {
    render: ({ inlineContent }) => <PageLinkChip pageId={inlineContent.props.pageId} />,
  },
);
