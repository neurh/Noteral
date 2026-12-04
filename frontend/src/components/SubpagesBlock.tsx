import { createReactBlockSpec } from "@blocknote/react";
import { useMemo } from "react";
import { ArrowUpRight, FileText, Folder, Layers, Plus, Presentation, Table2 } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { editorPageId } from "../lib/editorPage";
import { useAppStore } from "../store";
import { PageIcon } from "./PageIcon";

function KindIcon({ kind }: { kind: string }) {
  if (kind === "database") return <Table2 size={15} />;
  if (kind === "folder") return <Folder size={15} />;
  if (kind === "canvas") return <Presentation size={15} />;
  return <FileText size={15} />;
}

function Subpages({ pageId, editable }: { pageId: string; editable: boolean }) {
  const pages = useAppStore(useShallow((state) => state.pages.filter((page) => page.parentId === pageId && !page.deletedAt)));
  const selectPage = useAppStore((state) => state.selectPage);
  const createItem = useAppStore((state) => state.createItem);
  const children = useMemo(() => [...pages].sort((a, b) => a.position - b.position), [pages]);

  return (
    <div className="subpages-block" contentEditable={false}>
      <div className="subpages-head">
        <Layers size={14} aria-hidden="true" />
        <span>Sub-pages</span>
        {children.length ? <span className="subpages-count">{children.length}</span> : null}
      </div>
      {children.length ? (
        <ul className="subpages-list">
          {children.map((child) => (
            <li key={child.id}>
              <button type="button" className="subpages-item" onMouseDown={(event) => event.preventDefault()} onClick={() => void selectPage(child.id)}>
                <span className="subpages-icon" aria-hidden="true">
                  <PageIcon value={child.icon} size={16} fallback={<KindIcon kind={child.kind} />} />
                </span>
                <span className="subpages-title">{child.title.trim() || "Untitled"}</span>
                <ArrowUpRight className="subpages-go" size={14} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="subpages-empty">Pages you nest under this one will be listed here.</p>
      )}
      {editable && pageId ? (
        <button type="button" className="subpages-add" onMouseDown={(event) => event.preventDefault()} onClick={() => void createItem("page", pageId, { open: false })}>
          <Plus size={14} aria-hidden="true" />
          <span>New sub-page</span>
        </button>
      ) : null}
    </div>
  );
}

/** The pages nested under this page, kept in sync with the sidebar tree. */
export const subpagesBlockSpec = createReactBlockSpec(
  { type: "subpages", propSchema: {}, content: "none" },
  {
    render: ({ editor }) => <Subpages pageId={editorPageId(editor)} editable={editor.isEditable} />,
    toExternalHTML: () => <p />,
  },
);
