package store

import (
	"fmt"
	"testing"
)

func linkDocTo(ids ...string) string {
	content := ""
	for i, id := range ids {
		if i > 0 {
			content += ","
		}
		content += fmt.Sprintf(`{"type":"pageLink","props":{"pageId":%q}}`, id)
	}
	return `[{"id":"b1","type":"paragraph","props":{},"content":[` + content + `],"children":[]}]`
}

func TestGetLinkGraph(t *testing.T) {
	st, _ := openTestStore(t)
	const ws = "ws_default"
	a, err := st.CreatePage(ws, "")
	if err != nil {
		t.Fatalf("create a: %v", err)
	}
	b, err := st.CreatePage(ws, "")
	if err != nil {
		t.Fatalf("create b: %v", err)
	}
	c, err := st.CreatePage(ws, "")
	if err != nil {
		t.Fatalf("create c: %v", err)
	}
	// a -> welcome, a -> b, a -> missing; b -> c; c -> a.
	if _, err := st.SavePage(ws, a.ID, linkDocTo("pg_welcome", b.ID, "pg_missing"), a.Revision); err != nil {
		t.Fatalf("save a: %v", err)
	}
	if _, err := st.SavePage(ws, b.ID, linkDocTo(c.ID), b.Revision); err != nil {
		t.Fatalf("save b: %v", err)
	}
	if _, err := st.SavePage(ws, c.ID, linkDocTo(a.ID), c.Revision); err != nil {
		t.Fatalf("save c: %v", err)
	}
	// A self link written straight into the table must still be left out.
	db, err := st.workspace(ws)
	if err != nil {
		t.Fatalf("workspace: %v", err)
	}
	if _, err := db.DB.Exec(`INSERT OR IGNORE INTO page_links(source_page_id,target_page_id,created_at) VALUES(?,?,?)`, b.ID, b.ID, nowString()); err != nil {
		t.Fatalf("insert self link: %v", err)
	}

	has := func(g LinkGraph, src, dst string) bool {
		for _, e := range g.Edges {
			if e.Source == src && e.Target == dst {
				return true
			}
		}
		return false
	}

	g, err := st.GetLinkGraph(ws)
	if err != nil {
		t.Fatalf("graph: %v", err)
	}
	want := [][2]string{{a.ID, "pg_welcome"}, {a.ID, b.ID}, {b.ID, c.ID}, {c.ID, a.ID}}
	for _, w := range want {
		if !has(g, w[0], w[1]) {
			t.Fatalf("missing edge %s -> %s in %+v", w[0], w[1], g.Edges)
		}
	}
	if has(g, a.ID, "pg_missing") || has(g, b.ID, b.ID) {
		t.Fatalf("graph kept a missing target or self link: %+v", g.Edges)
	}
	for _, e := range g.Edges {
		if e.Source == e.Target {
			t.Fatalf("self link in graph: %+v", e)
		}
	}

	// Trashing b drops every edge that touches it.
	if err := st.TrashPage(ws, b.ID); err != nil {
		t.Fatalf("trash b: %v", err)
	}
	g, err = st.GetLinkGraph(ws)
	if err != nil {
		t.Fatalf("graph after trash: %v", err)
	}
	for _, e := range g.Edges {
		if e.Source == b.ID || e.Target == b.ID {
			t.Fatalf("trashed page still in graph: %+v", e)
		}
	}
	if !has(g, c.ID, a.ID) || !has(g, a.ID, "pg_welcome") {
		t.Fatalf("live edges lost after trash: %+v", g.Edges)
	}

	// An empty workspace graph is an empty list, never null.
	if g.Edges == nil {
		t.Fatal("edges should never be nil")
	}
}
