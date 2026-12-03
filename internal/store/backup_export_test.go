package store

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"noteral/internal/datadir"
)

func TestSaveBackupCopyIsAWorkingLibrary(t *testing.T) {
	st, info := openTestStore(t)
	st.waitStartupBackup()
	save(t, st, "pg_welcome", paraDoc("kept off this machine"))
	writeAsset(t, filepath.Join(info.AssetsDir("ws_default"), "2026", "11", "a1-cat.png"), "cat")
	other, err := st.CreateWorkspace("Side project")
	if err != nil {
		t.Fatal(err)
	}

	drive := t.TempDir()
	got, err := st.SaveBackupCopy(drive)
	if err != nil {
		t.Fatalf("save copy: %v", err)
	}
	if !strings.HasPrefix(filepath.Base(got.Path), ExternalBackupPrefix) || filepath.Dir(got.Path) != drive {
		t.Fatalf("unexpected path %q", got.Path)
	}
	if got.Workspaces != 2 || got.Attachments != 1 || got.Pages < 2 || got.SizeBytes == 0 {
		t.Fatalf("unexpected result %+v", got)
	}
	entries, _ := os.ReadDir(drive)
	if len(entries) != 1 {
		t.Fatalf("temp folder left behind: %v", entries)
	}
	if _, err := os.Stat(filepath.Join(got.Path, "README.txt")); err != nil {
		t.Fatal(err)
	}

	// A second copy in the same minute gets its own folder.
	again, err := st.SaveBackupCopy(drive)
	if err != nil || again.Path == got.Path {
		t.Fatalf("second copy should not overwrite the first: %q %v", again.Path, err)
	}

	// The copy must be a real library: open it like Noteral would with --data-dir.
	copyInfo, err := datadir.Resolve(got.Path)
	if err != nil {
		t.Fatal(err)
	}
	opened, err := Open(copyInfo)
	if err != nil {
		t.Fatalf("open copied library: %v", err)
	}
	defer opened.Close()
	doc, err := opened.OpenPage("ws_default", "pg_welcome")
	if err != nil || !strings.Contains(doc.DocJSON, "kept off this machine") {
		t.Fatalf("copied page missing: %v", err)
	}
	list, err := opened.ListWorkspaces()
	if err != nil || len(list) != 2 || list[1].ID != other.ID {
		t.Fatalf("copied workspaces wrong: %+v %v", list, err)
	}
	body, err := os.ReadFile(filepath.Join(copyInfo.AssetsDir("ws_default"), "2026", "11", "a1-cat.png"))
	if err != nil || string(body) != "cat" {
		t.Fatalf("attachment not copied: %q %v", body, err)
	}

	// Copies are independent files, not links back into the live library.
	src, _ := os.Stat(filepath.Join(info.AssetsDir("ws_default"), "2026", "11", "a1-cat.png"))
	dst, _ := os.Stat(filepath.Join(copyInfo.AssetsDir("ws_default"), "2026", "11", "a1-cat.png"))
	if os.SameFile(src, dst) {
		t.Fatal("external copy must not hard-link attachments")
	}
}

func TestSaveBackupCopyRejectsBadFolders(t *testing.T) {
	st, info := openTestStore(t)
	st.waitStartupBackup()
	for _, dir := range []string{"", "relative/path", filepath.Join(t.TempDir(), "missing"), info.Root, filepath.Join(info.Root, "workspaces")} {
		if _, err := st.SaveBackupCopy(dir); err == nil {
			t.Fatalf("expected %q to be refused", dir)
		}
	}
	file := filepath.Join(t.TempDir(), "file.txt")
	writeAsset(t, file, "x")
	if _, err := st.SaveBackupCopy(file); err == nil {
		t.Fatal("a file is not a folder")
	}
}

func TestWithin(t *testing.T) {
	root := filepath.Join("/", "a", "lib")
	for path, want := range map[string]bool{
		root:                             true,
		filepath.Join(root, "x"):         true,
		filepath.Join("/", "a"):          false,
		filepath.Join("/", "a", "lib2"):  false,
		filepath.Join("/", "a", "..lib"): false,
	} {
		if got := within(path, root); got != want {
			t.Errorf("within(%q) = %v, want %v", path, got, want)
		}
	}
}
