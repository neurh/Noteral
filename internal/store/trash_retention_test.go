package store

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func backdateTrash(t *testing.T, st *Store, pageID string, age time.Duration) {
	t.Helper()
	ws, err := st.workspace("ws_default")
	if err != nil {
		t.Fatal(err)
	}
	at := time.Now().Add(-age).UTC().Format(time.RFC3339Nano)
	if _, err := ws.DB.Exec(`UPDATE pages SET deleted_at=? WHERE id=? AND deleted_at IS NOT NULL`, at, pageID); err != nil {
		t.Fatal(err)
	}
}

func pageExists(t *testing.T, st *Store, pageID string) bool {
	t.Helper()
	ws, err := st.workspace("ws_default")
	if err != nil {
		t.Fatal(err)
	}
	var n int
	if err := ws.DB.QueryRow(`SELECT COUNT(*) FROM pages WHERE id=?`, pageID).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n == 1
}

func TestTrashRetentionDefaultsToNever(t *testing.T) {
	st, _ := openTestStore(t)
	st.waitStartupBackup()
	if got := st.TrashRetentionDays(); got != 0 {
		t.Fatalf("default retention = %d, want 0", got)
	}
	if err := st.SetTrashRetentionDays(7); err == nil {
		t.Fatal("expected an unsupported retention to be refused")
	}
	if err := st.SetTrashRetentionDays(30); err != nil {
		t.Fatal(err)
	}
	if got := st.TrashRetentionDays(); got != 30 {
		t.Fatalf("retention = %d, want 30", got)
	}
	if err := st.SetTrashRetentionDays(0); err != nil {
		t.Fatal(err)
	}

	page, err := st.CreatePage("ws_default", "")
	if err != nil {
		t.Fatal(err)
	}
	if err := st.TrashPage("ws_default", page.ID); err != nil {
		t.Fatal(err)
	}
	backdateTrash(t, st, page.ID, 400*24*time.Hour)
	// The policy is off, so the maintenance pass leaves even very old trash.
	st.purgeExpiredTrash()
	if !pageExists(t, st, page.ID) {
		t.Fatal("trash was emptied although automatic emptying is off")
	}
}

func TestPurgeTrashOlderThan(t *testing.T) {
	st, _ := openTestStore(t)
	st.waitStartupBackup()
	create := func(parent string) string {
		t.Helper()
		page, err := st.CreatePage("ws_default", parent)
		if err != nil {
			t.Fatal(err)
		}
		return page.ID
	}
	parent := create("")
	child := create(parent)
	recent := create("")
	keep := create("")
	live := create("")

	// The child goes to the trash on its own today; its parent follows and is
	// back-dated past the cutoff. Purging the parent must take the younger child.
	if err := st.TrashPage("ws_default", child); err != nil {
		t.Fatal(err)
	}
	if err := st.TrashPage("ws_default", parent); err != nil {
		t.Fatal(err)
	}
	backdateTrash(t, st, parent, 45*24*time.Hour)
	if err := st.TrashPage("ws_default", recent); err != nil {
		t.Fatal(err)
	}
	backdateTrash(t, st, recent, 10*24*time.Hour)

	// Leave a gap in the live siblings' positions so renumbering shows.
	ws, _ := st.workspace("ws_default")
	if _, err := ws.DB.Exec(`UPDATE pages SET position=position*3+7 WHERE parent_id='' AND deleted_at IS NULL`); err != nil {
		t.Fatal(err)
	}

	n, err := st.PurgeTrashOlderThan("ws_default", time.Now().AddDate(0, 0, -30))
	if err != nil {
		t.Fatal(err)
	}
	if n != 2 {
		t.Fatalf("purged %d pages, want 2", n)
	}
	if pageExists(t, st, parent) || pageExists(t, st, child) {
		t.Fatal("expired parent or its trashed child is still there")
	}
	for _, id := range []string{recent, keep, live, "pg_welcome"} {
		if !pageExists(t, st, id) {
			t.Fatalf("page %s was deleted but should be kept", id)
		}
	}
	rows, err := ws.DB.Query(`SELECT position FROM pages WHERE parent_id='' AND deleted_at IS NULL ORDER BY position`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	i := 0
	for rows.Next() {
		var pos float64
		if err := rows.Scan(&pos); err != nil {
			t.Fatal(err)
		}
		i++
		if pos != float64(i)*1024 {
			t.Fatalf("live sibling %d has position %v after purge, want %v", i, pos, float64(i)*1024)
		}
	}

	// Nothing else is old enough now.
	if n, err := st.PurgeTrashOlderThan("ws_default", time.Now().AddDate(0, 0, -30)); err != nil || n != 0 {
		t.Fatalf("second purge = %d, %v", n, err)
	}
}

func TestMaintenancePurgesTrashOnlyAfterTodaysBackup(t *testing.T) {
	st, info := openTestStore(t)
	st.waitStartupBackup()
	if err := st.SetTrashRetentionDays(30); err != nil {
		t.Fatal(err)
	}
	page, err := st.CreatePage("ws_default", "")
	if err != nil {
		t.Fatal(err)
	}
	if err := st.TrashPage("ws_default", page.ID); err != nil {
		t.Fatal(err)
	}
	backdateTrash(t, st, page.ID, 31*24*time.Hour)

	// With the backups folder unwritable, no backup means no purge.
	day := filepath.Join(info.BackupsDir, time.Now().Format(dailyBackupLayout))
	if err := os.RemoveAll(day); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(info.BackupsDir, 0o500); err != nil {
		t.Fatal(err)
	}
	st.dailyMaintenance()
	if err := os.Chmod(info.BackupsDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if os.Geteuid() != 0 && !pageExists(t, st, page.ID) {
		t.Fatal("trash was emptied without today's backup")
	}

	st.dailyMaintenance()
	if _, err := os.Stat(filepath.Join(day, "noteral.db")); err != nil {
		t.Fatalf("daily backup missing: %v", err)
	}
	if pageExists(t, st, page.ID) {
		t.Fatal("expired trash was kept after the backup was written")
	}
}

func TestPurgeExpiredTrashNotifies(t *testing.T) {
	st, _ := openTestStore(t)
	st.waitStartupBackup()
	if err := st.SetTrashRetentionDays(30); err != nil {
		t.Fatal(err)
	}
	old, err := st.CreatePage("ws_default", "")
	if err != nil {
		t.Fatal(err)
	}
	recent, err := st.CreatePage("ws_default", "")
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{old.ID, recent.ID} {
		if err := st.TrashPage("ws_default", id); err != nil {
			t.Fatal(err)
		}
	}
	backdateTrash(t, st, old.ID, 31*24*time.Hour)

	var got []string
	st.SetOnTrashPurged(func(workspaceID string) { got = append(got, workspaceID) })
	st.purgeExpiredTrash()
	if len(got) != 1 || got[0] != "ws_default" {
		t.Fatalf("notified %v, want [ws_default] once", got)
	}

	trash, err := st.ListTrash("ws_default")
	if err != nil {
		t.Fatal(err)
	}
	if len(trash) != 1 || trash[0].ID != recent.ID {
		t.Fatalf("trash after purge = %v, want only %s", trash, recent.ID)
	}

	// Nothing left to purge: no second notice.
	st.purgeExpiredTrash()
	if len(got) != 1 {
		t.Fatalf("notified again with nothing purged: %v", got)
	}

	st.SetOnTrashPurged(nil)
	backdateTrash(t, st, recent.ID, 31*24*time.Hour)
	st.purgeExpiredTrash()
	if trash, _ := st.ListTrash("ws_default"); len(trash) != 0 {
		t.Fatalf("trash = %v, want empty", trash)
	}
}

func TestListTrashContentsAndRestoreOne(t *testing.T) {
	st, _ := openTestStore(t)
	folder, err := st.CreateItem("ws_default", "", "folder", "Projects", "")
	if err != nil {
		t.Fatal(err)
	}
	a, err := st.CreateItem("ws_default", folder.ID, "page", "Alpha", "")
	if err != nil {
		t.Fatal(err)
	}
	b, err := st.CreateItem("ws_default", folder.ID, "page", "Beta", "")
	if err != nil {
		t.Fatal(err)
	}
	nested, err := st.CreateItem("ws_default", b.ID, "page", "Beta notes", "")
	if err != nil {
		t.Fatal(err)
	}
	if err := st.TrashPage("ws_default", folder.ID); err != nil {
		t.Fatal(err)
	}
	trash, err := st.ListTrash("ws_default")
	if err != nil {
		t.Fatal(err)
	}
	if len(trash) != 1 || trash[0].ID != folder.ID {
		t.Fatalf("trash roots = %v, want only the folder", trash)
	}
	contents, err := st.ListTrashContents("ws_default")
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]string{}
	for _, p := range contents {
		got[p.ID] = p.ParentID
		if p.DeletedAt == "" {
			t.Fatalf("%s has no deletedAt", p.ID)
		}
	}
	if len(got) != 3 || got[a.ID] != folder.ID || got[b.ID] != folder.ID || got[nested.ID] != b.ID {
		t.Fatalf("contents = %v", got)
	}

	// One page out of the trashed folder: it and its own pages come back at
	// the top level; the folder and the rest stay in the trash.
	if err := st.RestorePage("ws_default", b.ID); err != nil {
		t.Fatal(err)
	}
	contents, _ = st.ListTrashContents("ws_default")
	if len(contents) != 1 || contents[0].ID != a.ID {
		t.Fatalf("contents after restoring Beta = %v, want only Alpha", contents)
	}
	snap, err := st.Snapshot("ws_default")
	if err != nil {
		t.Fatal(err)
	}
	live := map[string]string{}
	for _, p := range snap.Pages {
		live[p.ID] = p.ParentID
	}
	if parent, ok := live[b.ID]; !ok || parent != "" {
		t.Fatalf("Beta restored under %q (present %v), want top level", parent, ok)
	}
	if parent, ok := live[nested.ID]; !ok || parent != b.ID {
		t.Fatalf("Beta notes restored under %q (present %v), want Beta", parent, ok)
	}
}
