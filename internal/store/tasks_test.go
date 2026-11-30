package store

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

func taskBlock(id string, checked bool, content []any, children ...map[string]any) map[string]any {
	kids := []any{}
	for _, child := range children {
		kids = append(kids, child)
	}
	return map[string]any{
		"id": id, "type": "checkListItem", "props": map[string]any{"checked": checked, "textColor": "default"},
		"content": content, "children": kids,
	}
}

func blocksDoc(t *testing.T, blocks ...map[string]any) string {
	t.Helper()
	raw, err := json.Marshal(blocks)
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}

func tasksFor(t *testing.T, st *Store, pageID string) PageTasks {
	t.Helper()
	pages, err := st.ListTasks("ws_default")
	if err != nil {
		t.Fatal(err)
	}
	for _, page := range pages {
		if page.Page.ID == pageID {
			return page
		}
	}
	return PageTasks{}
}

func TestListTasksAcrossPages(t *testing.T) {
	st, _ := openTestStore(t)
	target := newTitledPage(t, st, "Lisbon")
	plan := newTitledPage(t, st, "Plan")
	save(t, st, plan, blocksDoc(t,
		map[string]any{"id": "p1", "type": "paragraph", "props": map[string]any{}, "content": []any{txt("Not a task")}, "children": []any{}},
		taskBlock("t1", false, []any{txt("Book flights to "), pageRef(target)},
			taskBlock("t2", true, []any{txt("Compare prices")}),
		),
		taskBlock("t3", false, []any{txt("Pack")}),
		taskBlock("t4", false, []any{}), // empty items still count: they are on the page
	))
	empty := newTitledPage(t, st, "No tasks")
	save(t, st, empty, paraDoc("checkListItem is just a word here"))

	got := tasksFor(t, st, plan)
	if got.Open != 3 || got.Done != 1 || len(got.Tasks) != 4 {
		t.Fatalf("counts = open %d done %d tasks %d", got.Open, got.Done, len(got.Tasks))
	}
	if got.Tasks[0].BlockID != "t1" || got.Tasks[0].Text != "Book flights to Lisbon" || got.Tasks[0].Checked {
		t.Fatalf("first task = %+v", got.Tasks[0])
	}
	if got.Tasks[1].BlockID != "t2" || !got.Tasks[1].Checked {
		t.Fatalf("nested task = %+v", got.Tasks[1])
	}
	if tasksFor(t, st, empty).Page.ID != "" {
		t.Fatal("a page with no checklist blocks should not be listed")
	}

	// Trashed pages drop out.
	if err := st.TrashPage("ws_default", plan); err != nil {
		t.Fatal(err)
	}
	if tasksFor(t, st, plan).Page.ID != "" {
		t.Fatal("trashed page still listed")
	}
}

func TestSetTaskChecked(t *testing.T) {
	st, _ := openTestStore(t)
	plan := newTitledPage(t, st, "Plan")
	first := save(t, st, plan, blocksDoc(t,
		taskBlock("t1", false, []any{txt("Pack")}, taskBlock("t2", false, []any{txt("Charger")})),
		map[string]any{"id": "p1", "type": "paragraph", "props": map[string]any{}, "content": []any{txt("Note 1.5")}, "children": []any{}},
	))

	res, err := st.SetTaskChecked("ws_default", plan, "t2", true)
	if err != nil {
		t.Fatal(err)
	}
	if res.Revision <= first.Revision {
		t.Fatalf("revision %d not after %d", res.Revision, first.Revision)
	}
	got := tasksFor(t, st, plan)
	if got.Open != 1 || got.Done != 1 || !got.Tasks[1].Checked {
		t.Fatalf("after check: %+v", got)
	}
	doc, err := st.OpenPage("ws_default", plan)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(doc.DocJSON, `"textColor":"default"`) || !strings.Contains(doc.DocJSON, "Note 1.5") {
		t.Fatalf("other props or blocks lost: %s", doc.DocJSON)
	}

	// Setting the same state again is a no-op, not a new revision.
	again, err := st.SetTaskChecked("ws_default", plan, "t2", true)
	if err != nil || again.Revision != res.Revision {
		t.Fatalf("repeat check = %+v, %v", again, err)
	}
	if _, err := st.SetTaskChecked("ws_default", plan, "p1", true); !errors.Is(err, ErrTaskGone) {
		t.Fatalf("paragraph check err = %v", err)
	}
	if _, err := st.SetTaskChecked("ws_default", plan, "missing", true); !errors.Is(err, ErrTaskGone) {
		t.Fatalf("missing block err = %v", err)
	}
	if _, err := st.SetTaskChecked("ws_default", plan, "t1", true); err != nil {
		t.Fatal(err)
	}
	if got := tasksFor(t, st, plan); got.Open != 0 || got.Done != 2 {
		t.Fatalf("after second check: %+v", got)
	}
}
