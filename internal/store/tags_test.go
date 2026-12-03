package store

import (
	"reflect"
	"testing"
)

func para(id string, content ...any) map[string]any {
	return map[string]any{"id": id, "type": "paragraph", "props": map[string]any{}, "content": content, "children": []any{}}
}

func tagNames(text string) []string {
	runes := []rune(text)
	mask := make([]bool, len(runes))
	for i := range mask {
		mask[i] = true
	}
	names := []string{}
	for _, span := range findTags(runes, mask) {
		names = append(names, string(runes[span.start+1:span.end]))
	}
	return names
}

func TestFindTags(t *testing.T) {
	cases := map[string][]string{
		"#idea at the start":                    {"idea"},
		"plans for #travel/lisbon, and #Work.":  {"travel/lisbon", "Work"},
		"(#reading) #2024 #v2 #_draft":          {"reading", "v2", "_draft"},
		"C# and a/#b and &#39; and x#y":         {},
		"trailing #todo- and #area/ end":        {"todo", "area"},
		"unicode #café #日本 #مرحبا":              {"café", "日本", "مرحبا"},
		"# heading-like and #  spaced":          {},
		"see https://example.com/#section here": {},
		"one-#two":                              {"two"},
		"#a-very-long-tag-name-that-goes-on-and-on-and-on-and-on-and-on-and-on": {},
	}
	for text, want := range cases {
		if got := tagNames(text); !reflect.DeepEqual(got, want) {
			t.Errorf("findTags(%q) = %q, want %q", text, got, want)
		}
	}
}

func TestListTags(t *testing.T) {
	st, _ := openTestStore(t)
	removeWelcomeLibrary(t, st)
	lisbon := newTitledPage(t, st, "Lisbon")
	trip := newTitledPage(t, st, "Trip")
	save(t, st, trip, blocksDoc(t,
		para("b1", txt("Things for #travel and #Food, "), pageRef(lisbon)),
		para("b2", txt("More #travel ideas")),
		para("b3", map[string]any{"type": "text", "text": "#notatag in code", "styles": map[string]any{"code": true}}),
		para("b4", map[string]any{"type": "link", "href": "https://x.test", "content": []any{txt("#linktext")}}),
		map[string]any{"id": "c1", "type": "codeBlock", "props": map[string]any{}, "content": []any{txt("#include <stdio.h>")}, "children": []any{}},
	))
	notes := newTitledPage(t, st, "Notes")
	save(t, st, notes, blocksDoc(t, para("n1", txt("Lunch #food"))))
	imported := newTitledPage(t, st, "Imported")
	if _, err := st.SetPageData("ws_default", imported, `{"properties":[{"id":"p1","name":"tags","type":"multiSelect","options":[{"id":"o1","name":"travel"},{"id":"o2","name":"#books"},{"id":"o3","name":"unused"}]}],"values":{"p1":["o1","o2"]}}`); err != nil {
		t.Fatal(err)
	}

	tags, err := st.ListTags("ws_default")
	if err != nil {
		t.Fatal(err)
	}
	names := []string{}
	for _, tag := range tags {
		names = append(names, tag.Name)
	}
	// Most pages first, then by name; #Food and #food are one tag, named as
	// written on the most recently edited page.
	if want := []string{"food", "travel", "books"}; !reflect.DeepEqual(names, want) {
		t.Fatalf("tags = %q, want %q", names, want)
	}
	travel := tags[1]
	if len(travel.Pages) != 2 {
		t.Fatalf("travel pages = %d", len(travel.Pages))
	}
	var onTrip, onImported *TagPage
	for i := range travel.Pages {
		switch travel.Pages[i].Page.ID {
		case trip:
			onTrip = &travel.Pages[i]
		case imported:
			onImported = &travel.Pages[i]
		}
	}
	if onTrip == nil || onTrip.Count != 2 || len(onTrip.Snippets) != 2 || onTrip.Snippets[0].BlockID != "b1" || onTrip.Snippets[0].Match != "#travel" || onTrip.Property {
		t.Fatalf("travel on trip = %+v", onTrip)
	}
	if onTrip.Snippets[0].After != " and #Food, Lisbon" {
		t.Fatalf("snippet after = %q", onTrip.Snippets[0].After)
	}
	if onImported == nil || !onImported.Property || onImported.Count != 0 {
		t.Fatalf("travel on imported = %+v", onImported)
	}
	if len(tags[0].Pages) != 2 {
		t.Fatalf("food pages = %+v", tags[0].Pages)
	}

	// A page in the trash drops out.
	if err := st.TrashPage("ws_default", notes); err != nil {
		t.Fatal(err)
	}
	tags, err = st.ListTags("ws_default")
	if err != nil {
		t.Fatal(err)
	}
	for _, tag := range tags {
		if tag.Name == "food" || tag.Name == "Food" {
			if len(tag.Pages) != 1 {
				t.Fatalf("food after trash = %+v", tag.Pages)
			}
		}
	}
}
