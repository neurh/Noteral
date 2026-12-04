package store

import (
	"strings"
	"testing"

	"noteral/internal/blocknote"
)

func TestCanvasPageSavesSearchesAndLinks(t *testing.T) {
	st, _ := openTestStore(t)
	ws := "ws_default"
	target, err := st.CreatePage(ws, "")
	if err != nil {
		t.Fatal(err)
	}
	canvas, err := st.CreateItem(ws, "", KindCanvas, "", "")
	if err != nil {
		t.Fatal(err)
	}
	if canvas.Kind != KindCanvas || !blocknote.IsCanvasDocument(canvas.DocJSON) {
		t.Fatalf("new canvas = %+v", canvas)
	}
	body := `{"type":"canvas","version":1,"nodes":[` +
		`{"id":"n1","type":"text","x":0,"y":0,"width":200,"height":80,"text":"Quarterly zebrafish plan"},` +
		`{"id":"n2","type":"page","x":0,"y":200,"width":240,"height":120,"pageId":"` + target.ID + `"}` +
		`],"edges":[]}`
	if _, err := st.SavePage(ws, canvas.ID, body, canvas.Revision); err != nil {
		t.Fatal(err)
	}
	doc, err := st.OpenPage(ws, canvas.ID)
	if err != nil || !strings.Contains(doc.DocJSON, "zebrafish") || !blocknote.IsCanvasDocument(doc.DocJSON) {
		t.Fatalf("reopened canvas = %q, %v", doc.DocJSON, err)
	}
	hits, err := st.Search(ws, "zebrafish", 10)
	if err != nil || len(hits) != 1 || hits[0].PageID != canvas.ID {
		t.Fatalf("search hits = %+v, %v", hits, err)
	}
	back, err := st.GetBacklinks(ws, target.ID)
	if err != nil || len(back) != 1 || back[0].ID != canvas.ID {
		t.Fatalf("backlinks = %+v, %v", back, err)
	}
	md, _, err := st.BuildMarkdown(ws, canvas.ID, nil)
	if err != nil || !strings.Contains(md, "Quarterly zebrafish plan") {
		t.Fatalf("markdown = %q, %v", md, err)
	}
	// Find & replace leaves canvas bodies alone instead of flattening them.
	if _, err := st.ReplaceInPages(ws, "zebrafish", "otter", false, []string{canvas.ID}); err != nil {
		t.Fatal(err)
	}
	doc, _ = st.OpenPage(ws, canvas.ID)
	if !blocknote.IsCanvasDocument(doc.DocJSON) {
		t.Fatalf("replace rewrote the canvas: %q", doc.DocJSON)
	}
	dup, err := st.DuplicatePage(ws, canvas.ID)
	if err != nil {
		t.Fatal(err)
	}
	copyDoc, err := st.OpenPage(ws, dup)
	if err != nil || copyDoc.Kind != KindCanvas || !blocknote.IsCanvasDocument(copyDoc.DocJSON) {
		t.Fatalf("duplicate = %+v, %v", copyDoc.PageMeta, err)
	}
}
