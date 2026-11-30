package store

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func readExport(t *testing.T, root, rel string) string {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(rel)))
	if err != nil {
		t.Fatalf("read %s: %v", rel, err)
	}
	return string(raw)
}

func linkDoc(t *testing.T, text, targetID, imageURL string) string {
	t.Helper()
	blocks := []map[string]any{
		{"id": "p1", "type": "paragraph", "props": map[string]any{}, "children": []any{}, "content": []any{
			map[string]any{"type": "text", "text": text + " ", "styles": map[string]any{}},
			map[string]any{"type": "pageLink", "props": map[string]any{"pageId": targetID}},
		}},
	}
	if imageURL != "" {
		blocks = append(blocks, map[string]any{"id": "i1", "type": "image", "props": map[string]any{"url": imageURL, "caption": ""}, "children": []any{}})
	}
	raw, _ := json.Marshal(blocks)
	return string(raw)
}

func TestExportWorkspaceMarkdownLayoutLinksAndAttachments(t *testing.T) {
	st, info := openTestStore(t)
	ws := "ws_default"
	folder, err := st.CreateItem(ws, "", KindFolder, "Projects: 2026", "")
	if err != nil {
		t.Fatal(err)
	}
	parent, err := st.CreateItem(ws, folder.ID, "page", "Trip", "")
	if err != nil {
		t.Fatal(err)
	}
	child, err := st.CreateItem(ws, parent.ID, "page", "Trip", "") // same name as its folder note
	if err != nil {
		t.Fatal(err)
	}
	other, err := st.CreateItem(ws, parent.ID, "page", "Packing list", "")
	if err != nil {
		t.Fatal(err)
	}
	assetDir := filepath.Join(info.AssetsDir(ws), "2026", "11")
	writeAsset(t, filepath.Join(assetDir, "0123456789abcdef-map.png"), "png-bytes")
	if _, err := st.SavePage(ws, parent.ID, linkDoc(t, "See", other.ID, "/__assets/ws_default/assets/2026/11/0123456789abcdef-map.png"), 0); err != nil {
		t.Fatal(err)
	}
	if _, err := st.SavePage(ws, other.ID, linkDoc(t, "Back to", parent.ID, "assets/2026/11/gone-file.png"), 0); err != nil {
		t.Fatal(err)
	}
	if _, err := st.SavePage(ws, child.ID, paraDoc("inner"), 0); err != nil {
		t.Fatal(err)
	}

	out := t.TempDir()
	res, err := st.ExportWorkspaceMarkdown(ws, out)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(filepath.Base(res.Path), MarkdownExportPrefix+" ") || filepath.Dir(res.Path) != out {
		t.Fatalf("unexpected export path %q", res.Path)
	}
	if res.Attachments != 1 || res.Missing != 1 {
		t.Fatalf("attachments=%d missing=%d, want 1 and 1 (%v)", res.Attachments, res.Missing, res)
	}

	// Folder → directory; page with sub-pages → folder note; sibling with the
	// folder note's name is renamed; ':' is not allowed in file names.
	trip := readExport(t, res.Path, "Projects 2026/Trip/Trip.md")
	if !strings.Contains(trip, "[Packing list](Packing%20list.md)") {
		t.Fatalf("page link not relative:\n%s", trip)
	}
	if !strings.Contains(trip, "../../attachments/map.png") {
		t.Fatalf("attachment link wrong:\n%s", trip)
	}
	if got := readExport(t, res.Path, "attachments/map.png"); got != "png-bytes" {
		t.Fatalf("attachment content %q", got)
	}
	if inner := readExport(t, res.Path, "Projects 2026/Trip/Trip (2).md"); !strings.Contains(inner, "inner") {
		t.Fatalf("renamed child missing body:\n%s", inner)
	}
	packing := readExport(t, res.Path, "Projects 2026/Trip/Packing list.md")
	if !strings.Contains(packing, "[Trip](Trip.md)") {
		t.Fatalf("link back to folder note wrong:\n%s", packing)
	}
	if strings.Contains(packing, "noteral-page://") {
		t.Fatalf("export leaked an app link:\n%s", packing)
	}
	if res.Pages < 4 {
		t.Fatalf("pages = %d", res.Pages)
	}
	// No temporary folder is left behind.
	entries, _ := os.ReadDir(out)
	if len(entries) != 1 {
		t.Fatalf("export parent holds %d entries, want 1", len(entries))
	}
	// A second export never overwrites the first.
	again, err := st.ExportWorkspaceMarkdown(ws, out)
	if err != nil {
		t.Fatal(err)
	}
	if again.Path == res.Path {
		t.Fatal("second export reused the first folder")
	}
}

func TestExportWorkspaceMarkdownFrontMatterAndDatabases(t *testing.T) {
	st, _ := openTestStore(t)
	ws := "ws_default"
	schema := `{"properties":[{"id":"s","name":"Status","type":"select","options":[{"id":"o1","name":"Done"}]},` +
		`{"id":"t","name":"Tags","type":"multiSelect","options":[{"id":"a","name":"travel"},{"id":"b","name":"family"}]},` +
		`{"id":"n","name":"Cost","type":"number"},{"id":"c","name":"Booked","type":"checkbox"},{"id":"e","name":"Edited","type":"lastEdited"}]}`
	db, err := st.CreateItem(ws, "", KindDatabase, "Trips", schema)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.CreateItem(ws, db.ID, "page", "Lisbon", `{"values":{"s":"o1","t":["a","b"],"n":900,"c":true}}`); err != nil {
		t.Fatal(err)
	}
	page, err := st.CreateItem(ws, "", "page", "Reading", `{"properties":[{"id":"x","name":"Author","type":"text"}],"values":{"x":"Ursula \"K\" Le Guin"}}`)
	if err != nil {
		t.Fatal(err)
	}
	_ = page
	res, err := st.ExportWorkspaceMarkdown(ws, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	table := readExport(t, res.Path, "Trips/Trips.md")
	if !strings.Contains(table, "| Lisbon | Done | travel, family | 900 | [x] |") {
		t.Fatalf("database table:\n%s", table)
	}
	row := readExport(t, res.Path, "Trips/Lisbon.md")
	want := "---\nStatus: \"Done\"\nTags:\n  - \"travel\"\n  - \"family\"\nCost: 900\nBooked: true\n---\n\n"
	if !strings.HasPrefix(row, want) {
		t.Fatalf("row front matter:\n%s", row)
	}
	reading := readExport(t, res.Path, "Reading.md")
	if !strings.HasPrefix(reading, "---\nAuthor: \"Ursula \\\"K\\\" Le Guin\"\n---\n") {
		t.Fatalf("page front matter:\n%s", reading)
	}
}

func TestExportWorkspaceMarkdownRefusesLibraryFolder(t *testing.T) {
	st, info := openTestStore(t)
	if _, err := st.ExportWorkspaceMarkdown("ws_default", info.Root); err == nil {
		t.Fatal("export into the library was allowed")
	}
	if _, err := st.ExportWorkspaceMarkdown("ws_default", "relative/path"); err == nil {
		t.Fatal("relative folder was allowed")
	}
}

func TestSafeFileName(t *testing.T) {
	cases := map[string]string{
		"a/b\\c:d":               "a b c d",
		"  dots...  ":            "dots",
		"CON":                    "_CON",
		"nul.txt":                "_nul.txt",
		"":                       "Untitled",
		"#tag [[x]] ^b":          "tag x b",
		".hidden":                "hidden",
		strings.Repeat("é", 120): strings.Repeat("é", 100),
	}
	for in, want := range cases {
		if got := safeFileName(in, "Untitled"); got != want {
			t.Errorf("safeFileName(%q) = %q, want %q", in, got, want)
		}
	}
}
