package store

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestNewWorkspaceStartsWithWelcomeFolder(t *testing.T) {
	st, _ := openTestStore(t)
	w, err := st.CreateWorkspace("Side project")
	if err != nil {
		t.Fatal(err)
	}
	pages, err := st.ListPages(w.ID)
	if err != nil {
		t.Fatal(err)
	}
	var folder bool
	start := ""
	for _, p := range pages {
		folder = folder || (p.Kind == KindFolder && p.Title == "Welcome")
		if p.Title == "Welcome to Noteral" {
			start = p.ID
		}
	}
	if !folder || start == "" || w.PageCount != len(pages) {
		t.Fatalf("new workspace should hold the welcome library, got %d pages (count %d), folder=%v start=%q", len(pages), w.PageCount, folder, start)
	}
	// Its own ids: the app caches open pages by id, so a page id shared with
	// another workspace would show (and could save) the other workspace's text.
	if start == welcomePageID {
		t.Fatalf("new workspace reused the default workspace's start page id %q", start)
	}
	snap, err := st.Snapshot(w.ID)
	if err != nil {
		t.Fatal(err)
	}
	if snap.ActivePageID != start {
		t.Fatalf("new workspace should open the welcome page %q, got %q", start, snap.ActivePageID)
	}
	doc, err := st.OpenPage(w.ID, start)
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range pages {
		if p.Title == "Writing basics" && !strings.Contains(doc.DocJSON, p.ID) {
			t.Fatalf("welcome page should link to this workspace's %q (%s)", p.Title, p.ID)
		}
	}
}

func TestCreateWorkspaceInChosenFolder(t *testing.T) {
	st, info := openTestStore(t)
	st.waitStartupBackup()
	parent := t.TempDir()
	if err := os.Mkdir(filepath.Join(parent, "Research"), 0o755); err != nil {
		t.Fatal(err)
	}

	preview, err := st.WorkspaceFolder(parent, "Research")
	if err != nil {
		t.Fatal(err)
	}
	if want := filepath.Join(parent, "Research (2)"); preview != want {
		t.Fatalf("taken folder name should get a suffix: got %q want %q", preview, want)
	}
	if dir, _ := st.WorkspaceFolder("", "Research"); dir != info.WorkspacesDir {
		t.Fatalf("default location preview = %q", dir)
	}
	if _, err := st.WorkspaceFolder(info.Root, "Research"); err == nil {
		t.Fatal("a folder inside the app data folder should be refused")
	}
	if _, err := st.WorkspaceFolder("relative/dir", "Research"); err == nil {
		t.Fatal("a relative folder should be refused")
	}

	w, err := st.CreateWorkspaceIn("Research", parent)
	if err != nil {
		t.Fatal(err)
	}
	if w.Path != preview {
		t.Fatalf("workspace path = %q, want %q", w.Path, preview)
	}
	if _, err := os.Stat(filepath.Join(preview, "workspace.db")); err != nil {
		t.Fatalf("database should live in the chosen folder: %v", err)
	}
	if _, err := os.Stat(info.DefaultWorkspaceRoot(w.ID)); err == nil {
		t.Fatal("nothing should be written to the default location")
	}
	if info.AssetsDir(w.ID) != filepath.Join(preview, "assets") {
		t.Fatalf("attachments go to %q", info.AssetsDir(w.ID))
	}
	if _, err := st.WorkspaceFolder(preview, "Nested"); err == nil || !strings.Contains(err.Error(), "Research") {
		t.Fatalf("a folder inside another workspace should be refused, got %v", err)
	}
	list, err := st.ListWorkspaces()
	if err != nil {
		t.Fatal(err)
	}
	var listed bool
	for _, item := range list {
		listed = listed || (item.ID == w.ID && item.Path == preview && item.PageCount > 1)
	}
	if !listed {
		t.Fatalf("workspace list should carry the chosen folder: %+v", list)
	}

	// The registry remembers the folder across restarts.
	if err := st.Close(); err != nil {
		t.Fatal(err)
	}
	info.SetWorkspaceRoot(w.ID, "")
	reopened, err := Open(info)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = reopened.Close() })
	reopened.waitStartupBackup()
	if got := info.WorkspaceRoot(w.ID); got != preview {
		t.Fatalf("after reopening, root = %q, want %q", got, preview)
	}
	if pages, err := reopened.ListPages(w.ID); err != nil || len(pages) < 2 {
		t.Fatalf("pages after reopening: %v %d", err, len(pages))
	}

	// Deleting moves the folder into Deleted workspaces; restoring puts it back.
	deleted, err := reopened.DeleteWorkspace(w.ID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(preview); !os.IsNotExist(err) {
		t.Fatalf("chosen folder should be moved aside, stat err = %v", err)
	}
	restored, err := reopened.RestoreDeletedWorkspace(deleted.ID)
	if err != nil {
		t.Fatal(err)
	}
	if restored.Path != preview {
		t.Fatalf("restored path = %q, want %q", restored.Path, preview)
	}
	if _, err := os.Stat(filepath.Join(preview, "workspace.db")); err != nil {
		t.Fatalf("restored database should be back in the chosen folder: %v", err)
	}
}

func TestMissingChosenFolderIsNotRecreatedEmpty(t *testing.T) {
	st, _ := openTestStore(t)
	st.waitStartupBackup()
	parent := t.TempDir()
	w, err := st.CreateWorkspaceIn("Travel", parent)
	if err != nil {
		t.Fatal(err)
	}
	st.mu.Lock()
	if ws, ok := st.workspaces[w.ID]; ok {
		_ = ws.DB.Close()
		delete(st.workspaces, w.ID)
	}
	st.mu.Unlock()
	if err := os.RemoveAll(w.Path); err != nil {
		t.Fatal(err)
	}
	if _, err := st.ListPages(w.ID); err == nil || !strings.Contains(err.Error(), "missing") {
		t.Fatalf("opening a workspace whose folder is gone should fail clearly, got %v", err)
	}
	if _, err := os.Stat(w.Path); !os.IsNotExist(err) {
		t.Fatal("the missing folder must not be recreated")
	}
}
