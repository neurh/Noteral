package store

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

func inlineDoc(blocks ...[]any) string {
	out := make([]map[string]any, 0, len(blocks))
	for i, content := range blocks {
		out = append(out, map[string]any{
			"id": "m" + string(rune('a'+i)), "type": "paragraph", "props": map[string]any{},
			"content": content, "children": []any{},
		})
	}
	raw, _ := json.Marshal(out)
	return string(raw)
}

func txt(s string) map[string]any {
	return map[string]any{"type": "text", "text": s, "styles": map[string]any{}}
}

func pageRef(id string) map[string]any {
	return map[string]any{"type": "pageLink", "props": map[string]any{"pageId": id}}
}

func newTitledPage(t *testing.T, st *Store, title string) string {
	t.Helper()
	page, err := st.CreatePage("ws_default", "")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.RenamePage("ws_default", page.ID, title); err != nil {
		t.Fatal(err)
	}
	return page.ID
}

// removeWelcomeLibrary deletes the seeded Welcome folder, for tests that need
// a workspace with no tags or links of its own.
func removeWelcomeLibrary(t *testing.T, st *Store) {
	t.Helper()
	snap, err := st.Snapshot("ws_default")
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range snap.Pages {
		if p.ParentID == "" && p.Kind == KindFolder && p.Title == "Welcome" {
			if err := st.TrashPage("ws_default", p.ID); err != nil {
				t.Fatal(err)
			}
			if err := st.DeletePagePermanently("ws_default", p.ID); err != nil {
				t.Fatal(err)
			}
		}
	}
}

func TestPageMentionsLinkedWithContext(t *testing.T) {
	st, _ := openTestStore(t)
	target := newTitledPage(t, st, "Lisbon")
	source := newTitledPage(t, st, "Trips")
	save(t, st, source, inlineDoc(
		[]any{txt("Flights to "), pageRef(target), txt(" are booked for May.")},
		[]any{txt("Nothing here")},
		[]any{txt("Back to "), pageRef(target), txt(" next year")},
	))
	got, err := st.GetPageMentions("ws_default", target)
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Linked) != 1 || got.Linked[0].Page.ID != source || got.Linked[0].Count != 2 {
		t.Fatalf("linked = %+v", got.Linked)
	}
	first := got.Linked[0].Snippets[0]
	if first.BlockID != "ma" || first.Before != "Flights to " || first.Match != "Lisbon" || first.After != " are booked for May." {
		t.Fatalf("snippet = %+v", first)
	}
	if got.Linked[0].Snippets[1].BlockID != "mc" {
		t.Fatalf("second snippet = %+v", got.Linked[0].Snippets[1])
	}
	// Its only mentions are links, so it has no unlinked ones.
	if len(got.Unlinked) != 0 {
		t.Fatalf("unlinked = %+v", got.Unlinked)
	}
}

func TestPageMentionsUnlinkedWholeWordsOnly(t *testing.T) {
	st, _ := openTestStore(t)
	target := newTitledPage(t, st, "Rust")
	other := newTitledPage(t, st, "Notes")
	save(t, st, other, inlineDoc(
		[]any{txt("Trusty tools and rusted bolts")}, // inside words: no match
		[]any{txt("Learning rust this winter.")},    // case-insensitive match
		[]any{txt("See "), pageRef(target)},         // not possible: but kept unlinked below
	))
	// The last block links, so make a second page that only names it.
	plain := newTitledPage(t, st, "Reading")
	save(t, st, plain, inlineDoc(
		[]any{txt("Trusty tools and rusted bolts")},
		[]any{txt("Learning "), map[string]any{"type": "text", "text": "Rust", "styles": map[string]any{"bold": true}}, txt(" this winter.")},
	))
	got, err := st.GetPageMentions("ws_default", target)
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Linked) != 1 || got.Linked[0].Page.ID != other {
		t.Fatalf("linked = %+v", got.Linked)
	}
	// Both pages name it in plain text; the one that also links still counts.
	if len(got.Unlinked) != 2 {
		t.Fatalf("unlinked = %+v", got.Unlinked)
	}
	var snip MentionSnippet
	for _, m := range got.Unlinked {
		if m.Count != 1 {
			t.Fatalf("count = %+v", m)
		}
		if m.Page.ID == plain {
			snip = m.Snippets[0]
		}
	}
	if snip.BlockID != "mb" || snip.Match != "Rust" || !snip.Linkable {
		t.Fatalf("snippet = %+v", snip)
	}
}

func TestPageMentionsSkipShortAndLinkText(t *testing.T) {
	st, _ := openTestStore(t)
	short := newTitledPage(t, st, "Go")
	other := newTitledPage(t, st, "Golang notes")
	save(t, st, other, inlineDoc([]any{txt("Go is fun")}))
	got, err := st.GetPageMentions("ws_default", short)
	if err != nil || len(got.Unlinked) != 0 {
		t.Fatalf("short title should not match: %+v %v", got.Unlinked, err)
	}
	// A link to another page whose title contains the name is not a mention.
	target := newTitledPage(t, st, "Golang")
	third := newTitledPage(t, st, "Index")
	save(t, st, third, inlineDoc([]any{txt("Read "), pageRef(other)}))
	got, err = st.GetPageMentions("ws_default", target)
	if err != nil {
		t.Fatal(err)
	}
	for _, m := range got.Unlinked {
		if m.Page.ID == third {
			t.Fatalf("link text counted as a mention: %+v", m)
		}
	}
}

func TestLinkMentionRewritesOneOccurrence(t *testing.T) {
	st, _ := openTestStore(t)
	target := newTitledPage(t, st, "Garden")
	source := newTitledPage(t, st, "Spring")
	save(t, st, source, inlineDoc(
		[]any{map[string]any{"type": "text", "text": "Plant the garden, then water the garden.", "styles": map[string]any{"italic": true}}},
	))
	res, err := st.LinkMention("ws_default", source, "ma", target)
	if err != nil {
		t.Fatal(err)
	}
	if res.Revision < 2 {
		t.Fatalf("revision = %d", res.Revision)
	}
	doc, err := st.OpenPage("ws_default", source)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(doc.DocJSON, `"pageId":"`+target+`"`) || !strings.Contains(doc.DocJSON, `"text":"Plant the "`) ||
		!strings.Contains(doc.DocJSON, `"text":", then water the garden."`) || !strings.Contains(doc.DocJSON, `"italic":true`) {
		t.Fatalf("doc = %s", doc.DocJSON)
	}
	// Links and backlinks follow the save.
	got, err := st.GetPageMentions("ws_default", target)
	if err != nil {
		t.Fatal(err)
	}
	// The second "garden" is still an unlinked mention, and can be linked too.
	if len(got.Linked) != 1 || len(got.Unlinked) != 1 || got.Unlinked[0].Count != 1 || got.Unlinked[0].Snippets[0].Match != "garden" {
		t.Fatalf("after link: %+v", got)
	}
	if _, err := st.LinkMention("ws_default", source, "ma", target); err != nil {
		t.Fatal(err)
	}
	if _, err := st.LinkMention("ws_default", source, "ma", target); !errors.Is(err, ErrMentionGone) {
		t.Fatalf("no mention left err = %v", err)
	}
	if _, err := st.LinkMention("ws_default", source, "zz", target); !errors.Is(err, ErrMentionGone) {
		t.Fatalf("missing block err = %v", err)
	}
}

func TestPageAliasesFromData(t *testing.T) {
	data := `{"properties":[{"id":"p1","name":"Aliases","type":"multiSelect","options":[{"id":"o1","name":"Q3 plan"},{"id":"o2","name":"Plan"}]},{"id":"p2","name":"alias","type":"text"},{"id":"p3","name":"Tags","type":"multiSelect","options":[{"id":"o3","name":"work"}]}],"values":{"p1":["o1","o2","gone"],"p2":"Road map, RM\nPlan B","p3":["o3"]}}`
	got := pageAliases(data)
	want := []string{"Q3 plan", "Plan", "Road map", "RM", "Plan B"}
	if strings.Join(got, "|") != strings.Join(want, "|") {
		t.Fatalf("aliases = %q, want %q", got, want)
	}
	if pageAliases("") != nil || pageAliases("not json") != nil {
		t.Fatal("empty or broken data has no aliases")
	}
	// Trimmed, deduped case-insensitively, short names dropped, longest first.
	needles := mentionNeedles("Roadmap", `{"properties":[{"id":"a","name":"aliases","type":"text"}],"values":{"a":"roadmap, RM, Q3 Roadmap,  Plan "}}`)
	var names []string
	for _, n := range needles {
		names = append(names, string(n))
	}
	if strings.Join(names, "|") != "Q3 Roadmap|Roadmap|Plan" {
		t.Fatalf("needles = %q", names)
	}
}

func TestPageMentionsFindAliases(t *testing.T) {
	st, _ := openTestStore(t)
	target := newTitledPage(t, st, "Roadmap 2026")
	if _, err := st.SetPageData("ws_default", target, `{"properties":[{"id":"a","name":"aliases","type":"multiSelect","options":[{"id":"o1","name":"Q3 plan"}]}],"values":{"a":["o1"]}}`); err != nil {
		t.Fatal(err)
	}
	source := newTitledPage(t, st, "Notes")
	save(t, st, source, inlineDoc(
		[]any{txt("We agreed on the q3 plan today.")},
		[]any{txt("See Roadmap 2026 for dates.")},
	))
	got, err := st.GetPageMentions("ws_default", target)
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Unlinked) != 1 || got.Unlinked[0].Count != 2 || got.Unlinked[0].Snippets[0].Match != "q3 plan" {
		t.Fatalf("unlinked = %+v", got.Unlinked)
	}
	if _, err := st.LinkMention("ws_default", source, "ma", target); err != nil {
		t.Fatal(err)
	}
	doc, err := st.OpenPage("ws_default", source)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(doc.DocJSON, `"text":"We agreed on the "`) || !strings.Contains(doc.DocJSON, `"pageId":"`+target+`"`) {
		t.Fatalf("doc = %s", doc.DocJSON)
	}
}
