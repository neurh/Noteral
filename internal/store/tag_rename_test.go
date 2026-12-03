package store

import (
	"database/sql"
	"errors"
	"reflect"
	"strings"
	"testing"
)

func tagNamesIn(t *testing.T, st *Store) map[string]int {
	t.Helper()
	tags, err := st.ListTags("ws_default")
	if err != nil {
		t.Fatal(err)
	}
	out := map[string]int{}
	for _, tag := range tags {
		out[tag.Name] = len(tag.Pages)
	}
	return out
}

func pageText(t *testing.T, st *Store, pageID string) string {
	t.Helper()
	doc, err := st.OpenPage("ws_default", pageID)
	if err != nil {
		t.Fatal(err)
	}
	return doc.DocJSON
}

func TestRenameTagRewritesTextAndSubTags(t *testing.T) {
	st, _ := openTestStore(t)
	trip := newTitledPage(t, st, "Trip")
	save(t, st, trip, blocksDoc(t,
		para("b1", txt("Plan #project and #Project/lisbon, not #projects or a#project")),
		para("b2", map[string]any{"type": "text", "text": "#project in code", "styles": map[string]any{"code": true}}),
		para("b3", map[string]any{"type": "link", "href": "https://x.test", "content": []any{txt("#project link")}}),
		map[string]any{"id": "c1", "type": "codeBlock", "props": map[string]any{}, "content": []any{txt("#project")}, "children": []any{}},
		// A tag split across two styled pieces.
		para("b4", txt("Split #pro"), map[string]any{"type": "text", "text": "ject/q4 end", "styles": map[string]any{"bold": true}}),
		map[string]any{"id": "t1", "type": "table", "props": map[string]any{}, "children": []any{}, "content": map[string]any{
			"type": "tableContent", "rows": []any{map[string]any{"cells": []any{[]any{txt("cell #project")}}}},
		}},
	))
	other := newTitledPage(t, st, "Other")
	save(t, st, other, blocksDoc(t, para("o1", txt("Nothing to see #books"))))
	before := countVersions(t, st, trip)

	result, err := st.RenameTag("ws_default", "#project", "work")
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(result.Pages, []string{trip}) || result.Places != 4 || result.Merged || result.Name != "work" {
		t.Fatalf("result = %+v", result)
	}
	doc := pageText(t, st, trip)
	for _, want := range []string{"Plan #work and #work/lisbon, not #projects or a#project", `"#project in code"`, `"#project link"`, `"text":"#project"`, `"Split #work/q4"`, `" end"`, "cell #work"} {
		if !strings.Contains(doc, want) {
			t.Errorf("doc lacks %q:\n%s", want, doc)
		}
	}
	got := tagNamesIn(t, st)
	if got["work"] != 1 || got["work/lisbon"] != 1 || got["work/q4"] != 1 || got["project"] != 0 || got["books"] != 1 {
		t.Fatalf("tags after rename = %v", got)
	}
	// The page's previous text is one restore away.
	after := countVersions(t, st, trip)
	if len(after) != len(before)+1 || after[0].Reason != VersionReasonTagRename {
		t.Fatalf("versions = %+v", after)
	}
	if !strings.Contains(pageText(t, st, other), "#books") {
		t.Fatal("other page changed")
	}
	// Search sees the new text.
	hits, err := st.Search("ws_default", "work", 10)
	if err != nil || len(hits) == 0 {
		t.Fatalf("search after rename: %v %v", hits, err)
	}
}

func TestRenameTagMergesAndProperties(t *testing.T) {
	st, _ := openTestStore(t)
	removeWelcomeLibrary(t, st)
	a := newTitledPage(t, st, "A")
	save(t, st, a, blocksDoc(t, para("a1", txt("#reading list"))))
	b := newTitledPage(t, st, "B")
	save(t, st, b, blocksDoc(t, para("b1", txt("#books to buy"))))
	imported := newTitledPage(t, st, "Imported")
	if _, err := st.SetPageData("ws_default", imported, `{"properties":[{"id":"p1","name":"Tags","type":"multiSelect","options":[{"id":"o1","name":"#reading"},{"id":"o2","name":"books"},{"id":"o3","name":"other"}]}],"values":{"p1":["o1","o2","o3"]}}`); err != nil {
		t.Fatal(err)
	}
	result, err := st.RenameTag("ws_default", "reading", "books")
	if err != nil {
		t.Fatal(err)
	}
	if !result.Merged || len(result.Pages) != 2 || result.Places != 2 {
		t.Fatalf("result = %+v", result)
	}
	got := tagNamesIn(t, st)
	if got["books"] != 3 || got["reading"] != 0 {
		t.Fatalf("tags after merge = %v", got)
	}
	meta, err := pageMetaByID(wsDB(t, st), imported)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(meta.Data, `"p1":["o2","o3"]`) || strings.Contains(meta.Data, `"o1"`) {
		t.Fatalf("property after merge = %s", meta.Data)
	}
	// Renaming a property-only option keeps its leading #.
	if _, err := st.RenameTag("ws_default", "other", "misc"); err != nil {
		t.Fatal(err)
	}
	meta, _ = pageMetaByID(wsDB(t, st), imported)
	if !strings.Contains(meta.Data, `"name":"misc"`) {
		t.Fatalf("property after rename = %s", meta.Data)
	}
}

func TestRenameTagRefusesBadNames(t *testing.T) {
	st, _ := openTestStore(t)
	page := newTitledPage(t, st, "P")
	save(t, st, page, blocksDoc(t, para("p1", txt("#idea"))))
	for _, bad := range []string{"", "two words", "123", "-x", "a#b", strings.Repeat("a", 65)} {
		if _, err := st.RenameTag("ws_default", "idea", bad); !errors.Is(err, ErrTagName) {
			t.Errorf("RenameTag(%q) err = %v", bad, err)
		}
	}
	if _, err := st.RenameTag("ws_default", "idea", "idea/sub"); err == nil {
		t.Error("moving a tag under itself should fail")
	}
	// Case-only rename unifies the spelling.
	save(t, st, page, blocksDoc(t, para("p1", txt("#idea and #IDEA"))))
	result, err := st.RenameTag("ws_default", "idea", "Idea")
	if err != nil || result.Places != 2 {
		t.Fatalf("case rename = %+v %v", result, err)
	}
	if !strings.Contains(pageText(t, st, page), "#Idea and #Idea") {
		t.Fatal(pageText(t, st, page))
	}
}

func wsDB(t *testing.T, st *Store) *sql.DB {
	t.Helper()
	ws, err := st.workspace("ws_default")
	if err != nil {
		t.Fatal(err)
	}
	return ws.DB
}
