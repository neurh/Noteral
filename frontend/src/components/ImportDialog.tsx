import { useEffect, useRef, useState } from "react";
import { CircleAlert, CircleCheck, FileText, FolderInput, FolderOpen, LoaderCircle, Table2 } from "lucide-react";
import { api, errorMessage } from "../lib/api";
import { serializeSchema } from "../lib/database";
import { CSV_IMPORT_ROW_LIMIT, csvBaseName, csvToDatabase, parseCSV } from "../lib/databaseCsv";
import { markdownToBlocks } from "../lib/markdownDoc";
import { buildImportPlan, runImport, sourcesFromFiles, type ImportPlan, type ImportProgress, type ImportResult } from "../lib/markdownImport";
import { kindOf, useAppStore } from "../store";
import { Modal } from "./Modal";
import "../styles/import.css";
import { pageFromState } from "../lib/pageSelectors";

type Step = { kind: "pick" } | { kind: "csv"; name: string; label: string } | { kind: "review"; plan: ImportPlan } | { kind: "running"; plan: ImportPlan; label: string; progress: ImportProgress | null } | { kind: "done"; plan: ImportPlan; result: ImportResult; backedUp: boolean };

function plural(n: number, one: string, many = `${one}s`) {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}

/** Rows sent per createItems call (the store caps a batch at 1000). */
const CSV_BATCH = 500;

/**
 * Import a folder of Markdown notes (an Obsidian vault, or any Markdown export).
 * Everything lands under one new folder, and a backup is taken first.
 * A CSV file becomes a new database instead.
 */
export function ImportDialog() {
  const open = useAppStore((state) => state.overlay === "import");
  const setOverlay = useAppStore((state) => state.setOverlay);
  const workspace = useAppStore((state) => state.workspace);
  const createItems = useAppStore((state) => state.createItems);
  const selectPage = useAppStore((state) => state.selectPage);
  const saveAll = useAppStore((state) => state.saveAll);
  const notify = useAppStore((state) => state.notify);
  const [step, setStep] = useState<Step>({ kind: "pick" });
  const folderInput = useRef<HTMLInputElement>(null);
  const filesInput = useRef<HTMLInputElement>(null);
  const csvInput = useRef<HTMLInputElement>(null);
  const running = step.kind === "running" || step.kind === "csv";

  useEffect(() => {
    if (!open) setStep({ kind: "pick" });
  }, [open]);

  function close() {
    if (!running) setOverlay(null);
  }

  function picked(files: FileList | null) {
    if (!files?.length) return;
    const plan = buildImportPlan(sourcesFromFiles(Array.from(files)));
    if (!plan.notes.length) {
      notify("No Markdown files (.md) were found there.", "error");
      return;
    }
    setStep({ kind: "review", plan });
  }

  async function start(plan: ImportPlan) {
    const workspaceId = workspace?.id;
    if (!workspaceId) return;
    setStep({ kind: "running", plan, label: "Taking a backup first…", progress: null });
    let backedUp = true;
    try {
      await saveAll();
      await api.backupNow();
    } catch {
      backedUp = false;
    }
    setStep({ kind: "running", plan, label: "Creating pages…", progress: null });
    try {
      const result = await runImport(
        plan,
        {
          createItems: async (kind, parentId, items) => (await createItems(kind, parentId, items)).map((meta) => meta.id),
          savePage: async (pageId, docJson) => {
            await api.savePage(workspaceId, pageId, docJson, 1);
          },
          saveAsset: async (pageId, filename, base64) => {
            const asset = await api.saveAsset(workspaceId, pageId, filename, base64);
            return { url: asset.url, name: asset.name || filename };
          },
          markdownToBlocks,
        },
        (progress) => setStep({ kind: "running", plan, label: progress.current ? `Importing ${progress.current}` : "Finishing…", progress }),
      );
      setStep({ kind: "done", plan, result, backedUp });
    } catch (error) {
      notify(`Import stopped: ${errorMessage(error)}`, "error");
      setStep({ kind: "review", plan });
    }
  }

  // The new database goes under the open page (or folder), else at the top.
  function csvParent(): { id: string; name: string } {
    const state = useAppStore.getState();
    const active = [pageFromState(state, state.activePageId)].find((page) => page && !page.deletedAt);
    const parent = active ? pageFromState(state, active.parentId) : undefined;
    const kind = kindOf(active);
    if (active && (kind === "page" || kind === "folder") && kindOf(parent) !== "database") return { id: active.id, name: active.title || "Untitled" };
    return { id: "", name: workspace?.name ?? "this workspace" };
  }

  async function importCsv(file: File) {
    const name = csvBaseName(file.name);
    setStep({ kind: "csv", name, label: `Reading ${file.name}…` });
    let createdId = "";
    try {
      const table = csvToDatabase(parseCSV(await file.text()));
      if (!table) {
        notify("That file has no rows.", "error");
        setStep({ kind: "pick" });
        return;
      }
      const parent = csvParent();
      const state = useAppStore.getState();
      const database = await state.createItem("database", parent.id, { title: name, data: serializeSchema(table.schema), open: false });
      if (!database) throw new Error("The database could not be created.");
      createdId = database.id;
      for (let start = 0; start < table.rows.length; start += CSV_BATCH) {
        setStep({ kind: "csv", name, label: `Adding rows ${(start + 1).toLocaleString()}–${Math.min(start + CSV_BATCH, table.rows.length).toLocaleString()} of ${table.rows.length.toLocaleString()}…` });
        await createItems("page", database.id, table.rows.slice(start, start + CSV_BATCH));
      }
      setOverlay(null);
      await selectPage(database.id);
      const where = parent.id ? ` in “${parent.name}”` : "";
      if (table.skipped) {
        notify(`Imported the first ${plural(CSV_IMPORT_ROW_LIMIT, "row")} into “${name}”${where}. ${plural(table.skipped, "more row was", "more rows were")} left out.`, "info");
      } else {
        notify(`Imported ${plural(table.rows.length, "row")} into “${name}”${where}.`, "success");
      }
    } catch (error) {
      notify(`Import stopped: ${errorMessage(error)}${createdId ? " The rows added so far are in the new database." : ""}`, "error");
      setStep({ kind: "pick" });
    }
  }

  async function openImported(result: ImportResult) {
    setOverlay(null);
    await selectPage(result.rootId);
  }

  const footer =
    step.kind === "review" ? (
      <>
        <button type="button" className="secondary-button" onClick={() => setStep({ kind: "pick" })}>
          Back
        </button>
        <button type="button" className="primary-button" onClick={() => void start(step.plan)}>
          <FolderInput size={14} /> Import {plural(step.plan.notes.length, "note")}
        </button>
      </>
    ) : step.kind === "done" ? (
      <>
        <button type="button" className="secondary-button" onClick={close}>
          Close
        </button>
        <button type="button" className="primary-button" onClick={() => void openImported(step.result)}>
          <FolderOpen size={14} /> Open “{step.plan.root.name}”
        </button>
      </>
    ) : null;

  return (
    <Modal open={open} title="Import" subtitle="Bring notes in from Obsidian or any folder of .md files, or a spreadsheet as a database." onClose={close} width="medium" className="import-modal" footer={footer}>
      <input
        ref={folderInput}
        type="file"
        hidden
        multiple
        {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
        onChange={(event) => {
          picked(event.currentTarget.files);
          event.currentTarget.value = "";
        }}
      />
      <input
        ref={filesInput}
        type="file"
        hidden
        multiple
        accept=".md,.markdown,.mdown,.mkd,text/markdown"
        onChange={(event) => {
          picked(event.currentTarget.files);
          event.currentTarget.value = "";
        }}
      />

      <input
        ref={csvInput}
        type="file"
        hidden
        accept=".csv,text/csv"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void importCsv(file);
        }}
      />

      {step.kind === "pick" ? (
        <div className="import-pick">
          <div className="import-choices">
            <button type="button" className="import-choice" onClick={() => folderInput.current?.click()}>
              <FolderOpen size={18} aria-hidden />
              <span className="import-choice-title">Choose a folder</span>
              <span className="import-choice-desc">An Obsidian vault or a folder of notes. Subfolders, images and attachments come along.</span>
            </button>
            <button type="button" className="import-choice" onClick={() => filesInput.current?.click()}>
              <FileText size={18} aria-hidden />
              <span className="import-choice-title">Choose files</span>
              <span className="import-choice-desc">One or more .md files. Links between them are kept.</span>
            </button>
          </div>
          <ul className="import-notes">
            <li>
              <strong>[[Wikilinks]]</strong> and links to other .md files become page links, so backlinks and the graph work.
            </li>
            <li>
              <strong>Front matter</strong> becomes page properties: tags, dates, numbers, checkboxes and links.
            </li>
            <li>
              <strong>Embedded images and files</strong> are copied into this workspace. Callouts such as <code>&gt; [!tip]</code> become callouts.
            </li>
            <li>Everything goes into one new folder, and a backup is taken first. Nothing you already have is changed.</li>
          </ul>
          <div className="import-csv">
            <span className="import-section-label">Spreadsheet</span>
            <button type="button" className="import-choice import-choice-row" onClick={() => csvInput.current?.click()}>
              <Table2 size={18} aria-hidden />
              <span className="import-choice-copy">
                <span className="import-choice-title">Choose a CSV file</span>
                <span className="import-choice-desc">Becomes a new database. The first column names the rows; numbers, dates, checkboxes and repeated values become typed properties.</span>
              </span>
            </button>
          </div>
        </div>
      ) : null}

      {step.kind === "review" ? (
        <div className="import-review">
          <div className="import-summary">
            <FolderInput size={18} aria-hidden />
            <span>
              <span className="import-summary-title">{step.plan.root.name}</span>
              <span className="import-summary-meta">
                {[
                  plural(step.plan.notes.length, "note"),
                  step.plan.folderCount ? plural(step.plan.folderCount, "folder") : "",
                  step.plan.attachments.length ? plural(step.plan.attachments.length, "other file") : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </span>
          </div>
          <p className="import-hint">
            It will be added as a new folder named “{step.plan.root.name}” at the top of {workspace?.name ?? "this workspace"}. Only attachments that notes use are copied.
            {step.plan.skipped ? ` ${plural(step.plan.skipped, "hidden file")} (such as .obsidian settings) will be skipped.` : ""}
          </p>
        </div>
      ) : null}

      {step.kind === "csv" ? (
        <div className="import-running" role="status" aria-live="polite">
          <LoaderCircle size={18} className="spin" aria-hidden />
          <div className="import-running-copy">
            <span className="import-running-label">Importing “{step.name}”</span>
            <span className="import-running-meta">{step.label}</span>
          </div>
        </div>
      ) : null}

      {step.kind === "running" ? (
        <div className="import-running" role="status" aria-live="polite">
          <LoaderCircle size={18} className="spin" aria-hidden />
          <div className="import-running-copy">
            <span className="import-running-label">{step.label}</span>
            <div className="import-bar" aria-hidden>
              <span style={{ width: step.progress && step.progress.total ? `${Math.round((step.progress.done / step.progress.total) * 100)}%` : "4%" }} />
            </div>
            <span className="import-running-meta">
              {step.progress ? `${step.progress.done.toLocaleString()} of ${plural(step.progress.total, "note")}` : "Keep this window open."}
            </span>
          </div>
        </div>
      ) : null}

      {step.kind === "done" ? (
        <div className="import-done">
          <div className="import-summary">
            {step.result.failures.length ? <CircleAlert size={18} className="import-warn" aria-hidden /> : <CircleCheck size={18} className="import-ok" aria-hidden />}
            <span>
              <span className="import-summary-title">Imported {plural(step.result.pages, "note")}</span>
              <span className="import-summary-meta">
                {[
                  step.result.folders ? plural(step.result.folders, "folder") : "",
                  plural(step.result.links, "link"),
                  step.result.attachments ? plural(step.result.attachments, "attachment") : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </span>
          </div>
          {step.result.unresolved ? (
            <p className="import-hint">
              {plural(step.result.unresolved, "link")} pointed at notes or files that weren’t in the import. They were kept as plain text.
            </p>
          ) : null}
          {!step.backedUp ? <p className="import-hint">A backup could not be taken before importing.</p> : null}
          {step.result.failures.length ? (
            <details className="import-failures" open={step.result.failures.length <= 5}>
              <summary>{plural(step.result.failures.length, "problem")}</summary>
              <ul>
                {step.result.failures.map((failure) => (
                  <li key={failure.path + failure.message}>
                    <span className="import-failure-path">{failure.path}</span>
                    <span className="import-failure-msg">{failure.message}</span>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      ) : null}
    </Modal>
  );
}
