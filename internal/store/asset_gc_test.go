package store

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

// writeStoredAsset puts a file into the workspace's attachments with the stored
// naming scheme and back-dates it by age.
func writeStoredAsset(t *testing.T, st *Store, workspaceID, key, name string, age time.Duration) string {
	t.Helper()
	rel := filepath.ToSlash(filepath.Join("2025", "03", key+"-"+name))
	abs := filepath.Join(st.info.AssetsDir(workspaceID), filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(abs), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(abs, []byte("image bytes"), 0o644); err != nil {
		t.Fatal(err)
	}
	when := time.Now().Add(-age)
	if err := os.Chtimes(abs, when, when); err != nil {
		t.Fatal(err)
	}
	return "assets/" + rel
}

func imageDoc(ref string) string {
	return `[{"id":"img1","type":"image","props":{"url":"` + ref + `","caption":""},"content":[],"children":[]}]`
}

func unusedPaths(t *testing.T, st *Store) map[string]bool {
	t.Helper()
	report, err := st.UnusedAssets("ws_default", UnusedAssetMinAge)
	if err != nil {
		t.Fatal(err)
	}
	out := map[string]bool{}
	var total int64
	for _, a := range report.Assets {
		out[a.Path] = true
		total += a.Size
	}
	if total != report.TotalSize {
		t.Fatalf("total size %d, sum of files %d", report.TotalSize, total)
	}
	return out
}

func TestUnusedAssetsKeepsEveryKindOfReference(t *testing.T) {
	st, _ := openTestStore(t)
	st.waitStartupBackup()
	old := 48 * time.Hour

	inPage := writeStoredAsset(t, st, "ws_default", "aaaaaaaaaaaaaaaa", "page.png", old)
	inVersion := writeStoredAsset(t, st, "ws_default", "bbbbbbbbbbbbbbbb", "version.png", old)
	asCover := writeStoredAsset(t, st, "ws_default", "cccccccccccccccc", "cover.jpg", old)
	inTrash := writeStoredAsset(t, st, "ws_default", "dddddddddddddddd", "trashed.png", old)
	asHome := writeStoredAsset(t, st, "ws_default", "eeeeeeeeeeeeeeee", "home.jpg", old)
	otherWorkspace := writeStoredAsset(t, st, "ws_default", "abababababababab", "linked.png", old)
	unused := writeStoredAsset(t, st, "ws_default", "0123456789abcdef", "unused.png", old)
	young := writeStoredAsset(t, st, "ws_default", "fedcba9876543210", "fresh.png", time.Hour)

	// Not in the stored naming scheme: never offered.
	stray := filepath.Join(st.info.AssetsDir("ws_default"), "notes.txt")
	if err := os.WriteFile(stray, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(stray, time.Now().Add(-old), time.Now().Add(-old)); err != nil {
		t.Fatal(err)
	}

	// A live page.
	save(t, st, "pg_welcome", imageDoc(inPage))
	// Only in an older version: the page now shows something else.
	versioned, err := st.CreatePage("ws_default", "")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.SavePage("ws_default", versioned.ID, imageDoc(inVersion), versioned.Revision); err != nil {
		t.Fatal(err)
	}
	ws, _ := st.workspace("ws_default")
	if _, err := ws.DB.Exec(`UPDATE pages SET doc_json='[]' WHERE id=?`, versioned.ID); err != nil {
		t.Fatal(err)
	}
	var versions int
	if err := ws.DB.QueryRow(`SELECT COUNT(*) FROM page_versions WHERE page_id=? AND doc_json LIKE '%bbbbbbbbbbbbbbbb%'`, versioned.ID).Scan(&versions); err != nil {
		t.Fatal(err)
	}
	if versions == 0 {
		// Make sure the case is really covered even if saving did not
		// snapshot a version yet.
		if _, err := ws.DB.Exec(`INSERT INTO page_versions(page_id,revision,title,doc_json,word_count,reason,saved_at,created_at) VALUES(?,1,'v',?,0,'manual',?,?)`, versioned.ID, imageDoc(inVersion), nowString(), nowString()); err != nil {
			t.Fatalf("insert version: %v", err)
		}
	}
	// A cover.
	if _, err := st.SetPageAppearance("ws_default", "pg_welcome", "", "/__assets/ws_default/"+asCover); err != nil {
		t.Fatal(err)
	}
	// A page in the trash.
	trashed, err := st.CreatePage("ws_default", "")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.SavePage("ws_default", trashed.ID, imageDoc(inTrash), trashed.Revision); err != nil {
		t.Fatal(err)
	}
	if err := st.TrashPage("ws_default", trashed.ID); err != nil {
		t.Fatal(err)
	}
	// The home page background, in workspace settings.
	if _, err := ws.DB.Exec(`INSERT INTO workspace_settings(key,value) VALUES('home_test',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, `{"background":"`+asHome+`"}`); err != nil {
		t.Fatal(err)
	}
	// A link from another workspace, with the full URL.
	other, err := st.CreateWorkspace("Other")
	if err != nil {
		t.Fatal(err)
	}
	pages, err := st.ListPages(other.ID)
	if err != nil || len(pages) == 0 {
		t.Fatalf("other pages: %v", err)
	}
	if _, err := st.SavePage(other.ID, pages[0].ID, imageDoc("/__assets/ws_default/"+otherWorkspace), 0); err != nil {
		t.Fatal(err)
	}

	got := unusedPaths(t, st)
	if len(got) != 1 || !got[unused] {
		t.Fatalf("unused = %v, want only %s", got, unused)
	}
	for _, kept := range []string{inPage, inVersion, asCover, inTrash, asHome, otherWorkspace, young} {
		if got[kept] {
			t.Fatalf("%s is referenced or new but was listed", kept)
		}
	}
}

func TestDeleteUnusedAssetsRechecksAndCleansFolders(t *testing.T) {
	st, _ := openTestStore(t)
	st.waitStartupBackup()
	old := 48 * time.Hour
	first := writeStoredAsset(t, st, "ws_default", "1111111111111111", "one.png", old)
	second := writeStoredAsset(t, st, "ws_default", "2222222222222222", "two.png", old)
	young := writeStoredAsset(t, st, "ws_default", "3333333333333333", "new.png", time.Minute)

	got := unusedPaths(t, st)
	if !got[first] || !got[second] || got[young] {
		t.Fatalf("unexpected scan: %v", got)
	}
	// The second file becomes referenced after the scan, before the delete.
	save(t, st, "pg_welcome", imageDoc(second))

	res, err := st.DeleteUnusedAssets("ws_default", []string{first, second, young, "assets/../noteral.db", "assets/2025/03/../../x"})
	if err != nil {
		t.Fatal(err)
	}
	if res.Deleted != 1 || res.Skipped != 4 || res.Freed != int64(len("image bytes")) {
		t.Fatalf("result = %+v", res)
	}
	root := st.info.AssetsDir("ws_default")
	if _, err := os.Stat(filepath.Join(root, "2025", "03", "1111111111111111-one.png")); !os.IsNotExist(err) {
		t.Fatalf("unused file still there: %v", err)
	}
	for _, kept := range []string{"2222222222222222-two.png", "3333333333333333-new.png"} {
		if _, err := os.Stat(filepath.Join(root, "2025", "03", kept)); err != nil {
			t.Fatalf("%s was removed: %v", kept, err)
		}
	}

	// Once the last files go, the empty month and year folders go too.
	save(t, st, "pg_welcome", "[]")
	ws, _ := st.workspace("ws_default")
	if _, err := ws.DB.Exec(`DELETE FROM page_versions`); err != nil {
		t.Fatal(err)
	}
	when := time.Now().Add(-old)
	if err := os.Chtimes(filepath.Join(root, "2025", "03", "3333333333333333-new.png"), when, when); err != nil {
		t.Fatal(err)
	}
	res, err = st.DeleteUnusedAssets("ws_default", []string{second, young})
	if err != nil {
		t.Fatal(err)
	}
	if res.Deleted != 2 {
		t.Fatalf("second delete = %+v", res)
	}
	if _, err := os.Stat(filepath.Join(root, "2025")); !os.IsNotExist(err) {
		t.Fatalf("empty year folder left behind: %v", err)
	}
	if _, err := os.Stat(root); err != nil {
		t.Fatalf("assets folder itself was removed: %v", err)
	}
}

func TestMarkHexKeys(t *testing.T) {
	keys := map[string]bool{"0123456789abcdef": false, "aaaaaaaaaaaaaaaa": false}
	found := map[string]bool{}
	markHexKeys(`x/0123456789ABCDEF-photo.png and aaaaaaaaaaaaaaaaaa`, keys, found)
	if !found["0123456789abcdef"] || !found["aaaaaaaaaaaaaaaa"] {
		t.Fatalf("found = %v", found)
	}
	found = map[string]bool{}
	markHexKeys(`0123456789abcde-`, keys, found)
	if len(found) != 0 {
		t.Fatalf("a 15-digit run matched: %v", found)
	}
}
