package store

import "testing"

func TestListLibraryCollectsBlocks(t *testing.T) {
	st, _ := openTestStore(t)
	page := newTitledPage(t, st, "Trip")
	link := map[string]any{"type": "link", "href": "https://example.com/a", "content": []any{txt("Example")}}
	save(t, st, page, blocksDoc(t,
		map[string]any{"id": "b1", "type": "paragraph", "props": map[string]any{}, "content": []any{txt("See "), link, txt(" and "), link}, "children": []any{}},
		map[string]any{"id": "b2", "type": "image", "props": map[string]any{"url": "img/cat.png", "caption": "A cat"}, "children": []any{}},
		map[string]any{"id": "b3", "type": "codeBlock", "props": map[string]any{"language": "go"}, "content": []any{txt("fmt.Println(1)")}, "children": []any{}},
		map[string]any{"id": "b4", "type": "math", "props": map[string]any{"latex": "e^{i\\pi}"}, "children": []any{}},
		map[string]any{"id": "b5", "type": "custom", "props": map[string]any{"kind": "kanban", "data": "{}"}, "children": []any{
			map[string]any{"id": "b6", "type": "file", "props": map[string]any{"url": "files/report%20q1.pdf", "name": ""}, "children": []any{}},
		}},
		map[string]any{"id": "b7", "type": "bookmark", "props": map[string]any{"url": "https://go.dev", "title": "Go", "description": "The Go site"}, "children": []any{}},
	))
	index, err := st.ListLibrary("ws_default")
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]LibraryItem{}
	for _, item := range index.Items {
		if item.PageID != page {
			continue
		}
		if _, dup := got[item.Kind]; dup {
			t.Fatalf("%s collected twice", item.Kind)
		}
		got[item.Kind] = item
	}
	if l := got["link"]; l.URL != "https://example.com/a" || l.Title != "Example" || l.BlockID != "b1" {
		t.Fatalf("link = %+v", l)
	}
	if img := got["image"]; img.URL != "/__assets/ws_default/img/cat.png" || img.Title != "A cat" || img.Detail != "png" {
		t.Fatalf("image = %+v", img)
	}
	if c := got["code"]; c.Text != "fmt.Println(1)" || c.Detail != "go" {
		t.Fatalf("code = %+v", c)
	}
	if m := got["math"]; m.Text != "e^{i\\pi}" {
		t.Fatalf("math = %+v", m)
	}
	if c := got["custom"]; c.Detail != "kanban" {
		t.Fatalf("custom = %+v", c)
	}
	if f := got["file"]; f.Title != "report q1.pdf" || f.Detail != "pdf" || f.BlockID != "b6" {
		t.Fatalf("file = %+v", f)
	}
	if b := got["bookmark"]; b.Title != "Go" || b.Text != "The Go site" {
		t.Fatalf("bookmark = %+v", b)
	}
}
