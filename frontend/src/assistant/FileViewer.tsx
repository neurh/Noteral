/**
 * The chat's file viewer: the sandbox folder as a tree, open files as tabs with a previewer
 * for each kind. Only the assistant runs commands in the sandbox; the viewer views, adds,
 * downloads and deletes files. Nothing here reaches outside the chat's sandbox folder.
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DragEvent, FormEvent, KeyboardEvent as ReactKeyboardEvent } from "react";
import {
  AtSign,
  ChevronDown,
  ChevronRight,
  Download,
  File as FileIcon,
  FileArchive,
  FileCode2,
  FileImage,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderOpen,
  FolderTree,
  LoaderCircle,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { Modal } from "../components/Modal";
import { dialogs } from "../lib/dialogs";
import { popups } from "../lib/popups";
import type { PopupMenuItem } from "../lib/popups";
import { useAppStore } from "../store";
import { buildTree, formatBytes, kindOf } from "./fileKinds";
import type { TreeNode } from "./fileKinds";
import { FilePreview } from "./FilePreview";
import { onSandboxChange, sandboxApi, sandboxChanged } from "./sandbox";
import type { SandboxListing } from "./sandbox";
import { useAssistant } from "./store";
import { focusComposer, useComposer } from "./Composer";
import { bytesToBase64, docMention, downloadDoc, downloadZip, sandboxDoc, useFileViewer } from "./viewer";
import type { ViewerDoc } from "./viewer";

const UPLOAD_LIMIT = 100 * 1024 * 1024;

export function fileIconFor(name: string, dir = false, open = false) {
  if (dir) return open ? FolderOpen : Folder;
  const kind = kindOf(name);
  if (kind === "image" || kind === "svg") return FileImage;
  if (kind === "csv") return FileSpreadsheet;
  if (kind === "archive") return FileArchive;
  if (kind === "code" || kind === "json" || kind === "html") return FileCode2;
  if (kind === "markdown" || kind === "text") return FileText;
  return FileIcon;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The modal. Rendered once by the assistant panel; opened with useFileViewer().openViewer. */
export function FileViewer() {
  const open = useFileViewer((state) => state.open);
  const close = useFileViewer((state) => state.close);
  if (!open) return null;
  return (
    <Modal open title="Files" onClose={close} bare width="large" className="fv-modal" bodyClassName="fv-modal-body">
      <ViewerBody />
    </Modal>
  );
}

function useListing(chatId: string) {
  const [listing, setListing] = useState<SandboxListing | null>(null);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => {
    sandboxApi
      .list(chatId)
      .then((next) => {
        setListing(next);
        setError("");
        setVersion((value) => value + 1);
      })
      .catch((err: unknown) => setError(errorText(err)));
  }, [chatId]);
  useEffect(() => {
    refresh();
    return onSandboxChange((changed) => changed === chatId && refresh());
  }, [chatId, refresh]);
  return { listing, error, version, refresh };
}

function ViewerBody() {
  const chatId = useFileViewer((state) => state.chatId);
  const shown = useFileViewer((state) => state.shown);
  const tabs = useFileViewer((state) => state.tabs);
  const active = useFileViewer((state) => state.active);
  const openTab = useFileViewer((state) => state.openTab);
  const closeTab = useFileViewer((state) => state.closeTab);
  const closeTabs = useFileViewer((state) => state.closeTabs);
  const prune = useFileViewer((state) => state.prune);
  const close = useFileViewer((state) => state.close);
  const chatTitle = useAssistant((state) => (state.chat.id === chatId ? state.chat.title : ""));
  const notify = useAppStore((state) => state.notify);
  const { listing, error, version } = useListing(chatId);
  // On a narrow window the tree covers the file, so it starts closed when a file is open.
  const [treeOpen, setTreeOpen] = useState(() => !(active && window.matchMedia("(max-width: 720px)").matches));
  const [busy, setBusy] = useState("");
  const [dragging, setDragging] = useState(false);
  const uploadInput = useRef<HTMLInputElement>(null);
  const tabStrip = useRef<HTMLDivElement>(null);

  const entries = useMemo(() => listing?.entries ?? [], [listing]);
  const tree = useMemo(() => buildTree(entries), [entries]);
  const usage = listing?.usage;
  // Inline files of the reply (sandbox ones are already in the tree).
  const inline = shown.filter((doc) => doc.source.kind === "inline");
  const activeDoc = tabs.find((tab) => tab.key === active) ?? null;

  useEffect(() => {
    if (!listing) return;
    prune(new Set(entries.map((entry) => entry.path)));
  }, [listing, entries, prune]);

  // Bring the active tab into view: a file opened from the tree (or a card) lands at the end
  // of the strip, which may be scrolled out of sight.
  useEffect(() => {
    const strip = tabStrip.current;
    const tab = strip?.querySelector<HTMLElement>(".fv-tab.is-active");
    if (!strip || !tab) return;
    const left = tab.offsetLeft; // the strip is the tab's offset parent
    const right = left + tab.offsetWidth;
    const pad = 24;
    let next = strip.scrollLeft;
    if (left < strip.scrollLeft + pad) next = left - pad;
    else if (right > strip.scrollLeft + strip.clientWidth - pad) next = right - strip.clientWidth + pad;
    if (next === strip.scrollLeft) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    strip.scrollTo({ left: Math.max(0, next), behavior: reduce ? "auto" : "smooth" });
  }, [active, tabs.length]);

  // The strip has no scrollbar; let a plain mouse wheel move it sideways.
  useEffect(() => {
    const strip = tabStrip.current;
    if (!strip) return;
    const onWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX) || strip.scrollWidth <= strip.clientWidth) return;
      event.preventDefault();
      strip.scrollLeft += event.deltaY;
    };
    strip.addEventListener("wheel", onWheel, { passive: false });
    return () => strip.removeEventListener("wheel", onWheel);
  }, [tabs.length > 0]);

  const openDoc = useCallback(
    (doc: ViewerDoc) => {
      openTab(doc);
      if (window.matchMedia("(max-width: 720px)").matches) setTreeOpen(false);
    },
    [openTab],
  );

  const upload = async (files: File[]) => {
    if (!files.length) return;
    setBusy("Adding files…");
    let added = 0;
    try {
      for (const file of files) {
        if (file.size > UPLOAD_LIMIT) {
          notify(`${file.name} is over 100 MB, the most one sandbox file can be.`, "error");
          continue;
        }
        const data = bytesToBase64(new Uint8Array(await file.arrayBuffer()));
        const entry = await sandboxApi.write(chatId, `uploads/${file.name.replace(/[\\/]/g, "_")}`, data, true);
        added++;
        if (files.length === 1) openTab(sandboxDoc(entry.path, entry.size));
      }
      if (added) notify(`Added ${added === 1 ? files[0].name : `${added} files`} to uploads/`, "success");
    } catch (err) {
      notify(`Couldn't add the files: ${errorText(err)}`, "error");
    } finally {
      setBusy("");
      sandboxChanged(chatId);
    }
  };

  const onDrop = (event: DragEvent) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    setDragging(false);
    void upload(Array.from(event.dataTransfer.files));
  };

  const remove = async (node: TreeNode) => {
    const ok = await dialogs.confirm({
      title: `Delete ${node.dir ? "folder" : "file"} “${node.name}”?`,
      message: node.dir ? `Everything in ${node.path}/ is deleted from this chat's sandbox.` : `${node.path} is deleted from this chat's sandbox.`,
      confirmLabel: "Delete",
      danger: true,
    });
    if (!ok) return;
    try {
      await sandboxApi.remove(chatId, node.path);
      sandboxChanged(chatId);
    } catch (err) {
      notify(`Couldn't delete ${node.name}: ${errorText(err)}`, "error");
    }
  };

  const clearAll = async () => {
    const ok = await dialogs.confirm({
      title: "Empty this chat's sandbox?",
      message: `All ${usage?.files ?? 0} files are deleted. Your notes and files outside the sandbox aren't touched.`,
      confirmLabel: "Empty sandbox",
      danger: true,
    });
    if (!ok) return;
    try {
      await sandboxApi.clear(chatId);
      sandboxChanged(chatId);
    } catch (err) {
      notify(`Couldn't empty the sandbox: ${errorText(err)}`, "error");
    }
  };

  const save = async (doc: ViewerDoc) => {
    try {
      const path = await downloadDoc(chatId, doc);
      if (path) notify(`Saved ${doc.dir ? `${doc.name}.zip` : doc.name}`, "success");
    } catch (err) {
      notify(`Couldn't save ${doc.name}: ${errorText(err)}`, "error");
    }
  };

  const saveAll = async () => {
    setBusy("Zipping…");
    try {
      const docs = [...inline, ...(entries.length ? [sandboxDoc("", usage?.bytes ?? 0, true)] : [])];
      const name = `${(chatTitle || "sandbox").replace(/[^\w\- ]+/g, "").trim().slice(0, 60) || "sandbox"}.zip`;
      const path = docs.length === 1 && docs[0].dir ? await downloadDoc(chatId, { ...docs[0], name: name.replace(/\.zip$/, "") }) : await downloadZip(chatId, name, docs);
      if (path) notify(`Saved ${name}`, "success");
    } catch (err) {
      notify(`Couldn't save the files: ${errorText(err)}`, "error");
    } finally {
      setBusy("");
    }
  };

  const reveal = async () => {
    try {
      await sandboxApi.reveal(chatId);
    } catch (err) {
      notify(`Couldn't open the folder: ${errorText(err)}`, "error");
    }
  };

  /** Puts the file in the chat's composer as a mention. Shift-click keeps the viewer open to pick more. */
  const mention = (doc: ViewerDoc, keepOpen = false) => {
    useComposer.getState().addMentions([docMention(doc)]);
    if (keepOpen) {
      notify(`Mentioned ${doc.name} in the chat`, "success");
      return;
    }
    close();
    focusComposer();
  };

  const copyPath = (doc: ViewerDoc) => {
    void navigator.clipboard?.writeText(doc.source.kind === "sandbox" ? doc.source.path : doc.where).then(
      () => notify("Path copied", "success"),
      () => notify("Couldn't copy the path", "error"),
    );
  };

  const openTabMenu = (event: { clientX: number; clientY: number; preventDefault: () => void }, tab: ViewerDoc) => {
    const index = tabs.findIndex((item) => item.key === tab.key);
    const others = tabs.filter((item) => item.key !== tab.key).map((item) => item.key);
    const right = tabs.slice(index + 1).map((item) => item.key);
    const left = tabs.slice(0, Math.max(0, index)).map((item) => item.key);
    const items: PopupMenuItem[] = [
      { id: "close", label: "Close", icon: "x", run: () => closeTab(tab.key) },
      { id: "close-others", label: "Close others", disabled: !others.length, run: () => closeTabs(others) },
      { id: "close-left", label: "Close tabs to the left", disabled: !left.length, run: () => closeTabs(left) },
      { id: "close-right", label: "Close tabs to the right", disabled: !right.length, run: () => closeTabs(right) },
      { id: "close-all", label: "Close all", run: () => closeTabs(tabs.map((item) => item.key)) },
      { type: "separator" },
      { id: "mention", label: "Mention in chat", icon: "at-sign", run: () => mention(tab) },
      { id: "download", label: "Download", icon: "download", run: () => void save(tab) },
      ...(tab.source.kind !== "inline" ? [{ id: "copy-path", label: "Copy path", icon: "copy", run: () => copyPath(tab) } satisfies PopupMenuItem] : []),
    ];
    void popups.contextMenu(event, items, { width: 230 });
  };

  const fileCount = usage?.files ?? 0;
  const empty = listing !== null && !entries.length && !inline.length;
  return (
    <div
      className={`fv${treeOpen ? " is-tree-open" : ""}${dragging ? " is-dragging" : ""}`}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => event.currentTarget === event.target && setDragging(false)}
      onDrop={onDrop}
    >
      <header className="fv-head">
        <button type="button" className="icon-button fv-tree-toggle" onClick={() => setTreeOpen((value) => !value)} aria-pressed={treeOpen} aria-label="Show files" title="Show files">
          <FolderTree size={15} />
        </button>
        <div className="fv-head-copy">
          <h2>Files</h2>
          <p>
            {chatTitle ? <span className="fv-head-chat">{chatTitle}</span> : null}
            <span>{listing ? `${fileCount.toLocaleString()} ${fileCount === 1 ? "file" : "files"} · ${formatBytes(usage?.bytes ?? 0)}` : "Loading…"}</span>
          </p>
        </div>
        <div className="fv-head-actions">
          {busy ? (
            <span className="fv-busy">
              <LoaderCircle size={13} className="spin" aria-hidden="true" />
              {busy}
            </span>
          ) : null}
          <button type="button" className="secondary-button fv-head-button" onClick={() => uploadInput.current?.click()} title="Add files to uploads/">
            <Upload size={14} aria-hidden="true" />
            <span>Add files</span>
          </button>
          <button type="button" className="secondary-button fv-head-button" onClick={() => void saveAll()} disabled={!entries.length && !inline.length} title="Save everything as one zip, starting in Downloads">
            <Download size={14} aria-hidden="true" />
            <span>Download all</span>
          </button>
          <button type="button" className="icon-button" onClick={() => void reveal()} title="Open the sandbox folder in your file manager" aria-label="Open the sandbox folder">
            <FolderOpen size={15} />
          </button>
          <button type="button" className="icon-button" onClick={() => void clearAll()} disabled={!entries.length} title="Empty the sandbox" aria-label="Empty the sandbox">
            <Trash2 size={15} />
          </button>
          <button type="button" className="icon-button" onClick={close} title="Close" aria-label="Close files">
            <X size={16} />
          </button>
        </div>
        <input
          ref={uploadInput}
          type="file"
          multiple
          hidden
          onChange={(event: FormEvent<HTMLInputElement>) => {
            const files = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = "";
            void upload(files);
          }}
        />
      </header>
      <div className="fv-main">
        <nav className="fv-side" aria-label="Sandbox files">
          {inline.length ? (
            <section className="fv-group">
              <h3>In this reply</h3>
              <ul role="tree">
                {inline.map((doc) => {
                  const Icon = fileIconFor(doc.name);
                  return (
                    <li key={doc.key} role="treeitem" aria-selected={doc.key === active}>
                      <div className={`fv-row${doc.key === active ? " is-active" : ""}`} style={{ paddingLeft: 10 }}>
                        <button type="button" className="fv-row-main" onClick={() => openDoc(doc)}>
                          <span className="fv-row-caret" />
                          <Icon size={14} className="fv-row-icon" aria-hidden="true" />
                          <span className="fv-row-name">{doc.name}</span>
                          <span className="fv-row-size">{formatBytes(doc.size)}</span>
                        </button>
                        <span className="fv-row-actions">
                          <button type="button" className="fv-tool" onClick={(event) => mention(doc, event.shiftKey)} title="Mention in chat (Shift-click to keep picking)" aria-label={`Mention ${doc.name} in chat`}>
                            <AtSign size={13} />
                          </button>
                          <button type="button" className="fv-tool" onClick={() => void save(doc)} title="Download" aria-label={`Download ${doc.name}`}>
                            <Download size={13} />
                          </button>
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}
          <section className="fv-group">
            <h3>Sandbox</h3>
            {error ? <p className="fv-side-note is-error">{error}</p> : null}
            {listing && !entries.length ? (
              <p className="fv-side-note">Empty. Files you attach in this chat and files the assistant makes appear here. Drop files here to add them.</p>
            ) : null}
            <ul role="tree">
              {tree.map((node) => (
                <TreeRow key={node.path} node={node} depth={0} active={active} onOpen={openDoc} onMention={mention} onSave={(doc) => void save(doc)} onRemove={(item) => void remove(item)} />
              ))}
            </ul>
          </section>
        </nav>
        <section className="fv-pane">
          {tabs.length ? (
            <div ref={tabStrip} className="fv-tabs" role="tablist" aria-label="Open files">
              {tabs.map((tab) => {
                const Icon = fileIconFor(tab.name);
                return (
                  <div key={tab.key} className={`fv-tab${tab.key === active ? " is-active" : ""}`} role="presentation" title={tab.where} onContextMenu={(event) => openTabMenu(event, tab)}>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={tab.key === active}
                      className="fv-tab-main"
                      onClick={() => openTab(tab)}
                      onAuxClick={(event) => event.button === 1 && closeTab(tab.key)}
                      onKeyDown={(event) => {
                        if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
                          const rect = event.currentTarget.getBoundingClientRect();
                          openTabMenu({ clientX: rect.left + 8, clientY: rect.bottom, preventDefault: () => event.preventDefault() }, tab);
                        }
                      }}
                    >
                      <Icon size={13} aria-hidden="true" />
                      <span>{tab.name}</span>
                    </button>
                    <button type="button" className="fv-tab-close" onClick={() => closeTab(tab.key)} aria-label={`Close ${tab.name}`}>
                      <X size={12} />
                    </button>
                  </div>
                );
              })}
            </div>
          ) : null}
          <div className="fv-pane-body">
            {activeDoc ? (
              <FilePreview key={activeDoc.key} chatId={chatId} doc={activeDoc} version={version} onOpen={openDoc} />
            ) : (
              <div className="fv-empty">
                <FolderOpen size={22} aria-hidden="true" />
                <strong>{empty ? "This chat's sandbox is empty" : "Pick a file to preview it"}</strong>
                <p>
                  {empty
                    ? "Attach files in the chat, drop them here, or ask the assistant to make some. Its files for this chat appear here."
                    : "Text, code, Markdown, tables, JSON, images, PDFs, audio, video and archives open here. Archives can be browsed without extracting them."}
                </p>
              </div>
            )}
          </div>
        </section>
      </div>
      {dragging ? (
        <div className="fv-drop" aria-hidden="true">
          <Upload size={20} />
          <span>Drop to add to uploads/</span>
        </div>
      ) : null}
    </div>
  );
}

const TreeRow = memo(function TreeRow({
  node,
  depth,
  active,
  onOpen,
  onMention,
  onSave,
  onRemove,
}: {
  node: TreeNode;
  depth: number;
  active: string | null;
  onOpen: (doc: ViewerDoc) => void;
  onMention: (doc: ViewerDoc, keepOpen?: boolean) => void;
  onSave: (doc: ViewerDoc) => void;
  onRemove: (node: TreeNode) => void;
}) {
  const [open, setOpen] = useState(depth === 0 && node.children.length <= 40);
  const doc = useMemo(() => sandboxDoc(node.path, node.size, node.dir), [node]);
  const Icon = fileIconFor(node.name, node.dir, open);
  const isActive = doc.key === active;
  const onKey = (event: ReactKeyboardEvent) => {
    if (!node.dir) return;
    if (event.key === "ArrowRight") setOpen(true);
    if (event.key === "ArrowLeft") setOpen(false);
  };
  return (
    <li role="treeitem" aria-expanded={node.dir ? open : undefined} aria-selected={isActive}>
      <div className={`fv-row${isActive ? " is-active" : ""}`} style={{ paddingLeft: 10 + depth * 14 }}>
        <button type="button" className="fv-row-main" onClick={() => (node.dir ? setOpen((value) => !value) : onOpen(doc))} onKeyDown={onKey} title={node.path}>
          <span className="fv-row-caret">{node.dir ? open ? <ChevronDown size={12} /> : <ChevronRight size={12} /> : null}</span>
          <Icon size={14} className="fv-row-icon" aria-hidden="true" />
          <span className="fv-row-name">{node.name}</span>
          <span className="fv-row-size">{node.dir ? node.children.length : formatBytes(node.size)}</span>
        </button>
        <span className="fv-row-actions">
          <button type="button" className="fv-tool" onClick={(event) => onMention(doc, event.shiftKey)} title="Mention in chat (Shift-click to keep picking)" aria-label={`Mention ${node.name} in chat`}>
            <AtSign size={13} />
          </button>
          <button type="button" className="fv-tool" onClick={() => onSave(doc)} title={node.dir ? "Download as zip" : "Download"} aria-label={`Download ${node.name}`}>
            <Download size={13} />
          </button>
          <button type="button" className="fv-tool is-danger" onClick={() => onRemove(node)} title="Delete" aria-label={`Delete ${node.name}`}>
            <Trash2 size={13} />
          </button>
        </span>
      </div>
      {node.dir && open ? (
        <ul role="group">
          {node.children.map((child) => (
            <TreeRow key={child.path} node={child} depth={depth + 1} active={active} onOpen={onOpen} onMention={onMention} onSave={onSave} onRemove={onRemove} />
          ))}
        </ul>
      ) : null}
    </li>
  );
});

