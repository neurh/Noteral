package store

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestOpenWritesDailyBackupAndCloseWaitsForIt(t *testing.T) {
	st, info := openTestStore(t)
	// Close must not return while the startup backup is still writing.
	if err := st.Close(); err != nil {
		t.Fatalf("close: %v", err)
	}
	entries, err := os.ReadDir(info.BackupsDir)
	if err != nil {
		t.Fatalf("read backups dir: %v", err)
	}
	for _, e := range entries {
		if len(e.Name()) > 8 && e.Name()[:8] == ".backup-" {
			t.Fatalf("temp backup directory left behind after Close: %s", e.Name())
		}
	}
}

func TestBackupIfNeededWritesSnapshotOncePerDay(t *testing.T) {
	st, info := openTestStore(t)
	st.waitStartupBackup()
	day := time.Now().Format("2006-01-02")
	final := filepath.Join(info.BackupsDir, day)
	// The startup goroutine may have been the one to write it; either way it
	// must exist with the app and default workspace databases and a manifest.
	st.BackupIfNeeded()
	for _, rel := range []string{"noteral.db", "manifest.json", filepath.Join("workspaces", "ws_default.db")} {
		if _, err := os.Stat(filepath.Join(final, rel)); err != nil {
			t.Fatalf("backup is missing %s: %v", rel, err)
		}
	}
	stamp, err := os.Stat(filepath.Join(final, "noteral.db"))
	if err != nil {
		t.Fatal(err)
	}
	st.BackupIfNeeded()
	again, err := os.Stat(filepath.Join(final, "noteral.db"))
	if err != nil {
		t.Fatal(err)
	}
	if !again.ModTime().Equal(stamp.ModTime()) {
		t.Fatalf("second backup on the same day rewrote the snapshot")
	}
}

func TestBackupRemovesStaleTempsAndPrunesOldDays(t *testing.T) {
	st, info := openTestStore(t)
	st.waitStartupBackup()

	stale := filepath.Join(info.BackupsDir, ".backup-111")
	fresh := filepath.Join(info.BackupsDir, ".backup-222")
	notADay := filepath.Join(info.BackupsDir, "keep-me-ok")
	for _, dir := range []string{stale, fresh, notADay} {
		if err := os.MkdirAll(filepath.Join(dir, "workspaces"), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	old := time.Now().Add(-2 * staleBackupAge)
	if err := os.Chtimes(stale, old, old); err != nil {
		t.Fatal(err)
	}
	for i := 1; i <= 9; i++ {
		day := time.Date(2020, 1, i, 0, 0, 0, 0, time.UTC).Format("2006-01-02")
		if err := os.MkdirAll(filepath.Join(info.BackupsDir, day), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	// Force a fresh run today so pruning happens.
	if err := os.RemoveAll(filepath.Join(info.BackupsDir, time.Now().Format("2006-01-02"))); err != nil {
		t.Fatal(err)
	}
	st.BackupIfNeeded()

	if _, err := os.Stat(stale); !os.IsNotExist(err) {
		t.Fatalf("stale temp backup should be removed, stat err = %v", err)
	}
	if _, err := os.Stat(fresh); err != nil {
		t.Fatalf("recent temp backup (maybe another process) must be kept: %v", err)
	}
	if _, err := os.Stat(notADay); err != nil {
		t.Fatalf("non-date directory must not be pruned: %v", err)
	}
	entries, err := os.ReadDir(info.BackupsDir)
	if err != nil {
		t.Fatal(err)
	}
	var days []string
	for _, e := range entries {
		if _, err := time.Parse("2006-01-02", e.Name()); err == nil {
			days = append(days, e.Name())
		}
	}
	if len(days) != keepBackups {
		t.Fatalf("kept %d daily backups, want %d: %v", len(days), keepBackups, days)
	}
	if days[len(days)-1] != time.Now().Format("2006-01-02") {
		t.Fatalf("today's backup should be kept, got %v", days)
	}
}

func TestBackupAfterCloseIsCancelled(t *testing.T) {
	st, info := openTestStore(t)
	if err := st.Close(); err != nil {
		t.Fatal(err)
	}
	_ = os.RemoveAll(info.BackupsDir)
	st.BackupIfNeeded() // must not panic or leave a temp directory
	if _, err := os.Stat(info.BackupsDir); !os.IsNotExist(err) {
		t.Fatalf("closed store touched the backups directory: %v", err)
	}
}

func TestDailyBackupKeepsRunningWhileOpen(t *testing.T) {
	previous := backupCheckInterval
	backupCheckInterval = 20 * time.Millisecond
	t.Cleanup(func() { backupCheckInterval = previous })

	st, info := openTestStore(t)
	st.waitStartupBackup()
	day := filepath.Join(info.BackupsDir, time.Now().Format("2006-01-02"))
	if _, err := os.Stat(filepath.Join(day, "noteral.db")); err != nil {
		t.Fatalf("startup backup missing: %v", err)
	}
	if err := os.RemoveAll(day); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(5 * time.Second)
	for {
		if _, err := os.Stat(filepath.Join(day, "noteral.db")); err == nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the running store did not write a new daily backup")
		}
		time.Sleep(10 * time.Millisecond)
	}

	start := time.Now()
	if err := st.Close(); err != nil {
		t.Fatal(err)
	}
	if took := time.Since(start); took > 2*time.Second {
		t.Fatalf("Close took %v while the backup loop was running", took)
	}
}
