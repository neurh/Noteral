import { useState } from "react";
import { FileDown, FolderOpen, LoaderCircle } from "lucide-react";
import { api, errorMessage, type MarkdownExport } from "../lib/api";
import { markdownExportSummary } from "../lib/backups";
import { useAppStore } from "../store";

/**
 * Settings → Data → Workspace tools: write the whole workspace out as a
 * folder of Markdown files (sub-pages as folders, links between pages kept,
 * attachments copied, properties as front matter) that Obsidian or any editor
 * can open, and that Import Markdown can bring back.
 */
export function MarkdownExportRow() {
  const notify = useAppStore((state) => state.notify);
  const saveAll = useAppStore((state) => state.saveAll);
  const workspace = useAppStore((state) => state.workspace);
  const [exporting, setExporting] = useState(false);
  const [result, setResult] = useState<MarkdownExport | null>(null);

  async function run() {
    if (!workspace) return;
    let parent = "";
    try {
      parent = await api.chooseExportFolder();
    } catch (error) {
      notify(`Could not open the folder picker: ${errorMessage(error)}`, "error");
      return;
    }
    if (!parent) return;
    setExporting(true);
    try {
      await saveAll();
      const done = await api.exportWorkspaceMarkdown(workspace.id, parent);
      setResult(done);
      notify("Workspace exported as Markdown", "success");
    } catch (error) {
      notify(`Export failed: ${errorMessage(error)}`, "error");
    } finally {
      setExporting(false);
    }
  }

  async function reveal(path: string) {
    try {
      await api.revealMarkdownExport(path);
    } catch (error) {
      notify(errorMessage(error), "error");
    }
  }

  return (
    <>
      <div className="settings-row">
        <span className="settings-row-copy">
          <span className="settings-row-title">Export as Markdown</span>
          <span className="settings-row-desc">
            Write every page of {workspace ? `“${workspace.name}”` : "this workspace"} as .md files, with sub-pages as folders, links and attachments kept. Opens in Obsidian or any editor.
          </span>
        </span>
        <button type="button" className="secondary-button" disabled={exporting || !workspace} onClick={() => void run()}>
          {exporting ? <LoaderCircle size={14} className="spin" /> : <FileDown size={14} />}
          {exporting ? "Exporting…" : "Export…"}
        </button>
      </div>
      {result ? (
        <div className="backup-copy-result" role="status">
          <span className="backup-copy-text">
            <span className="backup-copy-title">Exported {markdownExportSummary(result)}</span>
            <code className="backup-copy-path" title={result.path}>
              <bdi dir="ltr">{result.path}</bdi>
            </code>
          </span>
          <button type="button" className="secondary-button" onClick={() => void reveal(result.path)}>
            <FolderOpen size={14} /> Show
          </button>
        </div>
      ) : null}
    </>
  );
}
