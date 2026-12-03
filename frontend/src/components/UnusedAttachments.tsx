import { useEffect, useState } from "react";
import { ChevronRight, FileSearch, LoaderCircle, Trash2 } from "lucide-react";
import { api, errorMessage, type UnusedAsset, type UnusedAssetsReport } from "../lib/api";
import { formatBytes } from "../lib/backups";
import { dialogs } from "../lib/dialogs";
import { relativeTime } from "../lib/format";
import { useAppStore } from "../store";

/** A scan result whose list is never null. */
type ScanResult = Omit<UnusedAssetsReport, "assets"> & { assets: UnusedAsset[] };

/** "1 file" / "3 files". */
export function fileCountLabel(count: number): string {
  return `${count} ${count === 1 ? "file" : "files"}`;
}

/**
 * Settings → Data → Storage. Finds attachment files that no page, page in the
 * trash, old version or setting mentions any more, and deletes them only after
 * the user confirms. Scanning never changes anything.
 */
export function UnusedAttachments() {
  const workspace = useAppStore((state) => state.workspace);
  const notify = useAppStore((state) => state.notify);
  const saveAll = useAppStore((state) => state.saveAll);
  const [report, setReport] = useState<ScanResult | null>(null);
  const [scanning, setScanning] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");
  const [listOpen, setListOpen] = useState(false);
  const workspaceId = workspace?.id ?? "";

  // A scan belongs to one workspace.
  useEffect(() => {
    setReport(null);
    setError("");
    setListOpen(false);
  }, [workspaceId]);

  async function scan(): Promise<ScanResult | null> {
    if (!workspaceId) return null;
    setScanning(true);
    setError("");
    try {
      // Pending edits may mention an attachment; save them so they count.
      await saveAll();
      const next = await api.scanUnusedAssets(workspaceId);
      const clean: ScanResult = { ...next, assets: next.assets ?? [] };
      setReport(clean);
      return clean;
    } catch (err) {
      setError(errorMessage(err));
      return null;
    } finally {
      setScanning(false);
    }
  }

  async function remove() {
    if (!report || report.assets.length === 0 || !workspaceId) return;
    const count = report.assets.length;
    const confirmed = await dialogs.confirm({
      title: `Delete ${fileCountLabel(count)}?`,
      message: `${fileCountLabel(count)} (${formatBytes(report.totalSize)}) that nothing in this library mentions will be deleted from the attachments folder. Each file is checked again first, and any that is in use by then is kept. Older backups still hold copies.`,
      confirmLabel: `Delete ${fileCountLabel(count)}`,
      danger: true,
    });
    if (!confirmed) return;
    setDeleting(true);
    try {
      const result = await api.deleteUnusedAssets(workspaceId, report.assets.map((asset) => asset.path));
      const kept = result.skipped > 0 ? ` ${fileCountLabel(result.skipped)} kept because ${result.skipped === 1 ? "it is" : "they are"} in use or gone.` : "";
      notify(`Deleted ${fileCountLabel(result.deleted)}, freeing ${formatBytes(result.freed)}.${kept}`, "success");
      setListOpen(false);
      await scan();
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setDeleting(false);
    }
  }

  const busy = scanning || deleting;
  const found = report?.assets.length ?? 0;

  return (
    <section className="settings-group unused-attachments">
      <div className="settings-group-head">
        <h4>Storage</h4>
        <p>Images and files stay in the library folder after the page or block that used them is gone.</p>
      </div>
      <div className="settings-row">
        <span className="settings-row-copy">
          <span className="settings-row-title">Unused attachments</span>
          <span className="settings-row-desc">
            Look for files in {workspace?.name ? `“${workspace.name}”` : "this workspace"} that no page, page in the trash, old version or setting mentions. Files added in the last day are left alone.
          </span>
        </span>
        <button type="button" className="secondary-button" disabled={busy || !workspaceId} onClick={() => void scan()}>
          {scanning ? <LoaderCircle size={14} className="spin" /> : <FileSearch size={14} />}
          {scanning ? "Checking…" : report ? "Check again" : "Find unused attachments"}
        </button>
      </div>

      {error ? <p className="unused-error" role="alert">Couldn't check the attachments: {error}</p> : null}

      {report && !error ? (
        found === 0 ? (
          <p className="backup-empty" role="status">
            No unused attachments. {report.checked > 0 ? `All ${fileCountLabel(report.checked)} are in use or were added in the last day.` : "This workspace has no attachments yet."}
          </p>
        ) : (
          <div className="unused-result" role="status">
            <div className="unused-summary">
              <button
                type="button"
                className="unused-toggle"
                aria-expanded={listOpen}
                aria-controls="unused-attachment-list"
                onClick={() => setListOpen((open) => !open)}
              >
                <ChevronRight size={14} className="backup-chevron" aria-hidden="true" />
                <span className="unused-count">{fileCountLabel(found)} unused</span>
                <span className="unused-size">{formatBytes(report.totalSize)}</span>
              </button>
              <button type="button" className="text-button danger" disabled={busy} onClick={() => void remove()}>
                {deleting ? <LoaderCircle size={13} className="spin" /> : <Trash2 size={13} />} Delete {fileCountLabel(found)}
              </button>
            </div>
            {listOpen ? (
              <ul className="unused-list" id="unused-attachment-list">
                {report.assets.map((asset) => (
                  <li key={asset.path} className="unused-item">
                    <span className="unused-name" title={asset.path}>{asset.name}</span>
                    <span className="unused-meta">
                      {formatBytes(asset.size)} · added {relativeTime(asset.modTime)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        )
      ) : null}
    </section>
  );
}
