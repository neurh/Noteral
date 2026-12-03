package store

import (
	"encoding/json"
	"strings"
	"testing"

	"noteral/internal/blocknote"
)

// The welcome folder is the first thing a new user reads. It should talk about
// what they can do, not the libraries and storage the app is built on, and
// every link in it should lead somewhere.
func TestWelcomeLibraryIsForUsers(t *testing.T) {
	pages := welcomeLibrary()
	ids := map[string]seedPage{}
	for _, p := range pages {
		ids[p.id] = p
	}
	if pages[0].kind != KindFolder || pages[0].title != "Welcome" || pages[0].parent != "" {
		t.Fatalf("first item should be the root Welcome folder, got %+v", pages[0])
	}
	if p, ok := ids[welcomePageID]; !ok || p.parent != pages[0].id {
		t.Fatal("the welcome page should live in the Welcome folder")
	}
	var all strings.Builder
	rows := 0
	for _, p := range pages {
		if p.parent != "" {
			if _, ok := ids[p.parent]; !ok {
				t.Errorf("%q has a missing parent", p.title)
			}
		}
		if ids[p.parent].kind == KindDatabase {
			rows++
		}
		if p.data != "" && !json.Valid([]byte(p.data)) {
			t.Errorf("%q has invalid data", p.title)
		}
		if len(p.doc) == 0 {
			continue
		}
		b, _ := json.Marshal(p.doc)
		analysis, err := blocknote.Analyze(string(b))
		if err != nil {
			t.Fatalf("%q: %v", p.title, err)
		}
		for _, target := range analysis.Backlinks {
			if _, ok := ids[target]; !ok {
				t.Errorf("%q links to a page that is not seeded: %s", p.title, target)
			}
		}
		all.WriteString(p.title + "\n" + analysis.Text + "\n")
	}
	if rows < 3 {
		t.Errorf("the reading list should have example rows, got %d", rows)
	}
	text := strings.ToLower(all.String())
	for _, word := range []string{"wails", "blocknote", "sqlite", "json", "fts", "database file"} {
		if strings.Contains(text, word) {
			t.Errorf("welcome pages mention %q", word)
		}
	}
	if !strings.Contains(text, "ctrl/⌘ k") {
		t.Error("welcome pages should teach the command palette")
	}
}

func TestFirstLaunchSeedsWelcomeFolder(t *testing.T) {
	st, _ := openTestStore(t)
	snap, err := st.Snapshot("ws_default")
	if err != nil {
		t.Fatal(err)
	}
	var folder PageMeta
	kinds := map[string]int{}
	for _, p := range snap.Pages {
		kinds[p.Kind]++
		if p.Kind == KindFolder && p.Title == "Welcome" {
			folder = p
		}
	}
	if folder.ID == "" || kinds[KindDatabase] != 1 || kinds[KindPage] < 8 {
		t.Fatalf("unexpected seed: %v", kinds)
	}
	backlinks, err := st.GetBacklinks("ws_default", welcomePageID)
	if err != nil || len(backlinks) == 0 {
		t.Fatalf("tour pages should link back to the welcome page: %v %v", backlinks, err)
	}
	hits, err := st.Search("ws_default", "Tolkien", 10)
	if err != nil || len(hits) == 0 {
		t.Fatalf("database rows should be searchable by their properties: %v %v", hits, err)
	}
}
