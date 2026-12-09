/**
 * Files the assistant handed over with assistant.showFiles, shown under its reply: one compact
 * card per file with its type, size and Open / Download. The chat shows no preview; clicking
 * the card opens the file in the viewer. Download asks where to save, starting in the
 * Downloads folder. With several files, "Download all" saves them as one zip.
 */
import { memo, useMemo, useState } from "react";
import { Check, Download, FolderOpen, LoaderCircle, Maximize2 } from "lucide-react";
import { useAppStore } from "../store";
import { shownFilesOf } from "./builtins";
import { formatBytes, kindLabel, kindOf } from "./fileKinds";
import { fileIconFor } from "./FileViewer";
import { sandboxApi } from "./sandbox";
import { useAssistant } from "./store";
import type { ToolPart } from "./types";
import { downloadDoc, downloadZip, shownDoc, useFileViewer, zipNameFor } from "./viewer";
import type { ViewerDoc } from "./viewer";

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const FileCard = memo(function FileCard({ chatId, doc, onOpen }: { chatId: string; doc: ViewerDoc; onOpen: (doc: ViewerDoc) => void }) {
  const notify = useAppStore((state) => state.notify);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState("");
  const kind = doc.dir ? null : kindOf(doc.name, doc.mime);
  const Icon = fileIconFor(doc.name, doc.dir);
  const meta = [doc.dir ? "Folder · saved as zip" : kindLabel(kind ?? "binary", doc.name), doc.size >= 0 && !doc.dir ? formatBytes(doc.size) : ""].filter(Boolean).join(" · ");

  const download = async () => {
    setBusy(true);
    try {
      const path = await downloadDoc(chatId, doc);
      if (path) {
        setSaved(path);
        notify(`Saved ${doc.dir ? `${doc.name}.zip` : doc.name}`, "success");
      }
    } catch (error) {
      notify(`Couldn't save ${doc.name}: ${errorText(error)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const reveal = async () => {
    try {
      await sandboxApi.revealSaved(saved);
    } catch (error) {
      notify(`Couldn't show the file: ${errorText(error)}`, "error");
    }
  };

  return (
    <li className={`afc kind-${doc.dir ? "folder" : kind}`}>
      <div className="afc-main">
        <button type="button" className="afc-open" onClick={() => onOpen(doc)} title={`Open ${doc.name}`}>
          <span className="afc-icon" aria-hidden="true">
            <Icon size={17} />
          </span>
          <span className="afc-copy">
            <span className="afc-name">{doc.name}</span>
            <span className="afc-meta">{meta}</span>
          </span>
        </button>
        <div className="afc-actions">
          <button type="button" className="afc-icon-button" onClick={() => onOpen(doc)} title="Open in the viewer" aria-label={`Open ${doc.name}`}>
            <Maximize2 size={14} />
          </button>
          <button type="button" className="afc-download" onClick={() => void download()} disabled={busy} aria-label={`Download ${doc.name}`} title="Save, starting in Downloads">
            {busy ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : saved ? <Check size={14} aria-hidden="true" /> : <Download size={14} aria-hidden="true" />}
            <span>{saved ? "Saved" : "Download"}</span>
          </button>
        </div>
      </div>
      {saved ? (
        <div className="afc-saved">
          <span title={saved}>Saved to {saved}</span>
          <button type="button" className="afc-link" onClick={() => void reveal()}>
            <FolderOpen size={12} aria-hidden="true" />
            Show in folder
          </button>
        </div>
      ) : null}
    </li>
  );
});

/** Every file the reply's assistant.showFiles calls handed over, in order. */
export function FileCards({ tools }: { tools: ToolPart[] }) {
  const chatId = useAssistant((state) => state.chat.id);
  const openViewer = useFileViewer((state) => state.openViewer);
  const notify = useAppStore((state) => state.notify);
  const [zipping, setZipping] = useState(false);
  const files = useMemo(
    () =>
      tools.flatMap((tool) =>
        shownFilesOf(tool).map((file, index) => ({ doc: shownDoc(file, `${tool.id}:${index}`) })),
      ),
    [tools],
  );
  const docs = useMemo(() => files.map((file) => file.doc), [files]);
  if (!files.length) return null;
  const open = (doc: ViewerDoc) => openViewer(chatId, { shown: docs, select: doc.dir ? undefined : doc });
  const total = docs.reduce((sum, doc) => sum + Math.max(0, doc.size), 0);

  const saveAll = async () => {
    setZipping(true);
    try {
      const name = zipNameFor(docs);
      const path = await downloadZip(chatId, name, docs);
      if (path) notify(`Saved ${name}`, "success");
    } catch (error) {
      notify(`Couldn't save the files: ${errorText(error)}`, "error");
    } finally {
      setZipping(false);
    }
  };

  return (
    <section className="afc-group" aria-label="Files">
      {files.length > 1 ? (
        <header className="afc-group-head">
          <span>
            {files.length} files{total ? ` · ${formatBytes(total)}` : ""}
          </span>
          <button type="button" className="afc-link" onClick={() => void saveAll()} disabled={zipping}>
            {zipping ? <LoaderCircle size={12} className="spin" aria-hidden="true" /> : <Download size={12} aria-hidden="true" />}
            Download all as zip
          </button>
        </header>
      ) : null}
      <ul className="afc-list">
        {files.map(({ doc }) => (
          <FileCard key={doc.key} chatId={chatId} doc={doc} onOpen={open} />
        ))}
      </ul>
    </section>
  );
}
