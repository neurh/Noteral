/**
 * Files the assistant handed over with assistant.showFiles, shown under its reply: one card
 * per file with its type, size, a short peek (the first lines, or the image) and Open /
 * Download. Open shows it in the file viewer; Download asks where to save, starting in the
 * Downloads folder. With several files, "Download all" saves them as one zip, and the cards
 * drop the peek so the list stays short.
 */
import { memo, useEffect, useMemo, useState } from "react";
import { Check, Download, FolderOpen, LoaderCircle, Maximize2 } from "lucide-react";
import { useAppStore } from "../store";
import { shownFilesOf } from "./builtins";
import { formatBytes, kindLabel, kindOf } from "./fileKinds";
import type { FileKind } from "./fileKinds";
import { fileIconFor } from "./FileViewer";
import { sandboxApi } from "./sandbox";
import { useAssistant } from "./store";
import type { ToolPart } from "./types";
import { downloadDoc, downloadZip, loadDoc, shownDoc, useFileViewer, zipNameFor } from "./viewer";
import type { ViewerDoc } from "./viewer";

const PEEK_LINES = 6;
/** Longer lists stay compact: name, type, size and the buttons. */
const PEEK_MAX_FILES = 2;
const PEEK_BYTES = 4096;
const IMAGE_PEEK_BYTES = 6 * 1024 * 1024;
const PEEKABLE = new Set<FileKind>(["code", "text", "markdown", "csv", "json", "html", "svg", "image"]);

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The first lines of a text file, or an image's URL, for the card. */
function usePeek(chatId: string, doc: ViewerDoc, kind: FileKind) {
  const [peek, setPeek] = useState<{ lines?: string[]; more?: boolean; image?: string } | null>(null);
  useEffect(() => {
    if (doc.dir || !PEEKABLE.has(kind)) return;
    const image = kind === "image" || kind === "svg";
    if (image && doc.size > IMAGE_PEEK_BYTES) return;
    let live = true;
    let url = "";
    loadDoc(chatId, doc, image ? IMAGE_PEEK_BYTES : PEEK_BYTES)
      .then((loaded) => {
        if (!live) return;
        if (image) {
          if (loaded.truncated) return;
          url = URL.createObjectURL(new Blob([loaded.bytes as BlobPart], { type: kind === "svg" ? "image/svg+xml" : loaded.mime || doc.mime || "image/png" }));
          setPeek({ image: url });
          return;
        }
        const text = new TextDecoder().decode(loaded.bytes);
        const lines = text.replace(/\n$/, "").split("\n");
        setPeek({ lines: lines.slice(0, PEEK_LINES), more: lines.length > PEEK_LINES || loaded.truncated });
      })
      .catch(() => undefined);
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [chatId, doc, kind]);
  return peek;
}

const FileCard = memo(function FileCard({ chatId, doc, description, peekable, onOpen }: { chatId: string; doc: ViewerDoc; description?: string; peekable: boolean; onOpen: (doc: ViewerDoc) => void }) {
  const notify = useAppStore((state) => state.notify);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState("");
  const kind = doc.dir ? null : kindOf(doc.name, doc.mime);
  const peek = usePeek(chatId, doc, peekable ? (kind ?? "binary") : "binary");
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
      {description ? <p className="afc-desc">{description}</p> : null}
      {peek?.image ? (
        <button type="button" className="afc-peek is-image" onClick={() => onOpen(doc)} aria-label={`Preview ${doc.name}`}>
          <img src={peek.image} alt="" />
        </button>
      ) : peek?.lines ? (
        <button type="button" className={`afc-peek is-text${peek.more ? " has-more" : ""}`} onClick={() => onOpen(doc)} aria-label={`Preview ${doc.name}`}>
          <pre>{peek.lines.join("\n")}</pre>
        </button>
      ) : null}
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
        shownFilesOf(tool).map((file, index) => ({ doc: shownDoc(file, `${tool.id}:${index}`), description: file.description })),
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
        {files.map(({ doc, description }) => (
          <FileCard key={doc.key} chatId={chatId} doc={doc} description={description} peekable={files.length <= PEEK_MAX_FILES} onOpen={open} />
        ))}
      </ul>
    </section>
  );
}
