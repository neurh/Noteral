package store

import (
	"testing"
)

func linkTo(href, text string) map[string]any {
	return map[string]any{"type": "link", "href": href, "content": []any{txt(text)}}
}

func TestBacklinkFromAppLinkScheme(t *testing.T) {
	st, _ := openTestStore(t)
	target := newTitledPage(t, st, "Lisbon")
	source := newTitledPage(t, st, "Trips")
	save(t, st, source, inlineDoc(
		[]any{txt("Flights to "), linkTo("noteral://page/"+target+"#blk1", "the city"), txt(" in May.")},
	))
	backlinks, err := st.GetBacklinks("ws_default", target)
	if err != nil {
		t.Fatal(err)
	}
	if len(backlinks) != 1 || backlinks[0].ID != source {
		t.Fatalf("backlinks = %+v", backlinks)
	}
	mentions, err := st.GetPageMentions("ws_default", target)
	if err != nil {
		t.Fatal(err)
	}
	if len(mentions.Linked) != 1 || mentions.Linked[0].Page.ID != source {
		t.Fatalf("linked = %+v", mentions.Linked)
	}
	snip := mentions.Linked[0].Snippets[0]
	if snip.Match != "the city" || snip.Before != "Flights to " {
		t.Fatalf("snippet = %+v", snip)
	}
}

func TestOpenRescansPageLinksOnce(t *testing.T) {
	st, info := openTestStore(t)
	target := newTitledPage(t, st, "Lisbon")
	source := newTitledPage(t, st, "Trips")
	save(t, st, source, inlineDoc([]any{linkTo("noteral://page/"+target, "Lisbon")}))
	ws, err := st.workspace("ws_default")
	if err != nil {
		t.Fatal(err)
	}
	// An older build saved this page without understanding the link, and
	// the rescan has not run yet.
	if _, err := ws.DB.Exec(`DELETE FROM page_links`); err != nil {
		t.Fatal(err)
	}
	if _, err := ws.DB.Exec(`DELETE FROM workspace_settings WHERE key=?`, linksRescanKey); err != nil {
		t.Fatal(err)
	}
	_ = st.Close()

	st2, err := Open(info)
	if err != nil {
		t.Fatal(err)
	}
	defer st2.Close()
	backlinks, err := st2.GetBacklinks("ws_default", target)
	if err != nil {
		t.Fatal(err)
	}
	if len(backlinks) != 1 || backlinks[0].ID != source {
		t.Fatalf("backlinks after reopen = %+v", backlinks)
	}

	// The marker is set, so a later open leaves page_links alone.
	ws2, err := st2.workspace("ws_default")
	if err != nil {
		t.Fatal(err)
	}
	var marker string
	if err := ws2.DB.QueryRow(`SELECT value FROM workspace_settings WHERE key=?`, linksRescanKey).Scan(&marker); err != nil || marker == "" {
		t.Fatalf("marker = %q, %v", marker, err)
	}
	if err := rescanPageLinks(ws2.DB); err != nil {
		t.Fatal(err)
	}
}
