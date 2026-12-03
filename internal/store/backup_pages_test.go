package store

import (
	"database/sql"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func imageBlock(id, url string) map[string]any {
	return map[string]any{"id": id, "type": "image", "props": map[string]any{"url": url}, "children": []any{}}
}

func backupPage(t *testing.T, pages []BackupPage, id string) BackupPage {
	t.Helper()
	for _, p := range pages {
		if p.ID == id {
			return p
		}
	}
	t.Fatalf("page %s not in backup listing", id)
	return BackupPage{}
}

// A page deleted forever comes back from a backup under its own id, with its
// sub-pages and the attachments it shows, so links to it work again.
func TestRestoreBackupPageBringsBackDeletedPage(t *testing.T) {
	st, info := openTestStore(t)
	st.waitStartupBackup()
	parent := newTitledPage(t, st, "Recipes")
	save(t, st, parent, blocksDoc(t, para("r1", txt("Family recipes")), imageBlock("r2", "assets/2026/11/a1-pie.png")))
	child, err := st.CreatePage("ws_default", parent)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.RenamePage("ws_default", child.ID, "Apple pie"); err != nil {
		t.Fatal(err)
	}
	linker := newTitledPage(t, st, "Index")
	save(t, st, linker, blocksDoc(t, para("i1", pageRef(parent))))
	writeAsset(t, filepath.Join(info.AssetsDir("ws_default"), "2026", "11", "a1-pie.png"), "pie")

	backup, err := st.BackupNow()
	if err != nil {
		t.Fatal(err)
	}
	if err := st.TrashPage("ws_default", parent); err != nil {
		t.Fatal(err)
	}
	if err := st.EmptyTrash("ws_default"); err != nil {
		t.Fatal(err)
	}
	// Pretend the attachment is gone from the live folder too: the backup's copy must be used.
	if err := os.Remove(filepath.Join(info.AssetsDir("ws_default"), "2026", "11", "a1-pie.png")); err != nil {
		t.Fatal(err)
	}

	pages, err := st.ListBackupPages(backup.ID, "ws_default")
	if err != nil {
		t.Fatal(err)
	}
	got := backupPage(t, pages, parent)
	if got.Live != BackupPageMissing || got.Descendants != 1 {
		t.Fatalf("deleted page should be missing with 1 sub-page: %+v", got)
	}
	if c := backupPage(t, pages, child.ID); len(c.Path) != 1 || c.Path[0] != "Recipes" {
		t.Fatalf("child path = %v", c.Path)
	}
	if l := backupPage(t, pages, linker); l.Live != BackupPageSame {
		t.Fatalf("unchanged page should be same, got %s", l.Live)
	}

	doc, err := st.GetBackupPage(backup.ID, "ws_default", parent)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(doc.Markdown, "Family recipes") || doc.CurrentMarkdown != "" {
		t.Fatalf("preview: %+v", doc)
	}

	res, err := st.RestoreBackupPage(backup.ID, "ws_default", parent, "ws_default")
	if err != nil {
		t.Fatal(err)
	}
	if !res.KeptID || res.PageID != parent || res.Pages != 2 || res.Attachments != 1 || res.Title != "Recipes" {
		t.Fatalf("restore result: %+v", res)
	}
	if _, err := os.Stat(filepath.Join(info.AssetsDir("ws_default"), "2026", "11", "a1-pie.png")); err != nil {
		t.Fatalf("attachment not restored: %v", err)
	}
	kids, err := st.PageChildren("ws_default", parent)
	if err != nil || len(kids) != 1 || kids[0].Title != "Apple pie" {
		t.Fatalf("children: %+v %v", kids, err)
	}
	after, err := st.ListBackupPages(backup.ID, "ws_default")
	if err != nil {
		t.Fatal(err)
	}
	if p := backupPage(t, after, parent); p.Live != BackupPageSame {
		t.Fatalf("restored page should now match the backup, got %s", p.Live)
	}
}

// When the page still exists, a restore adds a copy next to it and leaves the live page alone.
func TestRestoreBackupPageKeepsLivePage(t *testing.T) {
	st, _ := openTestStore(t)
	st.waitStartupBackup()
	page := newTitledPage(t, st, "Plan")
	save(t, st, page, blocksDoc(t, para("p1", txt("first draft"))))
	backup, err := st.BackupNow()
	if err != nil {
		t.Fatal(err)
	}
	save(t, st, page, blocksDoc(t, para("p1", txt("second draft"))))

	pages, err := st.ListBackupPages(backup.ID, "ws_default")
	if err != nil {
		t.Fatal(err)
	}
	if p := backupPage(t, pages, page); p.Live != BackupPageChanged {
		t.Fatalf("edited page should be changed, got %s", p.Live)
	}
	doc, err := st.GetBackupPage(backup.ID, "ws_default", page)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(doc.Markdown, "first draft") || !strings.Contains(doc.CurrentMarkdown, "second draft") {
		t.Fatalf("preview should show both versions: %+v", doc)
	}

	res, err := st.RestoreBackupPage(backup.ID, "ws_default", page, "ws_default")
	if err != nil {
		t.Fatal(err)
	}
	if res.KeptID || res.PageID == page || !strings.HasPrefix(res.Title, "Plan (from ") || !strings.HasSuffix(res.Title, " backup)") {
		t.Fatalf("restore should make a separate copy: %+v", res)
	}
	if text := pageText(t, st, page); !strings.Contains(text, "second draft") {
		t.Fatalf("live page changed: %q", text)
	}
	if text := pageText(t, st, res.PageID); !strings.Contains(text, "first draft") {
		t.Fatalf("copy should hold the backup body: %q", text)
	}
}

// Restoring into another workspace gives fresh ids and copies the attachments over.
func TestRestoreBackupPageIntoOtherWorkspace(t *testing.T) {
	st, info := openTestStore(t)
	st.waitStartupBackup()
	page := newTitledPage(t, st, "Photos")
	save(t, st, page, blocksDoc(t, imageBlock("p1", "assets/2026/11/b2-cat.png")))
	writeAsset(t, filepath.Join(info.AssetsDir("ws_default"), "2026", "11", "b2-cat.png"), "cat")
	other, err := st.CreateWorkspace("Other")
	if err != nil {
		t.Fatal(err)
	}
	backup, err := st.BackupNow()
	if err != nil {
		t.Fatal(err)
	}
	res, err := st.RestoreBackupPage(backup.ID, "ws_default", page, other.ID)
	if err != nil {
		t.Fatal(err)
	}
	if res.KeptID || res.Title != "Photos" || res.Attachments != 1 {
		t.Fatalf("restore result: %+v", res)
	}
	if _, err := os.Stat(filepath.Join(info.AssetsDir(other.ID), "2026", "11", "b2-cat.png")); err != nil {
		t.Fatalf("attachment not copied: %v", err)
	}
	if _, err := st.RestoreBackupPage(backup.ID, "ws_default", "pg_nope", other.ID); err == nil {
		t.Fatal("unknown page should fail")
	}
	if _, err := st.ListBackupPages("../etc", "ws_default"); err == nil {
		t.Fatal("bad backup id should fail")
	}
}

// Backups written before pages had cover/kind/data columns still list.
func TestReadBackupPagesOldSchema(t *testing.T) {
	path := filepath.Join(t.TempDir(), "old.db")
	db, err := sql.Open("sqlite", "file:"+filepath.ToSlash(path))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	for _, q := range []string{
		`CREATE TABLE pages (seq INTEGER PRIMARY KEY, id TEXT, parent_id TEXT, title TEXT, icon TEXT, position REAL, doc_json TEXT, text_content TEXT, revision INTEGER, created_at TEXT, updated_at TEXT, deleted_at TEXT)`,
		`INSERT INTO pages(id,parent_id,title,icon,position,doc_json,text_content,revision,created_at,updated_at) VALUES('pg_old','','Old page','',1,'[]','',1,'2024-01-01','2024-01-01')`,
	} {
		if _, err := db.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	rows, err := readBackupPages(db)
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 1 || rows[0].kind != "page" || rows[0].cover != "" || rows[0].title != "Old page" {
		t.Fatalf("rows: %+v", rows)
	}
}
