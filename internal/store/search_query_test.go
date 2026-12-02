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

func TestParseSearchQueryTags(t *testing.T) {
	cases := []struct {
		in            string
		match         string
		tags, notTags []string
		folders       []string
	}{
		{in: `tag:Work`, tags: []string{"work"}},
		{in: `#work/meetings`, tags: []string{"work/meetings"}},
		{in: `#Project/ budget`, match: `"budget"*`, tags: []string{"project"}},
		{in: `tag:`, match: `"tag"*`},
		{in: `#`, match: ``},
		{in: `#123`, match: `"123"*`},
		{in: `C#`, match: `"C"*`},
		{in: `tag:"two words" plan`, match: `"plan"*`},
		{in: `-tag:x plan`, match: `"plan"*`, notTags: []string{"x"}},
		{in: `-#Old`, notTags: []string{"old"}},
		{in: `"#quoted"`, match: `"quoted"*`},
		{in: `tag:a tag:b #c in:Work notes`, match: `"notes"*`, tags: []string{"a", "b", "c"}, folders: []string{"Work"}},
	}
	for _, c := range cases {
		q := parseSearchQuery(c.in)
		if got := q.match(); got != c.match {
			t.Errorf("match(%q) = %q, want %q", c.in, got, c.match)
		}
		if !sameStrings(append([]string{}, q.tags...), append([]string{}, c.tags...)) {
			t.Errorf("tags(%q) = %q, want %q", c.in, q.tags, c.tags)
		}
		if !sameStrings(append([]string{}, q.notTags...), append([]string{}, c.notTags...)) {
			t.Errorf("notTags(%q) = %q, want %q", c.in, q.notTags, c.notTags)
		}
		if !sameStrings(append([]string{}, q.folders...), append([]string{}, c.folders...)) {
			t.Errorf("folders(%q) = %q, want %q", c.in, q.folders, c.folders)
		}
	}
	// Tags do not use up the word limit.
	many := ""
	for i := 0; i < maxSearchTerms+3; i++ {
		many += "#t" + string(rune('a'+i)) + " "
	}
	if q := parseSearchQuery(many + "word"); len(q.tags) != maxSearchTerms+3 || q.match() != `"word"*` {
		t.Fatalf("many tags = %q, match %q", q.tags, q.match())
	}
}

func TestSearchTags(t *testing.T) {
	st, _ := openTestStore(t)
	folder, err := st.CreateItem("ws_default", "", "folder", "Workfolder", "")
	if err != nil {
		t.Fatal(err)
	}
	inFolder, err := st.CreateItem("ws_default", folder.ID, "page", "Folder kickoff", "")
	if err != nil {
		t.Fatal(err)
	}
	save(t, st, inFolder.ID, inlineDoc([]any{txt("Agenda")}, []any{txt("Kickoff for #Project with the budget")}))
	alpha := newTitledPage(t, st, "Alpha plan")
	save(t, st, alpha, inlineDoc([]any{txt("Scope of #project/alpha and its budget")}))
	projector := newTitledPage(t, st, "Projector manual")
	save(t, st, projector, inlineDoc([]any{txt("The projector needs a new bulb, budget ten.")}))
	code := newTitledPage(t, st, "Code sample")
	save(t, st, code, inlineDoc([]any{map[string]any{"type": "text", "text": "#project in code", "styles": map[string]any{"code": true}}}))
	prop := newTitledPage(t, st, "Tagged by property")
	if _, err := st.SetPageData("ws_default", prop, `{"properties":[{"id":"p1","name":"Tags","type":"multiSelect","options":[{"id":"o1","name":"#Project"}]}],"values":{"p1":["o1"]}}`); err != nil {
		t.Fatal(err)
	}
	save(t, st, prop, inlineDoc([]any{txt("Nothing tagged inline here")}))
	nested := newTitledPage(t, st, "Projects overview")
	save(t, st, nested, inlineDoc([]any{txt("All about #projects, not the tag")}))

	checks := []struct {
		query string
		want  []string
	}{
		{"tag:project", []string{"Alpha plan", "Folder kickoff", "Tagged by property"}},
		{"#PROJECT", []string{"Alpha plan", "Folder kickoff", "Tagged by property"}},
		{"#project/alpha", []string{"Alpha plan"}},
		{"#project budget", []string{"Alpha plan", "Folder kickoff"}},
		{"#project alpha", []string{"Alpha plan"}},
		{"tag:project in:Workfolder", []string{"Folder kickoff"}},
		{"tag:project -tag:project/alpha", []string{"Folder kickoff", "Tagged by property"}},
		{"budget -#project", []string{"Projector manual"}},
		{"tag:projects", []string{"Projects overview"}},
		{"tag:nothing", []string{}},
	}
	for _, c := range checks {
		if got := searchTitles(t, st, c.query); !sameStrings(got, c.want) {
			t.Errorf("Search(%q) = %q, want %q", c.query, got, c.want)
		}
	}

	// A tag-only search opens the page at the tag and shows it in the snippet.
	hits, err := st.Search("ws_default", "tag:project in:Workfolder", 10)
	if err != nil || len(hits) != 1 {
		t.Fatalf("hits = %+v, %v", hits, err)
	}
	if hits[0].BlockID != "mb" {
		t.Fatalf("block = %q, want mb", hits[0].BlockID)
	}
	if want := "Kickoff for " + snipStart + "#Project" + snipEnd + " with the budget"; hits[0].Snippet != want {
		t.Fatalf("snippet = %q, want %q", hits[0].Snippet, want)
	}
	// A property-only tag has no block to open.
	hits, _ = st.Search("ws_default", "tag:project -tag:project/alpha -#workfolder", 10)
	for _, h := range hits {
		if h.Title == "Tagged by property" && h.BlockID != "" {
			t.Fatalf("property hit = %+v", h)
		}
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
