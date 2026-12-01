import { useCallback, useEffect, useState } from "react";
import { ArchiveRestore, ChevronRight, DatabaseBackup, FileSearch, FolderOpen, HardDriveDownload, LoaderCircle } from "lucide-react";
import { api, errorMessage, type BackupInfo, type ExternalBackup, type Workspace } from "../lib/api";
import { attachmentCountLabel, backupSummary, backupWhen, externalBackupSummary, pageCountLabel } from "../lib/backups";
import { useAppStore } from "../store";

/**
 * Settings → Data → Backups. Lists the snapshots Noteral writes every day,
 * takes one on demand, and restores a workspace from a snapshot as a new
 * workspace so nothing live is ever overwritten.
 */
export function BackupSettings() {
  const notify = useAppStore((state) => state.notify);
  const saveAll = useAppStore((state) => state.saveAll);
  const refreshWorkspaces = useAppStore((state) => state.refreshWorkspaces);
  const openWorkspace = useAppStore((state) => state.openWorkspace);
  const setOverlay = useAppStore((state) => state.setOverlay);
  const openBackupPages = useAppStore((state) => state.openBackupPages);
  const [backups, setBackups] = useState<BackupInfo[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [backingUp, setBackingUp] = useState(false);
  const [restoring, setRestoring] = useState<string | null>(null);
  const [restored, setRestored] = useState<Record<string, Workspace>>({});
  const [copying, setCopying] = useState(false);
  const [copied, setCopied] = useState<ExternalBackup | null>(null);

  const load = useCallback(async () => {
    try {
      const list = (await api.listBackups()) ?? [];
      setBackups(list);
      setLoadError("");
      return list;
    } catch (error) {
      setLoadError(errorMessage(error));
      setBackups([]);
      return [];
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function backupNow() {
    setBackingUp(true);
    try {
      // Flush the open editor first so the snapshot holds the latest words.
      await saveAll();
      const info = await api.backupNow();
      await load();
      setExpanded(info.id);
      notify("Backup saved", "success");
    } catch (error) {
      notify(`Backup failed: ${errorMessage(error)}`, "error");
    } finally {
      setBackingUp(false);
    }
  }

  async function saveCopy() {
    let parent = "";
    try {
      parent = await api.chooseBackupFolder();
    } catch (error) {
      notify(`Could not open the folder picker: ${errorMessage(error)}`, "error");
      return;
    }
    if (!parent) return;
    setCopying(true);
    try {
      await saveAll();
      const result = await api.saveBackupCopy(parent);
      setCopied(result);
      notify("Backup copy saved", "success");
    } catch (error) {
      notify(`Backup copy failed: ${errorMessage(error)}`, "error");
    } finally {
      setCopying(false);
    }
  }

  async function revealCopy(path: string) {
    try {
      await api.revealBackupCopy(path);
    } catch (error) {
      notify(errorMessage(error), "error");
    }
  }

  async function restore(backup: BackupInfo, workspaceId: string) {
    const key = `${backup.id}/${workspaceId}`;
    setRestoring(key);
    try {
      const workspace = await api.restoreWorkspaceBackup(backup.id, workspaceId);
      setRestored((current) => ({ ...current, [key]: workspace }));
      await refreshWorkspaces();
      notify(`Restored as “${workspace.name}”`, "success");
    } catch (error) {
      notify(`Restore failed: ${errorMessage(error)}`, "error");
    } finally {
      setRestoring(null);
    }
  }

  async function openRestored(workspace: Workspace) {
    setOverlay(null);
    await openWorkspace(workspace.id);
  }

  return (
    <section className="settings-group backup-settings">
      <div className="settings-group-head">
        <h4>Backups</h4>
        <p>
          Noteral saves a snapshot of every workspace once a day and keeps the last 7. Restoring adds the backup as a new
          workspace beside your current one, so nothing you have now is overwritten.
        </p>
      </div>

      <div className="settings-row">
        <span className="settings-row-copy">
          <span className="settings-row-title">Take a snapshot</span>
          <span className="settings-row-desc">Take a snapshot before a big reorganisation or import. The last 5 are kept.</span>
        </span>
        <button type="button" className="secondary-button" disabled={backingUp} onClick={() => void backupNow()}>
          {backingUp ? <LoaderCircle size={14} className="spin" /> : <DatabaseBackup size={14} />}
          {backingUp ? "Backing up…" : "Back up now"}
        </button>
      </div>

      <div className="settings-row">
        <span className="settings-row-copy">
          <span className="settings-row-title">Keep a copy off this computer</span>
          <span className="settings-row-desc">
            Copies every workspace and attachment to a folder you choose — a USB drive or a synced folder — so a lost
            or broken disk doesn’t take your notes with it.
          </span>
        </span>
        <button type="button" className="secondary-button" disabled={copying} onClick={() => void saveCopy()}>
          {copying ? <LoaderCircle size={14} className="spin" /> : <HardDriveDownload size={14} />}
          {copying ? "Saving copy…" : "Save a copy to…"}
        </button>
      </div>
      {copied ? (
        <div className="backup-copy-result" role="status">
          <span className="backup-copy-text">
            <span className="backup-copy-title">Saved {externalBackupSummary(copied)}</span>
            <code className="backup-copy-path" title={copied.path}>
              <bdi dir="ltr">{copied.path}</bdi>
            </code>
          </span>
          <button type="button" className="secondary-button" onClick={() => void revealCopy(copied.path)}>
            <FolderOpen size={14} /> Show
          </button>
        </div>
      ) : null}

      {loadError ? <p className="backup-empty" role="alert">Could not read backups: {loadError}</p> : null}
      {backups === null ? <p className="backup-empty">Loading backups…</p> : null}
      {backups && backups.length === 0 && !loadError ? (
        <p className="backup-empty">No backups yet. The first one is written a few seconds after Noteral starts.</p>
      ) : null}

      {backups && backups.length > 0 ? (
        <ul className="backup-list" aria-label="Backups">
          {backups.map((backup) => {
            const isOpen = expanded === backup.id;
            return (
              <li key={backup.id} className={isOpen ? "backup-item open" : "backup-item"}>
                <button
                  type="button"
                  className="backup-item-head"
                  aria-expanded={isOpen}
                  onClick={() => setExpanded(isOpen ? null : backup.id)}
                >
                  <ChevronRight size={14} className="backup-chevron" aria-hidden />
                  <span className="backup-item-when">{backupWhen(backup)}</span>
                  <span className="backup-item-meta">{backupSummary(backup)}</span>
                </button>
                {isOpen ? (
                  <ul className="backup-workspaces">
                    {(backup.workspaces ?? []).map((ws) => {
                      const key = `${backup.id}/${ws.id}`;
                      const done = restored[key];
                      const pages = pageCountLabel(ws.pageCount);
                      const files = attachmentCountLabel(ws.attachments);
                      return (
                        <li key={ws.id} className="backup-workspace">
                          <span className="backup-workspace-copy">
                            <span className="backup-workspace-name">{ws.name}</span>
                            <span className="backup-workspace-meta">
                              {[pages, files, ws.exists ? "" : "deleted since"].filter(Boolean).join(" · ") || " "}
                            </span>
                          </span>
                          <button
                            type="button"
                            className="secondary-button"
                            title="Browse this backup's pages and bring back one page into the open workspace."
                            onClick={() => openBackupPages({ backupId: backup.id, workspaceId: ws.id, fromSettings: true })}
                          >
                            <FileSearch size={14} /> Pages
                          </button>
                          {done ? (
                            <button type="button" className="secondary-button" onClick={() => void openRestored(done)}>
                              <FolderOpen size={14} /> Open copy
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="secondary-button"
                              disabled={restoring !== null}
                              title="Adds this backup as a new workspace. Your current workspace is not changed."
                              onClick={() => void restore(backup, ws.id)}
                            >
                              {restoring === key ? <LoaderCircle size={14} className="spin" /> : <ArchiveRestore size={14} />}
                              {restoring === key ? "Restoring…" : "Restore a copy"}
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
