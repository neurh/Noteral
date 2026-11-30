import { createReactBlockSpec, ResizableFileBlockWrapper, useResolveUrl } from "@blocknote/react";
import { ExternalLink, FileText } from "lucide-react";

/**
 * A PDF shown inline. It reuses BlockNote's file-block shell, so the
 * Upload / Embed link panel, captions and the resize handles behave like an
 * image's. The document itself renders in the webview's own PDF viewer.
 */
function PdfPreview({ url, name }: { url: string; name: string }) {
  const resolved = useResolveUrl(url);
  const src = resolved.loadingState === "loading" ? url : resolved.downloadUrl;
  return (
    <div className="pdf-block" contentEditable={false} data-editor-isolated="">
      <div className="pdf-block-bar">
        <FileText size={14} aria-hidden="true" />
        <span className="pdf-block-name" title={name || url}>{name || fileNameOf(url) || "PDF"}</span>
        <a className="pdf-block-open" href={src} target="_blank" rel="noreferrer" aria-label="Open the PDF in a new tab" title="Open">
          <ExternalLink size={13} />
        </a>
      </div>
      <iframe className="pdf-block-frame" src={src} title={name || "PDF document"} loading="lazy" />
    </div>
  );
}

function fileNameOf(url: string): string {
  try {
    const path = new URL(url, "http://local").pathname;
    return decodeURIComponent(path.split("/").pop() ?? "");
  } catch {
    return "";
  }
}

export const pdfBlockSpec = createReactBlockSpec(
  {
    type: "pdf",
    propSchema: {
      backgroundColor: { default: "default" },
      name: { default: "" },
      url: { default: "" },
      caption: { default: "" },
      showPreview: { default: true },
      previewWidth: { default: undefined, type: "number" },
    },
    content: "none",
  },
  {
    meta: { fileBlockAccept: ["application/pdf"] },
    render: (props) => (
      <ResizableFileBlockWrapper {...(props as any)} buttonIcon={<FileText size={22} />}>
        <PdfPreview url={props.block.props.url} name={props.block.props.name} />
      </ResizableFileBlockWrapper>
    ),
    toExternalHTML: ({ block }) =>
      block.props.url ? <a href={block.props.url}>{block.props.name || block.props.url}</a> : <p>PDF</p>,
  },
);
