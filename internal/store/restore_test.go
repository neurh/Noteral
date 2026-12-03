package store

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestBackupNowAndRestoreAsNewWorkspace(t *testing.T) {
	st, info := openTestStore(t)
	st.waitStartupBackup()

	save(t, st, "pg_welcome", paraDoc("the words worth keeping"))
	asset := filepath.Join(info.AssetsDir("ws_default"), "2026", "11", "pic.png")
	if err := os.MkdirAll(filepath.Dir(asset), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(asset, []byte("png"), 0o644); err != nil {
		t.Fatal(err)
	}

	backup, err := st.BackupNow()
	if err != nil {
		t.Fatalf("backup now: %v", err)
	}
	if !backup.Manual || len(backup.Workspaces) != 1 || backup.Workspaces[0].ID != "ws_default" {
		t.Fatalf("unexpected backup info: %+v", backup)
	}
	if backup.Workspaces[0].Name != "Default Workspace" || backup.Workspaces[0].PageCount != len(welcomeLibrary()) || !backup.Workspaces[0].Exists {
		t.Fatalf("unexpected backup workspace: %+v", backup.Workspaces[0])
	}

	// The live page moves on after the backup.
	save(t, st, "pg_welcome", paraDoc("later edit"))

	list, err := st.ListBackups()
	if err != nil {
		t.Fatal(err)
	}
	if len(list) < 2 || list[0].ID != backup.ID {
		t.Fatalf("manual backup should be listed first, got %+v", list)
	}

	restored, err := st.RestoreWorkspaceBackup(backup.ID, "ws_default")
	if err != nil {
		t.Fatalf("restore: %v", err)
	}
	if restored.ID == "ws_default" || !strings.HasPrefix(restored.Name, "Default Workspace (restored ") || restored.PageCount != len(welcomeLibrary()) {
		t.Fatalf("unexpected restored workspace: %+v", restored)
	}
	doc, err := st.OpenPage(restored.ID, "pg_welcome")
	if err != nil {
		t.Fatalf("open restored page: %v", err)
	}
	if !strings.Contains(doc.DocJSON, "the words worth keeping") {
		t.Fatalf("restored page does not hold the backed-up text: %s", doc.DocJSON)
	}
	live, err := st.OpenPage("ws_default", "pg_welcome")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(live.DocJSON, "later edit") {
		t.Fatalf("restore must not touch the live workspace: %s", live.DocJSON)
	}
	copied, err := os.ReadFile(filepath.Join(info.AssetsDir(restored.ID), "2026", "11", "pic.png"))
	if err != nil || string(copied) != "png" {
		t.Fatalf("attachment not carried over: %q %v", copied, err)
	}
	all, err := st.ListWorkspaces()
	if err != nil || len(all) != 2 {
		t.Fatalf("restored workspace should be registered: %+v %v", all, err)
	}
}

func TestRestoreRejectsBadInputAndCleansUp(t *testing.T) {
	st, info := openTestStore(t)
	st.waitStartupBackup()
	backup, err := st.BackupNow()
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct{ backup, ws string }{
		{"../escape", "ws_default"},
		{backup.ID, "../ws_default"},
		{backup.ID, "ws_missing"},
		{"2001-01-01", "ws_default"},
	} {
		if _, err := st.RestoreWorkspaceBackup(tc.backup, tc.ws); err == nil {
			t.Fatalf("restore(%q, %q) should fail", tc.backup, tc.ws)
		}
	}

	// A damaged snapshot must be refused and leave no half-made workspace.
	dbPath := filepath.Join(info.BackupsDir, backup.ID, "workspaces", "ws_default.db")
	if err := os.WriteFile(dbPath, []byte("this is not a database"), 0o644); err != nil {
		t.Fatal(err)
	}
	before, _ := os.ReadDir(info.WorkspacesDir)
	if _, err := st.RestoreWorkspaceBackup(backup.ID, "ws_default"); err == nil {
		t.Fatal("restoring a damaged backup should fail")
	}
	after, _ := os.ReadDir(info.WorkspacesDir)
	if len(after) != len(before) {
		t.Fatalf("failed restore left a workspace directory behind: %d -> %d", len(before), len(after))
	}
	all, _ := st.ListWorkspaces()
	if len(all) != 1 {
		t.Fatalf("failed restore registered a workspace: %+v", all)
	}
}

func TestListBackupsSkipsIncompleteAndForeignDirs(t *testing.T) {
	st, info := openTestStore(t)
	st.waitStartupBackup()
	for _, dir := range []string{"2020-01-01", "notes", ".backup-123"} {
		if err := os.MkdirAll(filepath.Join(info.BackupsDir, dir), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	list, err := st.ListBackups()
	if err != nil {
		t.Fatal(err)
	}
	for _, b := range list {
		if b.ID != time.Now().Format(dailyBackupLayout) {
			t.Fatalf("only the complete daily backup should be listed, got %+v", list)
		}
	}
	if len(list) != 1 {
		t.Fatalf("want today's daily backup, got %+v", list)
	}
}

func TestManualBackupsArePrunedSeparately(t *testing.T) {
	st, info := openTestStore(t)
	st.waitStartupBackup()
	for i := 0; i < keepManualBackups+3; i++ {
		name := fmt.Sprintf("2020-01-01_%06d", i)
		if err := os.MkdirAll(filepath.Join(info.BackupsDir, name), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := st.BackupNow(); err != nil {
		t.Fatal(err)
	}
	entries, _ := os.ReadDir(info.BackupsDir)
	manual, daily := 0, 0
	for _, e := range entries {
		if _, isManual, ok := parseBackupName(e.Name()); ok {
			if isManual {
				manual++
			} else {
				daily++
			}
		}
	}
	if manual != keepManualBackups || daily != 1 {
		t.Fatalf("manual=%d daily=%d, want %d and 1", manual, daily, keepManualBackups)
	}
}

func TestParseBackupName(t *testing.T) {
	cases := map[string][2]bool{ // name -> {ok, manual}
		"2026-11-30":        {true, false},
		"2026-11-30_101500": {true, true},
		"2026-13-30":        {false, false},
		".backup-1":         {false, false},
		"../2026-11-30":     {false, false},
	}
	for name, want := range cases {
		_, manual, ok := parseBackupName(name)
		if ok != want[0] || (ok && manual != want[1]) {
			t.Fatalf("parseBackupName(%q) = manual %v ok %v, want %v", name, manual, ok, want)
		}
	}
}
