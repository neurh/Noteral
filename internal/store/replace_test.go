package store

import (
	"encoding/json"
	"strings"
	"testing"
)

func replaceOpen(t *testing.T, st *Store, pageID string) PageDocument {
	t.Helper()
	doc, err := st.OpenPage("ws_default", pageID)
	if err != nil {
		t.Fatal(err)
	}
	return doc
}

func replaceAll(t *testing.T, st *Store, find, replacement string, matchCase bool, ids ...string) ReplaceResult {
	t.Helper()
	res, err := st.ReplaceInPages("ws_default", find, replacement, matchCase, ids)
	if err != nil {
		t.Fatalf("replace: %v", err)
	}
	return res
}

func TestReplaceInDocText(t *testing.T) {
	m, err := newTextMatcher("cat", "dog", false)
	if err != nil {
		t.Fatal(err)
	}
	doc := `[{"id":"a","type":"paragraph","props":{"level":2},"content":[{"type":"text","text":"Cat and cat & <CAT>","styles":{"bold":true}}],"children":[]}]`
	out, n, err := replaceInDoc(doc, m)
	if err != nil || n != 3 {
		t.Fatalf("got %d, %v", n, err)
	}
	if !strings.Contains(out, `"text":"dog and dog & <dog>"`) || !strings.Contains(out, `"level":2`) || !strings.Contains(out, `"bold":true`) {
		t.Fatalf("unexpected doc: %s", out)
	}

	exact, _ := newTextMatcher("cat", "dog", true)
	if _, n, _ := replaceInDoc(doc, exact); n != 1 {
		t.Fatalf("match case: got %d, want 1", n)
	}

	// A replacement that holds the searched text is applied once, not again.
	grow, _ := newTextMatcher("a", "aa", true)
	out, n, _ = replaceInDoc(`[{"type":"paragraph","content":[{"type":"text","text":"aXa"}]}]`, grow)
	if n != 2 || !strings.Contains(out, `"aaXaa"`) {
		t.Fatalf("single pass: %d %s", n, out)
	}

	// Unicode, both in what is found and in case folding.
	uni, _ := newTextMatcher("ÉTÉ", "hiver ❄", false)
	out, n, _ = replaceInDoc(`[{"type":"paragraph","content":[{"type":"text","text":"Un été chaud"}]}]`, uni)
	if n != 1 || !strings.Contains(out, "Un hiver ❄ chaud") {
		t.Fatalf("unicode: %d %s", n, out)
	}

	// Unreadable documents are left alone.
	if out, n, err := replaceInDoc("{nope", m); out != "{nope" || n != 0 || err != nil {
		t.Fatalf("bad doc: %q %d %v", out, n, err)
	}
}

func TestReplaceInDocSkipsAddressesAndMentions(t *testing.T) {
	m, _ := newTextMatcher("roadmap", "plan", false)
	link := map[string]any{"type": "link", "href": "https://example.test/roadmap", "content": []any{txt("the roadmap")}}
	mention := map[string]any{"type": "pageLink", "props": map[string]any{"pageId": "roadmap"}}
	raw, _ := json.Marshal([]any{para("p1", txt("See "), link, txt(" and "), mention)})
	out, n, err := replaceInDoc(string(raw), m)
	if err != nil || n != 1 {
		t.Fatalf("got %d, %v: %s", n, err, out)
	}
	if !strings.Contains(out, `"href":"https://example.test/roadmap"`) || !strings.Contains(out, `"the plan"`) || !strings.Contains(out, `"pageId":"roadmap"`) {
		t.Fatalf("unexpected doc: %s", out)
	}
}

func TestReplaceInDocTablesAndChildren(t *testing.T) {
	m, _ := newTextMatcher("old", "new", true)
	table := map[string]any{
		"id": "t", "type": "table", "props": map[string]any{}, "children": []any{},
		"content": map[string]any{"type": "tableContent", "rows": []any{
			map[string]any{"cells": []any{
				[]any{txt("old cell")},
				map[string]any{"type": "tableCell", "props": map[string]any{}, "content": []any{txt("also old")}},
			}},
		}},
	}
	child := para("c", txt("old child"))
	grandchild := para("g", txt("old grandchild"))
	child["children"] = []any{grandchild}
	parent := para("p", txt("parent"))
	parent["children"] = []any{child}
	raw, _ := json.Marshal([]any{table, parent})
	out, n, err := replaceInDoc(string(raw), m)
	if err != nil || n != 4 {
		t.Fatalf("got %d, %v: %s", n, err, out)
	}
	for _, want := range []string{"new cell", "also new", "new child", "new grandchild"} {
		if !strings.Contains(out, want) {
			t.Fatalf("missing %q in %s", want, out)
		}
	}
}

func TestPreviewAndReplaceInPages(t *testing.T) {
	st, _ := openTestStore(t)
	first := newTitledPage(t, st, "First")
	second := newTitledPage(t, st, "Second")
	untouched := newTitledPage(t, st, "Third")
	save(t, st, first, blocksDoc(t, para("a", txt("The quokka sleeps. Another quokka eats.")), para("b", txt("Quokka!"))))
	save(t, st, second, blocksDoc(t, para("a", txt("One quokka here"))))
	save(t, st, untouched, blocksDoc(t, para("a", txt("A quokka elsewhere"))))
	before := replaceOpen(t, st, first).Revision

	previews, err := st.PreviewReplace("ws_default", "QUOKKA", false)
	if err != nil {
		t.Fatal(err)
	}
	counts := map[string]int{}
	for _, p := range previews {
		counts[p.PageID] = p.Count
		if p.PageID == first && (len(p.Snippets) != 3 || p.Snippets[0].Match != "quokka" || p.Snippets[0].BlockID != "a" || !strings.HasPrefix(p.Snippets[0].After, " sleeps")) {
			t.Fatalf("snippets: %#v", p.Snippets)
		}
	}
	if counts[first] != 3 || counts[second] != 1 || counts[untouched] != 1 {
		t.Fatalf("counts: %#v", counts)
	}

	res := replaceAll(t, st, "QUOKKA", "wombat", false, first, second)
	if res.Places != 4 || len(res.Pages) != 2 {
		t.Fatalf("result: %#v", res)
	}
	doc := replaceOpen(t, st, first)
	if doc.Revision != before+1 || !strings.Contains(doc.DocJSON, "The wombat sleeps") || strings.Contains(strings.ToLower(doc.DocJSON), "quokka") {
		t.Fatalf("first page: rev %d (was %d) %s", doc.Revision, before, doc.DocJSON)
	}
	if other := replaceOpen(t, st, untouched); !strings.Contains(other.DocJSON, "quokka") {
		t.Fatalf("a page that was not listed changed: %s", other.DocJSON)
	}

	versions, err := st.ListPageVersions("ws_default", first)
	if err != nil {
		t.Fatal(err)
	}
	if len(versions) == 0 || versions[0].Reason != VersionReasonReplace {
		t.Fatalf("versions: %#v", versions)
	}

	hits, err := st.Search("ws_default", "wombat", 10)
	if err != nil {
		t.Fatal(err)
	}
	found := map[string]bool{}
	for _, hit := range hits {
		found[hit.PageID] = true
	}
	if !found[first] || !found[second] || found[untouched] {
		t.Fatalf("search hits: %#v", hits)
	}

	// Nothing left to replace: no new revision.
	if res := replaceAll(t, st, "quokka", "x", false, first); res.Places != 0 || len(res.Pages) != 0 {
		t.Fatalf("second run: %#v", res)
	}
	if doc := replaceOpen(t, st, first); doc.Revision != before+1 {
		t.Fatalf("revision moved without a change: %d", doc.Revision)
	}
}

func TestReplaceRejectsBadInput(t *testing.T) {
	st, _ := openTestStore(t)
	if _, err := st.ReplaceInPages("ws_default", "", "x", false, []string{"a"}); err == nil {
		t.Fatal("empty find was accepted")
	}
	long := strings.Repeat("x", replaceTextCap+1)
	if _, err := st.ReplaceInPages("ws_default", "a", long, false, []string{"a"}); err == nil {
		t.Fatal("long replacement was accepted")
	}
	if _, err := st.PreviewReplace("ws_default", long, false); err == nil {
		t.Fatal("long find was accepted")
	}
}
