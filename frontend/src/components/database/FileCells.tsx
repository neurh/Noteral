import { FileText, LoaderCircle, Maximize2, Upload, X } from "lucide-react";
import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type MouseEvent as ReactMouseEvent } from "react";
import { createRoot } from "react-dom/client";
import { api, errorMessage } from "../../lib/api";
import { fileToBase64 } from "../../lib/base64";
import { formatBytes } from "../../lib/backups";
import { cellValue, fileValues, isImageFile, type DatabaseRow, type FileValue, type Property } from "../../lib/database";
import { useAppStore } from "../../store";
import { ImageViewer, type ViewerImage } from "../ImageViewer";
import { consumeDragClick, startReorder } from "./dragReorder";
import { Popover } from "./Popover";
import type { DatabaseApi } from "./useDatabase";
import "../../styles/database-files.css";

/** The image types the workspace accepts (the server checks the bytes too). */
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/bmp"];
/** The workspace's attachment limit (internal/assets MaxBytes). */
const MAX_BYTES = 50 * 1024 * 1024;
/** Thumbnails a table cell or card shows before "+N". */
const MAX_THUMBS = 4;

const isImage = (file: FileValue) => isImageFile(file.name) || isImageFile(file.url);

/**
 * Shows images full window. The viewer gets its own root so it outlives the
 * cell editor or card it was opened from; marked as a modal, popovers under it
 * step aside instead of closing.
 */
export function viewImages(files: FileValue[], start: number) {
  const images: ViewerImage[] = files.map((file) => ({ src: file.url, caption: file.name, blockId: file.url }));
  if (!images.length) return;
  const host = document.createElement("div");
  host.className = "modal-backdrop db-viewer-host";
  document.body.appendChild(host);
  const root = createRoot(host);
  const previous = document.activeElement as HTMLElement | null;
  const close = () => {
    root.unmount();
    host.remove();
    if (previous?.isConnected) previous.focus({ preventScroll: true });
  };
  function Host() {
    const [index, setIndex] = useState(Math.min(Math.max(start, 0), images.length - 1));
    return <ImageViewer images={images} index={index} onIndex={setIndex} onClose={close} />;
  }
  root.render(<Host />);
}

const stop = (event: ReactMouseEvent) => event.stopPropagation();

/** Read-only cell: thumbnails for images, name chips for files. */
export function FilesValue({ property, row, compact }: { property: Property; row: DatabaseRow; compact?: boolean }) {
  const files = fileValues(cellValue(row, property));
  if (!files.length) return null;
  if (property.type === "images") {
    const shown = compact ? files.slice(0, MAX_THUMBS) : files;
    const more = files.length - shown.length;
    return (
      <span className={`db-thumbs ${compact ? "is-compact" : ""}`}>
        {shown.map((file, index) => (
          <button
            key={file.url}
            type="button"
            className="db-thumb"
            title={file.name}
            aria-label={`View ${file.name}`}
            onMouseDown={stop}
            onClick={(event) => {
              event.stopPropagation();
              viewImages(files, index);
            }}
          >
            <img src={file.url} alt="" loading="lazy" draggable={false} />
          </button>
        ))}
        {more > 0 ? <span className="db-thumbs-more">+{more}</span> : null}
      </span>
    );
  }
  return (
    <span className={`db-file-chips ${compact ? "is-compact" : ""}`}>
      {files.map((file) => (
        <FileChip key={file.url} file={file} files={files} />
      ))}
    </span>
  );
}

/** One file as a chip: images open in the viewer, anything else opens on its own. */
function FileChip({ file, files }: { file: FileValue; files: FileValue[] }) {
  const image = isImage(file);
  return (
    <a
      className="db-file-chip"
      href={file.url}
      target="_blank"
      rel="noreferrer"
      title={file.size ? `${file.name} · ${formatBytes(file.size)}` : file.name}
      onMouseDown={stop}
      onClick={(event) => {
        event.stopPropagation();
        if (!image) return;
        event.preventDefault();
        const images = files.filter(isImage);
        viewImages(images, images.indexOf(file));
      }}
    >
      {image ? <img className="db-file-chip-thumb" src={file.url} alt="" loading="lazy" draggable={false} /> : <FileText size={13} aria-hidden />}
      <span className="db-file-chip-name">{file.name}</span>
    </a>
  );
}

interface FilesEditorProps {
  property: Property;
  row: DatabaseRow;
  db: DatabaseApi;
  anchor: HTMLElement;
  onClose: () => void;
}

/** The cell editor: the uploads in order (drag to reorder), open, remove, and add more by picking, dropping or pasting. */
export function FilesEditor({ property, row, db, anchor, onClose }: FilesEditorProps) {
  const workspaceId = useAppStore((state) => state.workspace?.id);
  const images = property.type === "images";
  const files = fileValues(cellValue(row, property));
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(0);
  const [error, setError] = useState("");
  const [over, setOver] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  /** Rewrites the stored list from the latest value (uploads finish while other edits land). */
  function change(update: (files: FileValue[]) => FileValue[]) {
    db.setValues(row.id, (values) => {
      const next = update(fileValues(values[property.id]));
      const copy = { ...values };
      if (next.length) copy[property.id] = next;
      else delete copy[property.id];
      return copy;
    });
  }

  async function upload(picked: File[]) {
    if (!picked.length) return;
    setError("");
    if (!workspaceId) {
      setError("Open a workspace to upload files.");
      return;
    }
    const problems: string[] = [];
    const accepted = picked.filter((file) => {
      if (images && !IMAGE_TYPES.includes(file.type)) {
        problems.push(`${file.name} isn't a PNG, JPG, GIF, WebP, AVIF or BMP image.`);
        return false;
      }
      if (file.size === 0) {
        problems.push(`${file.name} is empty.`);
        return false;
      }
      if (file.size > MAX_BYTES) {
        problems.push(`${file.name} is larger than 50 MB.`);
        return false;
      }
      return true;
    });
    setBusy((count) => count + accepted.length);
    for (const file of accepted) {
      try {
        const data = await fileToBase64(file);
        const asset = await api.saveAsset(workspaceId, row.id, file.name || (images ? "image.png" : "file"), data);
        const saved: FileValue = { url: asset.url, name: file.name || asset.name, size: asset.size || file.size };
        change((current) => [...current.filter((item) => item.url !== saved.url), saved]);
      } catch (cause) {
        problems.push(`${file.name}: ${errorMessage(cause)}`);
      } finally {
        if (alive.current) setBusy((count) => Math.max(0, count - 1));
      }
    }
    if (alive.current && problems.length) setError(problems.join(" "));
  }

  function remove(file: FileValue) {
    change((current) => current.filter((item) => item.url !== file.url));
  }

  function onDrop(id: string, targetId: string, after: boolean) {
    change((current) => {
      const moving = current.find((item) => item.url === id);
      if (!moving) return current;
      const rest = current.filter((item) => item.url !== id);
      const at = rest.findIndex((item) => item.url === targetId);
      if (at < 0) return current;
      rest.splice(after ? at + 1 : at, 0, moving);
      return rest;
    });
  }

  function onDragOver(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "copy";
    setOver(true);
  }

  function onFileDrop(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.stopPropagation();
    setOver(false);
    void upload([...event.dataTransfer.files]);
  }

  function onPaste(event: ClipboardEvent<HTMLDivElement>) {
    const pasted = [...event.clipboardData.files];
    if (!pasted.length) return;
    event.preventDefault();
    void upload(pasted);
  }

  const noun = images ? "image" : "file";
  const viewable = files.filter(isImage);

  return (
    <Popover anchor={anchor} onClose={onClose} placement="cover" width={320} matchWidth className="db-cell-popover is-panel" label={`Edit ${property.name}`}>
      <div
        className={`db-files-editor ${over ? "is-over" : ""}`}
        onDragEnter={onDragOver}
        onDragOver={onDragOver}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
        }}
        onDrop={onFileDrop}
        onPaste={onPaste}
        tabIndex={-1}
      >
        {files.length ? (
          <>
            <div className="db-menu-label">{images ? "Images" : "Files"} · {files.length}</div>
            <div className="db-files-list db-reorder-list" ref={list} role="list" aria-label={property.name}>
              {files.map((file) => {
                const image = isImage(file);
                return (
                  <div
                    key={file.url}
                    className={`db-file-row ${files.length > 1 ? "is-movable" : ""}`}
                    role="listitem"
                    data-reorder-id={files.length > 1 ? file.url : undefined}
                    onPointerDown={(event) => {
                      if (files.length < 2 || (event.target as HTMLElement).closest("button, a")) return;
                      if (list.current) startReorder(event, { axis: "y", container: list.current, id: file.url, onDrop, autoScroll: true });
                    }}
                  >
                    {image ? (
                      <button
                        type="button"
                        className="db-file-row-thumb"
                        aria-label={`View ${file.name}`}
                        onClick={() => {
                          if (consumeDragClick()) return;
                          viewImages(viewable, viewable.indexOf(file));
                        }}
                      >
                        <img src={file.url} alt="" loading="lazy" draggable={false} />
                      </button>
                    ) : (
                      <span className="db-file-row-icon" aria-hidden>
                        <FileText size={15} />
                      </span>
                    )}
                    <span className="db-file-row-text">
                      <span className="db-file-row-name" title={file.name}>{file.name}</span>
                      {file.size ? <span className="db-file-row-size">{formatBytes(file.size)}</span> : null}
                    </span>
                    {image ? (
                      <button type="button" className="icon-button tiny" title="View" aria-label={`View ${file.name}`} onClick={() => viewImages(viewable, viewable.indexOf(file))}>
                        <Maximize2 size={12} />
                      </button>
                    ) : (
                      <a className="icon-button tiny" href={file.url} target="_blank" rel="noreferrer" title="Open" aria-label={`Open ${file.name}`}>
                        <Maximize2 size={12} />
                      </a>
                    )}
                    <button type="button" className="icon-button tiny" title="Remove" aria-label={`Remove ${file.name}`} onClick={() => remove(file)}>
                      <X size={13} />
                    </button>
                  </div>
                );
              })}
            </div>
          </>
        ) : null}
        <div className="db-files-add">
          <button type="button" className="db-files-drop" onClick={() => input.current?.click()} disabled={busy > 0}>
            {busy > 0 ? (
              <>
                <LoaderCircle size={15} className="spin" aria-hidden /> Uploading {busy > 1 ? `${busy} ${noun}s` : noun}…
              </>
            ) : (
              <>
                <Upload size={15} aria-hidden /> {files.length ? `Add ${images ? "images" : "files"}` : `Upload ${images ? "images" : "files"}`}
                <span className="db-files-drop-hint">or drop them here</span>
              </>
            )}
          </button>
          <input
            ref={input}
            type="file"
            multiple
            hidden
            accept={images ? IMAGE_TYPES.join(",") : undefined}
            onChange={(event) => {
              const picked = [...(event.target.files ?? [])];
              event.target.value = "";
              void upload(picked);
            }}
          />
        </div>
        {error ? <p className="db-menu-hint is-warning" role="alert">{error}</p> : null}
      </div>
    </Popover>
  );
}
