package store

import (
	"errors"
	"strings"
	"testing"
)

func lockPage(t *testing.T, st *Store, pageID string) {
	t.Helper()
	if _, err := st.SetPageData("ws_default", pageID, `{"readOnly":true}`); err != nil {
		t.Fatalf("lock: %v", err)
	}
}

func TestPageReadOnly(t *testing.T) {
	for data, want := range map[string]bool{
		"":                                 false,
		`{}`:                               false,
		`{"readOnly":false}`:               false,
		`{"readOnly":true}`:                true,
		`{"schema":[],"readOnly":true}`:    true,
		`{"values":{"readOnly":true}}`:     false,
		`not json but mentions readOnly`:   false,
		`{"locked":true,"readOnly":false}`: false,
	} {
		if got := pageReadOnly(data); got != want {
			t.Errorf("pageReadOnly(%q) = %v, want %v", data, got, want)
		}
	}
}

func TestReplaceSkipsLockedPages(t *testing.T) {
	st, _ := openTestStore(t)
	open := newTitledPage(t, st, "Open")
	locked := newTitledPage(t, st, "Locked")
	save(t, st, open, blocksDoc(t, para("a", txt("A quokka here"))))
	save(t, st, locked, blocksDoc(t, para("a", txt("A quokka there"))))
	lockPage(t, st, locked)
	before := replaceOpen(t, st, locked)

	previews, err := st.PreviewReplace("ws_default", "quokka", false)
	if err != nil {
		t.Fatal(err)
	}
	flags := map[string]bool{}
	for _, p := range previews {
		flags[p.PageID] = p.Locked
	}
	if len(flags) != 2 || flags[open] || !flags[locked] {
		t.Fatalf("preview locked flags: %#v", flags)
	}

	res := replaceAll(t, st, "quokka", "wombat", false, open, locked)
	if len(res.Pages) != 1 || res.Pages[0] != open || res.Places != 1 {
		t.Fatalf("result: %#v", res)
	}
	if len(res.Skipped) != 1 || res.Skipped[0] != locked {
		t.Fatalf("skipped: %#v", res.Skipped)
	}
	after := replaceOpen(t, st, locked)
	if after.DocJSON != before.DocJSON || after.Revision != before.Revision {
		t.Fatal("the locked page changed")
	}
	if !strings.Contains(replaceOpen(t, st, open).DocJSON, "wombat") {
		t.Fatal("the open page was not replaced")
	}
}

func TestRenameTagSkipsLockedPages(t *testing.T) {
	st, _ := openTestStore(t)
	open := newTitledPage(t, st, "Open")
	locked := newTitledPage(t, st, "Locked")
	save(t, st, open, blocksDoc(t, para("a", txt("Plan #project"))))
	save(t, st, locked, blocksDoc(t, para("a", txt("Also #project"))))
	lockPage(t, st, locked)
	before := pageText(t, st, locked)

	res, err := st.RenameTag("ws_default", "project", "work")
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Pages) != 1 || res.Pages[0] != open {
		t.Fatalf("pages: %#v", res.Pages)
	}
	if len(res.Skipped) != 1 || res.Skipped[0] != locked {
		t.Fatalf("skipped: %#v", res.Skipped)
	}
	if pageText(t, st, locked) != before {
		t.Fatal("the locked page changed")
	}
	tags := tagNamesIn(t, st)
	if tags["work"] != 1 || tags["project"] != 1 {
		t.Fatalf("tags after rename: %#v", tags)
	}
}

func TestSetTaskCheckedRefusesLockedPage(t *testing.T) {
	st, _ := openTestStore(t)
	plan := newTitledPage(t, st, "Plan")
	first := save(t, st, plan, blocksDoc(t, taskBlock("t1", false, []any{txt("Pack")})))
	lockPage(t, st, plan)
	if _, err := st.SetTaskChecked("ws_default", plan, "t1", true); !errors.Is(err, ErrPageLocked) {
		t.Fatalf("err = %v, want ErrPageLocked", err)
	}
	got := tasksFor(t, st, plan)
	if got.Done != 0 || replaceOpen(t, st, plan).Revision != first.Revision {
		t.Fatalf("the locked page changed: %+v", got)
	}
}

func TestLinkMentionRefusesLockedSource(t *testing.T) {
	st, _ := openTestStore(t)
	target := newTitledPage(t, st, "Garden")
	source := newTitledPage(t, st, "Spring")
	save(t, st, source, inlineDoc([]any{txt("Plant the garden.")}))
	lockPage(t, st, source)
	before := pageText(t, st, source)
	if _, err := st.LinkMention("ws_default", source, "ma", target); !errors.Is(err, ErrPageLocked) {
		t.Fatalf("err = %v, want ErrPageLocked", err)
	}
	if pageText(t, st, source) != before {
		t.Fatal("the locked page changed")
	}
}
