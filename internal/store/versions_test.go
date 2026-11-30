package store

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func paraDoc(texts ...string) string {
	blocks := make([]map[string]any, 0, len(texts))
	for i, text := range texts {
		blocks = append(blocks, map[string]any{
			"id":       "b" + string(rune('a'+i)),
			"type":     "paragraph",
			"props":    map[string]any{},
			"content":  []any{map[string]any{"type": "text", "text": text, "styles": map[string]any{}}},
			"children": []any{},
		})
	}
	raw, _ := json.Marshal(blocks)
	return string(raw)
}

func countVersions(t *testing.T, st *Store, pageID string) []PageVersion {
	t.Helper()
	versions, err := st.ListPageVersions("ws_default", pageID)
	if err != nil {
		t.Fatalf("list versions: %v", err)
	}
	return versions
}

// ageVersions pushes every snapshot of a page back past the interval.
func ageVersions(t *testing.T, st *Store, pageID string) {
	t.Helper()
	ws, err := st.workspace("ws_default")
	if err != nil {
		t.Fatal(err)
	}
	old := time.Now().UTC().Add(-versionInterval - time.Minute).Format(time.RFC3339Nano)
	if _, err := ws.DB.Exec(`UPDATE page_versions SET created_at=? WHERE page_id=?`, old, pageID); err != nil {
		t.Fatal(err)
	}
}

func save(t *testing.T, st *Store, pageID, doc string) SaveResult {
	t.Helper()
	res, err := st.SavePage("ws_default", pageID, doc, 0)
	if err != nil {
		t.Fatalf("save: %v", err)
	}
	return res
}

func TestSaveSnapshotsPreviousBodyAfterPause(t *testing.T) {
	st, _ := openTestStore(t)
	page, err := st.CreatePage("ws_default", "")
	if err != nil {
		t.Fatal(err)
	}
	// A brand-new empty page has nothing worth keeping.
	save(t, st, page.ID, paraDoc("first draft of the note"))
	if got := countVersions(t, st, page.ID); len(got) != 0 {
		t.Fatalf("blank body should not be snapshotted, got %d", len(got))
	}
	// The next save keeps the first draft.
	save(t, st, page.ID, paraDoc("second draft of the note"))
	versions := countVersions(t, st, page.ID)
	if len(versions) != 1 || versions[0].Reason != VersionReasonAuto || versions[0].WordCount != 5 {
		t.Fatalf("expected one auto snapshot of the first draft, got %+v", versions)
	}
	// Saves inside the interval do not add more.
	save(t, st, page.ID, paraDoc("third draft of the note"))
	save(t, st, page.ID, paraDoc("fourth draft of the note"))
	if got := countVersions(t, st, page.ID); len(got) != 1 {
		t.Fatalf("saves inside the interval should not snapshot, got %d", len(got))
	}
	// Once the interval passes, the next save snapshots the body it replaces.
	ageVersions(t, st, page.ID)
	save(t, st, page.ID, paraDoc("fifth draft of the note"))
	versions = countVersions(t, st, page.ID)
	if len(versions) != 2 {
		t.Fatalf("expected a second snapshot after the interval, got %d", len(versions))
	}
	got, err := st.GetPageVersion("ws_default", page.ID, versions[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(got.Markdown, "fourth draft") || !strings.Contains(got.DocJSON, "fourth draft") {
		t.Fatalf("newest snapshot should hold the fourth draft, got %q", got.Markdown)
	}
	// The current body comes along, rendered the same way, for the changes view.
	if !strings.Contains(got.CurrentMarkdown, "fifth draft") || strings.Contains(got.CurrentMarkdown, "fourth draft") {
		t.Fatalf("current markdown should be the fifth draft, got %q", got.CurrentMarkdown)
	}
}

func TestBigDeletionIsSnapshottedInsideInterval(t *testing.T) {
	st, _ := openTestStore(t)
	page, err := st.CreatePage("ws_default", "")
	if err != nil {
		t.Fatal(err)
	}
	long := strings.Repeat("important research notes ", 20)
	save(t, st, page.ID, paraDoc("seed"))
	save(t, st, page.ID, paraDoc(long))
	before := len(countVersions(t, st, page.ID))
	save(t, st, page.ID, paraDoc("oops"))
	versions := countVersions(t, st, page.ID)
	if len(versions) != before+1 || versions[0].Reason != VersionReasonDeletion {
		t.Fatalf("expected a deletion snapshot, got %+v", versions)
	}
	got, err := st.GetPageVersion("ws_default", page.ID, versions[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(got.DocJSON, "important research notes") {
		t.Fatal("deletion snapshot should hold the long body")
	}
}

func TestRestorePageVersion(t *testing.T) {
	st, _ := openTestStore(t)
	target, err := st.CreatePage("ws_default", "")
	if err != nil {
		t.Fatal(err)
	}
	page, err := st.CreatePage("ws_default", "")
	if err != nil {
		t.Fatal(err)
	}
	linked := `[{"id":"l1","type":"paragraph","props":{},"content":[{"type":"text","text":"see ","styles":{}},{"type":"pageLink","props":{"pageId":"` + target.ID + `"}}],"children":[]}]`
	save(t, st, page.ID, linked)
	res := save(t, st, page.ID, paraDoc("rewritten without the link"))
	versions := countVersions(t, st, page.ID)
	if len(versions) != 1 {
		t.Fatalf("expected one snapshot, got %d", len(versions))
	}
	if links, _ := st.GetBacklinks("ws_default", target.ID); len(links) != 0 {
		t.Fatalf("link should be gone before restore, got %+v", links)
	}

	doc, err := st.RestorePageVersion("ws_default", page.ID, versions[0].ID)
	if err != nil {
		t.Fatalf("restore: %v", err)
	}
	if doc.Revision != res.Revision+1 || !strings.Contains(doc.DocJSON, target.ID) {
		t.Fatalf("restore did not write the snapshot: rev=%d doc=%s", doc.Revision, doc.DocJSON)
	}
	if links, _ := st.GetBacklinks("ws_default", target.ID); len(links) != 1 {
		t.Fatalf("restore should re-index links, got %+v", links)
	}
	versions = countVersions(t, st, page.ID)
	if len(versions) != 2 || versions[0].Reason != VersionReasonRestore {
		t.Fatalf("restore should snapshot the replaced body, got %+v", versions)
	}
	undo, err := st.GetPageVersion("ws_default", page.ID, versions[0].ID)
	if err != nil || !strings.Contains(undo.DocJSON, "rewritten without the link") {
		t.Fatalf("pre-restore snapshot missing: %v", err)
	}
	// An editor still holding the old revision must get a conflict, not overwrite the restore.
	if _, err := st.SavePage("ws_default", page.ID, paraDoc("stale editor"), res.Revision); err == nil {
		t.Fatal("expected a conflict for a stale editor after restore")
	}
	// Versions belong to their page.
	if _, err := st.GetPageVersion("ws_default", target.ID, versions[0].ID); err == nil {
		t.Fatal("expected version lookup through another page to fail")
	}
	if _, err := st.RestorePageVersion("ws_default", target.ID, versions[0].ID); err == nil {
		t.Fatal("expected restore through another page to fail")
	}
}

func TestVersionsAreCappedAndDeletedWithPage(t *testing.T) {
	st, _ := openTestStore(t)
	page, err := st.CreatePage("ws_default", "")
	if err != nil {
		t.Fatal(err)
	}
	save(t, st, page.ID, paraDoc("draft 0"))
	for i := 1; i <= maxVersionsPerPage+5; i++ {
		ageVersions(t, st, page.ID)
		save(t, st, page.ID, paraDoc("draft "+strings.Repeat("x", i)))
	}
	versions := countVersions(t, st, page.ID)
	if len(versions) != maxVersionsPerPage {
		t.Fatalf("expected %d versions, got %d", maxVersionsPerPage, len(versions))
	}
	if err := st.TrashPage("ws_default", page.ID); err != nil {
		t.Fatal(err)
	}
	if got := countVersions(t, st, page.ID); len(got) != maxVersionsPerPage {
		t.Fatal("trashing must keep history so a restored page keeps it")
	}
	if err := st.DeletePagePermanently("ws_default", page.ID); err != nil {
		t.Fatal(err)
	}
	if got := countVersions(t, st, page.ID); len(got) != 0 {
		t.Fatalf("permanent delete should drop history, got %d", len(got))
	}
}

func TestSnapshotReason(t *testing.T) {
	now := time.Now().UTC()
	recent := now.Add(-time.Minute).Format(time.RFC3339Nano)
	stale := now.Add(-versionInterval - time.Second).Format(time.RFC3339Nano)
	long := strings.Repeat("a", bigDeletionMinChars)
	body := func(text string) pageBody { return pageBody{DocJSON: paraDoc(text), Text: text} }
	cases := []struct {
		name    string
		old     pageBody
		newText string
		lastAt  string
		want    string
	}{
		{"first edit", body("hello"), "hello world", "", VersionReasonAuto},
		{"inside interval", body("hello"), "hello world", recent, ""},
		{"after interval", body("hello"), "hello world", stale, VersionReasonAuto},
		{"blank old body", pageBody{DocJSON: "[]"}, "hello", "", ""},
		{"image only body", pageBody{DocJSON: `[{"type":"image","props":{"url":"a.png"}}]`}, "", "", VersionReasonAuto},
		{"big deletion", body(long), "a", recent, VersionReasonDeletion},
		{"small page shrinks", body("short text"), "s", recent, ""},
	}
	for _, c := range cases {
		newDoc := paraDoc(c.newText)
		if got := snapshotReason(c.old, newDoc, c.newText, c.lastAt, now); got != c.want {
			t.Errorf("%s: got %q want %q", c.name, got, c.want)
		}
	}
	same := body("same")
	if got := snapshotReason(same, same.DocJSON, "same", "", now); got != "" {
		t.Errorf("unchanged body: got %q", got)
	}
}
