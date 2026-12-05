package store

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestDeleteWorkspaceMovesItAsideAndRestoresIt(t *testing.T) {
	st, info := openTestStore(t)
	st.waitStartupBackup()

	other, err := st.CreateWorkspace("Side project")
	if err != nil {
		t.Fatal(err)
	}
	save(t, st, "pg_welcome", paraDoc("default stays"))
	pages, err := st.ListPages(other.ID)
	if err != nil || len(pages) == 0 {
		t.Fatalf("list pages: %v %d", err, len(pages))
	}
	// A new workspace starts with the welcome library; write on its start page.
	pageID := ""
	for _, p := range pages {
		if p.Title == "Welcome to Noteral" {
			pageID = p.ID
		}
	}
	if _, err := st.SavePage(other.ID, pageID, paraDoc("side project words"), 0); err != nil {
		t.Fatal(err)
	}
	asset := filepath.Join(info.AssetsDir(other.ID), "pic.png")
	if err := os.WriteFile(asset, []byte("png"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, _, err := st.SwitchWorkspace(other.ID); err != nil {
		t.Fatal(err)
	}

	deleted, err := st.DeleteWorkspace(other.ID)
	if err != nil {
		t.Fatalf("delete: %v", err)
	}
	if deleted.Name != "Side project" || deleted.WorkspaceID != other.ID || deleted.PageCount != other.PageCount || deleted.Size == 0 {
		t.Fatalf("unexpected deleted entry: %+v", deleted)
	}
	if _, err := os.Stat(info.WorkspaceRoot(other.ID)); !os.IsNotExist(err) {
		t.Fatalf("workspace folder should have moved, stat err=%v", err)
	}
	list, _ := st.ListWorkspaces()
	if len(list) != 1 || list[0].ID != "ws_default" {
		t.Fatalf("deleted workspace still listed: %+v", list)
	}
	if got := st.LastWorkspaceID(); got != "ws_default" {
		t.Fatalf("last workspace should move off the deleted one, got %q", got)
	}
	// A late save for the deleted workspace must not recreate it.
	if _, err := st.OpenPage(other.ID, pageID); err == nil {
		t.Fatal("deleted workspace should not reopen")
	}
	if _, err := os.Stat(info.WorkspaceRoot(other.ID)); !os.IsNotExist(err) {
		t.Fatal("a late call recreated the deleted workspace folder")
	}

	trash, err := st.ListDeletedWorkspaces()
	if err != nil || len(trash) != 1 || trash[0].ID != deleted.ID || trash[0].Name != "Side project" {
		t.Fatalf("list deleted: %+v %v", trash, err)
	}

	restored, err := st.RestoreDeletedWorkspace(deleted.ID)
	if err != nil {
		t.Fatalf("restore: %v", err)
	}
	if restored.ID != other.ID || restored.Name != "Side project" || restored.PageCount != other.PageCount {
		t.Fatalf("unexpected restored workspace: %+v", restored)
	}
	doc, err := st.OpenPage(other.ID, pageID)
	if err != nil || !strings.Contains(doc.DocJSON, "side project words") {
		t.Fatalf("restored page lost its text: %v %s", err, doc.DocJSON)
	}
	if b, err := os.ReadFile(asset); err != nil || string(b) != "png" {
		t.Fatalf("attachment not restored: %v", err)
	}
	if _, err := os.Stat(filepath.Join(info.WorkspaceRoot(other.ID), deletedManifestName)); !os.IsNotExist(err) {
		t.Fatal("manifest should be removed after restore")
	}
	if trash, _ := st.ListDeletedWorkspaces(); len(trash) != 0 {
		t.Fatalf("restored workspace still in deleted list: %+v", trash)
	}
	if list, _ := st.ListWorkspaces(); len(list) != 2 {
		t.Fatalf("restored workspace missing from list: %+v", list)
	}
}

func TestDeleteWorkspaceRefusesLastAndUnknown(t *testing.T) {
	st, info := openTestStore(t)
	st.waitStartupBackup()
	if _, err := st.DeleteWorkspace("ws_default"); err == nil || !strings.Contains(err.Error(), "only workspace") {
		t.Fatalf("expected only-workspace refusal, got %v", err)
	}
	if _, err := os.Stat(info.WorkspaceDB("ws_default")); err != nil {
		t.Fatalf("default workspace must be untouched: %v", err)
	}
	if _, err := st.DeleteWorkspace("ws_missing"); err == nil {
		t.Fatal("unknown workspace should be refused")
	}
	if _, err := st.DeleteWorkspace("../etc"); err == nil {
		t.Fatal("invalid id should be refused")
	}
	for _, bad := range []string{"../ws_default", "123-../x", "ws_default", ""} {
		if _, err := st.RestoreDeletedWorkspace(bad); err == nil {
			t.Fatalf("restore %q should be refused", bad)
		}
		if err := st.PurgeDeletedWorkspace(bad); err == nil {
			t.Fatalf("purge %q should be refused", bad)
		}
	}
}

func TestPurgeDeletedWorkspaceAndRestoreUnderNewID(t *testing.T) {
	st, info := openTestStore(t)
	st.waitStartupBackup()

	a, _ := st.CreateWorkspace("Alpha")
	first, err := st.DeleteWorkspace(a.ID)
	if err != nil {
		t.Fatal(err)
	}
	// Restore once, delete again: two entries for the same workspace ID.
	if _, err := st.RestoreDeletedWorkspace(first.ID); err != nil {
		t.Fatal(err)
	}
	second, err := st.DeleteWorkspace(a.ID)
	if err != nil {
		t.Fatal(err)
	}
	if err := st.PurgeDeletedWorkspace(second.ID); err != nil {
		t.Fatalf("purge: %v", err)
	}
	if _, err := os.Stat(filepath.Join(st.DeletedWorkspacesDir(), second.ID)); !os.IsNotExist(err) {
		t.Fatal("purged entry still on disk")
	}

	// If the old ID is taken again, the restore gets a fresh one.
	b, _ := st.CreateWorkspace("Beta")
	third, err := st.DeleteWorkspace(b.ID)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(info.WorkspaceRoot(b.ID), 0o755); err != nil {
		t.Fatal(err)
	}
	restored, err := st.RestoreDeletedWorkspace(third.ID)
	if err != nil {
		t.Fatalf("restore under new id: %v", err)
	}
	if restored.ID == b.ID || restored.Name != "Beta" {
		t.Fatalf("expected a new id for Beta, got %+v", restored)
	}
}

func TestRestoreBackupOfDeletedWorkspaceKeepsAttachments(t *testing.T) {
	st, info := openTestStore(t)
	st.waitStartupBackup()
	w, _ := st.CreateWorkspace("Photos")
	if err := os.WriteFile(filepath.Join(info.AssetsDir(w.ID), "cat.png"), []byte("meow"), 0o644); err != nil {
		t.Fatal(err)
	}
	backup, err := st.BackupNow()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.DeleteWorkspace(w.ID); err != nil {
		t.Fatal(err)
	}
	restored, err := st.RestoreWorkspaceBackup(backup.ID, w.ID)
	if err != nil {
		t.Fatalf("restore backup: %v", err)
	}
	if b, err := os.ReadFile(filepath.Join(info.AssetsDir(restored.ID), "cat.png")); err != nil || string(b) != "meow" {
		t.Fatalf("attachment from deleted workspace not carried over: %v", err)
	}
}
