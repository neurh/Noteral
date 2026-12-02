package store

import (
	"reflect"
	"sort"
	"testing"
)

// childOrder lists parentID's children in sidebar order (by position), as titles.
func childOrder(t *testing.T, pages []PageMeta, parentID string) []string {
	t.Helper()
	var kids []PageMeta
	for _, page := range pages {
		if page.ParentID == parentID {
			kids = append(kids, page)
		}
	}
	sort.SliceStable(kids, func(i, j int) bool { return kids[i].Position < kids[j].Position })
	titles := make([]string, len(kids))
	for i, page := range kids {
		titles[i] = page.Title
	}
	return titles
}

func makeChildren(t *testing.T, st *Store, parentID string, titles ...string) map[string]string {
	t.Helper()
	ids := map[string]string{}
	for _, title := range titles {
		page, err := st.CreateItem("ws_default", parentID, "page", title, "")
		if err != nil {
			t.Fatalf("create %q: %v", title, err)
		}
		ids[title] = page.ID
	}
	return ids
}

func TestReorderChildren(t *testing.T) {
	st, _ := openTestStore(t)
	folder, err := st.CreateItem("ws_default", "", "folder", "Imported", "")
	if err != nil {
		t.Fatal(err)
	}
	ids := makeChildren(t, st, folder.ID, "Gamma", "Alpha", "Beta", "Delta")
	other := makeChildren(t, st, "", "Elsewhere")
	before, err := st.ListPages("ws_default")
	if err != nil {
		t.Fatal(err)
	}
	updated := map[string]string{}
	for _, page := range before {
		updated[page.ID] = page.UpdatedAt
	}

	t.Run("full order", func(t *testing.T) {
		pages, err := st.ReorderChildren("ws_default", folder.ID, []string{ids["Alpha"], ids["Beta"], ids["Delta"], ids["Gamma"]})
		if err != nil {
			t.Fatal(err)
		}
		if got, want := childOrder(t, pages, folder.ID), []string{"Alpha", "Beta", "Delta", "Gamma"}; !reflect.DeepEqual(got, want) {
			t.Fatalf("order = %v, want %v", got, want)
		}
		for _, page := range pages {
			if page.ID == ids["Alpha"] && page.Position != 1024 {
				t.Fatalf("Alpha position = %v, want 1024", page.Position)
			}
		}
	})

	t.Run("partial order keeps the rest after, in order", func(t *testing.T) {
		pages, err := st.ReorderChildren("ws_default", folder.ID, []string{ids["Gamma"]})
		if err != nil {
			t.Fatal(err)
		}
		if got, want := childOrder(t, pages, folder.ID), []string{"Gamma", "Alpha", "Beta", "Delta"}; !reflect.DeepEqual(got, want) {
			t.Fatalf("order = %v, want %v", got, want)
		}
	})

	t.Run("unknown, duplicate and foreign ids are ignored", func(t *testing.T) {
		pages, err := st.ReorderChildren("ws_default", folder.ID, []string{"nope", other["Elsewhere"], ids["Delta"], ids["Delta"], folder.ID, ids["Beta"]})
		if err != nil {
			t.Fatal(err)
		}
		if got, want := childOrder(t, pages, folder.ID), []string{"Delta", "Beta", "Gamma", "Alpha"}; !reflect.DeepEqual(got, want) {
			t.Fatalf("order = %v, want %v", got, want)
		}
		for _, page := range pages {
			if page.ID == other["Elsewhere"] && page.ParentID != "" {
				t.Fatalf("foreign page moved into %q", page.ParentID)
			}
		}
	})

	t.Run("top level", func(t *testing.T) {
		pages, err := st.ReorderChildren("ws_default", "", []string{other["Elsewhere"]})
		if err != nil {
			t.Fatal(err)
		}
		root := childOrder(t, pages, "")
		if len(root) < 2 || root[0] != "Elsewhere" {
			t.Fatalf("top level = %v, want Elsewhere first", root)
		}
	})

	t.Run("trashed children are left out", func(t *testing.T) {
		if err := st.TrashPage("ws_default", ids["Gamma"]); err != nil {
			t.Fatal(err)
		}
		pages, err := st.ReorderChildren("ws_default", folder.ID, []string{ids["Gamma"], ids["Alpha"]})
		if err != nil {
			t.Fatal(err)
		}
		if got, want := childOrder(t, pages, folder.ID), []string{"Alpha", "Delta", "Beta"}; !reflect.DeepEqual(got, want) {
			t.Fatalf("order = %v, want %v", got, want)
		}
	})

	t.Run("updated_at is unchanged", func(t *testing.T) {
		pages, err := st.ListPages("ws_default")
		if err != nil {
			t.Fatal(err)
		}
		for _, page := range pages {
			if was, ok := updated[page.ID]; ok && page.UpdatedAt != was {
				t.Fatalf("%q updated_at changed: %s -> %s", page.Title, was, page.UpdatedAt)
			}
		}
	})
}
