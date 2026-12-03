package store

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func writeAsset(t *testing.T, path, body string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
}

// A backup must keep its attachments even after the workspace it came from is
// deleted forever; that is the whole point of having a backup.
func TestBackupKeepsAttachmentsAfterWorkspaceIsGone(t *testing.T) {
	st, info := openTestStore(t)
	st.waitStartupBackup()
	other, err := st.CreateWorkspace("Photos")
	if err != nil {
		t.Fatal(err)
	}
	writeAsset(t, filepath.Join(info.AssetsDir(other.ID), "2026", "11", "a1-cat.png"), "cat")

	backup, err := st.BackupNow()
	if err != nil {
		t.Fatal(err)
	}
	var got *BackupWorkspace
	for i := range backup.Workspaces {
		if backup.Workspaces[i].ID == other.ID {
			got = &backup.Workspaces[i]
		}
	}
	if got == nil || got.Attachments != 1 {
		t.Fatalf("backup should report one attachment for %s: %+v", other.ID, backup.Workspaces)
	}

	// Added after the backup: must not appear in the restored copy.
	writeAsset(t, filepath.Join(info.AssetsDir(other.ID), "2026", "11", "b2-later.png"), "later")

	deleted, err := st.DeleteWorkspace(other.ID)
	if err != nil {
		t.Fatal(err)
	}
	if err := st.PurgeDeletedWorkspace(deleted.ID); err != nil {
		t.Fatal(err)
	}

	restored, err := st.RestoreWorkspaceBackup(backup.ID, other.ID)
	if err != nil {
		t.Fatalf("restore: %v", err)
	}
	body, err := os.ReadFile(filepath.Join(info.AssetsDir(restored.ID), "2026", "11", "a1-cat.png"))
	if err != nil || string(body) != "cat" {
		t.Fatalf("attachment missing after the original was purged: %q %v", body, err)
	}
	if _, err := os.Stat(filepath.Join(info.AssetsDir(restored.ID), "2026", "11", "b2-later.png")); !os.IsNotExist(err) {
		t.Fatalf("a file added after the backup should not be restored, stat err=%v", err)
	}

	// Pruning the backup must not touch the restored copy's files (hard links).
	if err := os.RemoveAll(filepath.Join(info.BackupsDir, backup.ID)); err != nil {
		t.Fatal(err)
	}
	if body, err := os.ReadFile(filepath.Join(info.AssetsDir(restored.ID), "2026", "11", "a1-cat.png")); err != nil || string(body) != "cat" {
		t.Fatalf("restored attachment should survive the backup being pruned: %q %v", body, err)
	}
}

// Backups written before attachments were kept still restore, borrowing the
// files from the live workspace as before.
func TestOldBackupWithoutAttachmentsFillsFromLiveWorkspace(t *testing.T) {
	st, info := openTestStore(t)
	st.waitStartupBackup()
	writeAsset(t, filepath.Join(info.AssetsDir("ws_default"), "2026", "10", "old.png"), "old")
	backup, err := st.BackupNow()
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(info.BackupsDir, backup.ID)
	if err := os.RemoveAll(filepath.Join(dir, "assets")); err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(filepath.Join(dir, "manifest.json"))
	if err != nil {
		t.Fatal(err)
	}
	var m map[string]any
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatal(err)
	}
	delete(m, "attachments")
	raw, _ = json.Marshal(m)
	if err := os.WriteFile(filepath.Join(dir, "manifest.json"), raw, 0o644); err != nil {
		t.Fatal(err)
	}

	list, err := st.ListBackups()
	if err != nil {
		t.Fatal(err)
	}
	for _, b := range list {
		if b.ID == backup.ID && b.Workspaces[0].Attachments != -1 {
			t.Fatalf("old backup should report unknown attachments, got %d", b.Workspaces[0].Attachments)
		}
	}
	restored, err := st.RestoreWorkspaceBackup(backup.ID, "ws_default")
	if err != nil {
		t.Fatal(err)
	}
	if body, err := os.ReadFile(filepath.Join(info.AssetsDir(restored.ID), "2026", "10", "old.png")); err != nil || string(body) != "old" {
		t.Fatalf("attachment should come from the live workspace: %q %v", body, err)
	}
}

func TestSnapshotAssetsBudgetAndCancel(t *testing.T) {
	src := t.TempDir()
	writeAsset(t, filepath.Join(src, "2026", "11", "x.png"), "12345")

	budget := int64(1 << 20)
	got, err := snapshotAssets(context.Background(), src, filepath.Join(t.TempDir(), "a"), &budget)
	if err != nil || got.Files != 1 || got.Bytes != 5 || !got.Complete {
		t.Fatalf("unexpected snapshot: %+v %v", got, err)
	}

	missing, err := snapshotAssets(context.Background(), filepath.Join(src, "nope"), filepath.Join(t.TempDir(), "b"), &budget)
	if err != nil || missing.Files != 0 || !missing.Complete {
		t.Fatalf("a workspace without attachments is a complete, empty snapshot: %+v %v", missing, err)
	}

	// Without hard links files are copied until the budget runs out.
	linkFile = func(string, string) error { return os.ErrPermission }
	t.Cleanup(func() { linkFile = os.Link })
	writeAsset(t, filepath.Join(src, "2026", "11", "y.png"), "1234567890")
	small := int64(8)
	dst := filepath.Join(t.TempDir(), "d")
	got, err = snapshotAssets(context.Background(), src, dst, &small)
	if err != nil || got.Files != 1 || got.Bytes != 5 || got.Complete || small != 3 {
		t.Fatalf("budget should copy x.png only: %+v %v budget=%d", got, err, small)
	}
	if body, _ := os.ReadFile(filepath.Join(dst, "2026", "11", "x.png")); string(body) != "12345" {
		t.Fatalf("copied file wrong: %q", body)
	}

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if got, err := snapshotAssets(ctx, src, filepath.Join(t.TempDir(), "c"), &budget); err == nil || got.Complete {
		t.Fatalf("a cancelled snapshot must report an error and be incomplete: %+v %v", got, err)
	}
}
