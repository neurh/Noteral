package store

import (
	"sort"
	"testing"
)

func TestParseSearchQuery(t *testing.T) {
	cases := map[string]string{
		`plan`:                  `"plan"*`,
		`foo-bar`:               `"foo"* AND "bar"*`,
		`"exact words" here`:    `"exact words" AND "here"*`,
		`a b OR c`:              `"a"* AND ("b"* OR "c"*)`,
		`title:budget lisbon`:   `title : "budget"* AND "lisbon"*`,
		`Title:"two words"`:     `title : "two words"`,
		`lisbon -tram in:Trips`: `"lisbon"*`,
		`a OR`:                  `"a"*`,
		`OR`:                    ``,
		`"unclosed quote`:       `"unclosed quote"`,
		`say "it's"`:            `"say"* AND "it s"`,
		`colon:word`:            `"colon"* AND "word"*`,
		`-only`:                 ``,
		`a OR -b`:               `"a"*`,
	}
	for in, want := range cases {
		if got := parseSearchQuery(in).match(); got != want {
			t.Errorf("match(%q) = %q, want %q", in, got, want)
		}
	}
	q := parseSearchQuery(`lisbon -tram -"day trip" in:Trips in:"Old notes"`)
	if q.exclude() != `"tram"* OR "day trip"` {
		t.Fatalf("exclude = %q", q.exclude())
	}
	if len(q.folders) != 2 || q.folders[0] != "Trips" || q.folders[1] != "Old notes" {
		t.Fatalf("folders = %q", q.folders)
	}
}

func searchTitles(t *testing.T, st *Store, query string) []string {
	t.Helper()
	hits, err := st.Search("ws_default", query, 50)
	if err != nil {
		t.Fatalf("Search(%q): %v", query, err)
	}
	out := []string{}
	for _, h := range hits {
		out = append(out, h.Title)
	}
	sort.Strings(out)
	return out
}

func sameStrings(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func TestSearchOperators(t *testing.T) {
	st, _ := openTestStore(t)
	folder, err := st.CreateItem("ws_default", "", "folder", "Zorptrips", "")
	if err != nil {
		t.Fatal(err)
	}
	inside, err := st.CreateItem("ws_default", folder.ID, "page", "Quokka harbour", "")
	if err != nil {
		t.Fatal(err)
	}
	save(t, st, inside.ID, inlineDoc([]any{txt("Intro line")}, []any{txt("The quokka ferry leaves at nine.")}))
	outside := newTitledPage(t, st, "Quokka budget")
	save(t, st, outside, inlineDoc([]any{txt("Quokka ferry costs and the tram fare.")}))
	other := newTitledPage(t, st, "Wombat notes")
	save(t, st, other, inlineDoc([]any{txt("A wombat ferry? No, a wombat burrow.")}))

	checks := []struct {
		query string
		want  []string
	}{
		{"quokka", []string{"Quokka budget", "Quokka harbour"}},
		{"quokka -tram", []string{"Quokka harbour"}},
		{`"ferry leaves"`, []string{"Quokka harbour"}},
		{`"leaves ferry"`, []string{}},
		{"quokka OR wombat", []string{"Quokka budget", "Quokka harbour", "Wombat notes"}},
		{"ferry wombat OR tram", []string{"Quokka budget", "Wombat notes"}},
		{"title:budget", []string{"Quokka budget"}},
		{"title:ferry", []string{}},
		{"quokka in:zorptrips", []string{"Quokka harbour"}},
		{`in:"Zorptrips"`, []string{"Quokka harbour"}},
		{"quokka in:Nowhere", []string{}},
		{`"unclosed`, []string{}},
		{"-quokka", []string{}},
	}
	for _, c := range checks {
		if got := searchTitles(t, st, c.query); !sameStrings(got, c.want) {
			t.Errorf("Search(%q) = %q, want %q", c.query, got, c.want)
		}
	}

	// The hit points at the block that contains the word, not the first one.
	hits, err := st.Search("ws_default", "ferry in:Zorptrips", 10)
	if err != nil || len(hits) != 1 {
		t.Fatalf("hits = %+v, %v", hits, err)
	}
	if hits[0].BlockID != "mb" {
		t.Fatalf("block = %q, want mb", hits[0].BlockID)
	}
	// A title-only match has no block to jump to.
	hits, _ = st.Search("ws_default", "title:harbour", 10)
	if len(hits) != 1 || hits[0].BlockID != "" {
		t.Fatalf("title hit = %+v", hits)
	}
}

func TestFirstMatchingBlockWordStarts(t *testing.T) {
	doc := inlineDoc([]any{txt("Explanation")}, []any{txt("A plan for   spring planting")})
	if got := firstMatchingBlock(doc, parseSearchQuery("plan")); got != "mb" {
		t.Fatalf("plan → %q", got)
	}
	if got := firstMatchingBlock(doc, parseSearchQuery(`"spring planting"`)); got != "mb" {
		t.Fatalf("phrase → %q", got)
	}
	if got := firstMatchingBlock(doc, parseSearchQuery("lanation")); got != "" {
		t.Fatalf("mid-word → %q", got)
	}
}
