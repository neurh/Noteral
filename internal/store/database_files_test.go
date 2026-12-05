package store

import (
	"strings"
	"testing"
	"time"
)

func TestDBFileValues(t *testing.T) {
	got := dbFileValues([]any{
		map[string]any{"url": "/__assets/ws/assets/2026/12/0123456789abcdef-photo.png", "name": "Holiday.png", "size": 12.0},
		"/__assets/ws/assets/2026/12/fedcba9876543210-My%20Report.pdf",
		map[string]any{"name": "no url"},
	})
	if len(got) != 2 {
		t.Fatalf("got %d files, want 2: %+v", len(got), got)
	}
	if got[0].Name != "Holiday.png" {
		t.Fatalf("name = %q", got[0].Name)
	}
	if got[1].Name != "My Report.pdf" {
		t.Fatalf("fallback name = %q, want the file name without its stored key", got[1].Name)
	}
	if dbFileValues(nil) != nil {
		t.Fatal("nil value should have no files")
	}
}

func TestFileValuesInExports(t *testing.T) {
	p := dbProperty{ID: "f", Name: "Files", Type: "files"}
	v := []any{
		map[string]any{"url": "/__assets/ws/assets/2026/12/0123456789abcdef-a.pdf", "name": "a.pdf"},
		map[string]any{"url": "/__assets/ws/assets/2026/12/fedcba9876543210-b.png", "name": "b.png"},
	}
	if got := formatDBValue(p, v, PageMeta{}, nil); got != "a.pdf, b.png" {
		t.Fatalf("table value = %q", got)
	}
	yaml, ok := frontMatterValue(p, v, func(ref string) string {
		if strings.Contains(ref, "a.pdf") {
			return "attachments/a.pdf"
		}
		return ""
	})
	if !ok || !strings.Contains(yaml, "attachments/a.pdf") || !strings.Contains(yaml, "b.png") {
		t.Fatalf("front matter = %q, %v", yaml, ok)
	}
	if _, ok := frontMatterValue(p, []any{}, nil); ok {
		t.Fatal("an empty list should be left out of front matter")
	}
}

// Files uploaded into an Images or Files property live only in the row's
// values; they must never be offered as unused attachments.
func TestUnusedAssetsKeepsFilesInDatabaseValues(t *testing.T) {
	st, _ := openTestStore(t)
	st.waitStartupBackup()
	old := 48 * time.Hour
	inValues := writeStoredAsset(t, st, "ws_default", "a1a1a1a1a1a1a1a1", "photo.png", old)
	unused := writeStoredAsset(t, st, "ws_default", "b2b2b2b2b2b2b2b2", "loose.pdf", old)

	row, err := st.CreatePage("ws_default", "")
	if err != nil {
		t.Fatal(err)
	}
	data := `{"values":{"p_img":[{"url":"/__assets/ws_default/` + inValues + `","name":"photo.png","size":11}]}}`
	if _, err := st.SetPageData("ws_default", row.ID, data); err != nil {
		t.Fatal(err)
	}
	got := unusedPaths(t, st)
	if got[inValues] {
		t.Fatalf("%s is in a row's values but was listed as unused", inValues)
	}
	if !got[unused] {
		t.Fatalf("unused = %v, want %s", got, unused)
	}
}
