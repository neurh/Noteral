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

func TestListLibraryCollectsCanvasCards(t *testing.T) {
	st, _ := openTestStore(t)
	ws := "ws_default"
	canvas, err := st.CreateItem(ws, "", KindCanvas, "", "")
	if err != nil {
		t.Fatal(err)
	}
	body := `{"type":"canvas","version":1,"nodes":[` +
		`{"id":"n1","type":"note","x":0,"y":0,"width":200,"height":80,"color":"blue","text":"# Ideas\n- read [Go docs](https://go.dev/doc) and https://example.com/x.\n![diagram](assets/d.png)"},` +
		`{"id":"n2","type":"text","x":300,"y":0,"width":200,"height":80,"text":"Plain **card**"},` +
		`{"id":"n3","type":"shape","x":0,"y":100,"width":80,"height":80,"text":"Box"},` +
		`{"id":"n4","type":"image","x":0,"y":200,"width":80,"height":80,"url":"assets/cat.png","name":"cat.png"},` +
		`{"id":"n5","type":"link","x":0,"y":300,"width":80,"height":80,"url":"https://news.example.org/a","title":"News"},` +
		`{"id":"n6","type":"embed","x":0,"y":400,"width":80,"height":80,"url":"https://www.youtube.com/watch?v=abcdefghijk","title":"YouTube video"},` +
		`{"id":"n7","type":"custom","x":0,"y":500,"width":80,"height":80,"cardType":"acme/poll","data":{"q":"Lunch?"}},` +
		`{"id":"n8","type":"link","x":0,"y":600,"width":80,"height":80,"url":"assets/report.pdf","title":"Report"},` +
		`{"id":"n9","type":"draw","x":0,"y":700,"width":40,"height":40,"points":[[0,0],[1,1]]}` +
		`],"edges":[]}`
	if _, err := st.SavePage(ws, canvas.ID, body, canvas.Revision); err != nil {
		t.Fatal(err)
	}
	index, err := st.ListLibrary(ws)
	if err != nil {
		t.Fatal(err)
	}
	var got []LibraryItem
	for _, item := range index.Items {
		if item.PageID == canvas.ID {
			got = append(got, item)
		}
	}
	find := func(kind, blockID, url string) LibraryItem {
		t.Helper()
		for _, item := range got {
			if item.Kind == kind && item.BlockID == blockID && (url == "" || item.URL == url) {
				return item
			}
		}
		t.Fatalf("no %s on %s (%s) in %+v", kind, blockID, url, got)
		return LibraryItem{}
	}
	if c := find("canvas", "", ""); c.Detail != "8" {
		t.Fatalf("canvas = %+v, want 8 cards", c)
	}
	if n := find("note", "n1", ""); n.Title != "Ideas" || n.Color != "blue" || n.Detail != "note" || n.Text != "Ideas\nread Go docs and https://example.com/x.\ndiagram" {
		t.Fatalf("note = %+v", n)
	}
	if n := find("note", "n2", ""); n.Title != "Plain card" || n.Detail != "text" {
		t.Fatalf("text card = %+v", n)
	}
	if l := find("link", "n1", "https://go.dev/doc"); l.Title != "Go docs" {
		t.Fatalf("markdown link = %+v", l)
	}
	find("link", "n1", "https://example.com/x")
	if img := find("image", "n1", "/__assets/ws_default/assets/d.png"); img.Title != "diagram" {
		t.Fatalf("markdown image = %+v", img)
	}
	if img := find("image", "n4", "/__assets/ws_default/assets/cat.png"); img.Title != "cat.png" || img.Detail != "png" {
		t.Fatalf("image = %+v", img)
	}
	if l := find("link", "n5", "https://news.example.org/a"); l.Title != "News" {
		t.Fatalf("link card = %+v", l)
	}
	if e := find("link", "n6", ""); e.Detail != "YouTube" || e.Title != "YouTube video" {
		t.Fatalf("embed = %+v", e)
	}
	if c := find("custom", "n7", ""); c.Detail != "acme/poll" || c.Text != `{"q":"Lunch?"}` {
		t.Fatalf("custom card = %+v", c)
	}
	if f := find("pdf", "n8", "/__assets/ws_default/assets/report.pdf"); f.Title != "Report" {
		t.Fatalf("file card = %+v", f)
	}
	for _, item := range got {
		if item.BlockID == "n3" && item.Kind == "note" {
			t.Fatalf("shape collected as a note: %+v", item)
		}
		if item.Kind != "canvas" && item.BlockID == "" {
			t.Fatalf("item without a card id: %+v", item)
		}
	}
}
