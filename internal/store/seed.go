package store

import (
	"database/sql"
	"encoding/json"
	"fmt"

	"noteral/internal/blocknote"
)

// The first-run library: a "Welcome" folder holding a short, hands-on tour.
// Every page talks to the person using the app about what they can do, never
// about how Noteral is built.

const welcomePageID = "pg_welcome"

// defaultWorkspaceID is the workspace made on first run.
const defaultWorkspaceID = "ws_default"

type seedPage struct {
	id, parent, title, icon, cover, kind, data string
	doc                                        []any
}

func seedWelcomePage(ws *WorkspaceDB) error {
	// The first workspace's start page keeps its well-known id; later ones get
	// their own, so no two workspaces share a page id (the app caches pages by id).
	start := welcomePageID
	if ws.ID != defaultWorkspaceID {
		start = "pg_" + randomHex(8)
	}
	pages := welcomeLibraryWith(start)
	tx, err := ws.DB.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	now := nowString()
	positions := map[string]float64{}
	var rowIDs []string
	for _, p := range pages {
		if err := insertSeedPage(tx, p, positions, now); err != nil {
			return fmt.Errorf("seed welcome page %q: %w", p.title, err)
		}
		if p.data != "" && p.kind != KindDatabase {
			rowIDs = append(rowIDs, p.id)
		}
	}
	if err := refreshPropsText(tx, rowIDs...); err != nil {
		return fmt.Errorf("seed welcome rows: %w", err)
	}
	ui, _ := json.Marshal(UISettings{Tabs: []string{start}, ActiveTabID: start, ActivePageID: start})
	if _, err := tx.Exec(`INSERT INTO workspace_settings(key,value) VALUES('ui',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, string(ui)); err != nil {
		return err
	}
	if _, err := tx.Exec(`INSERT INTO recent(page_id,opened_at) VALUES(?,?)`, start, now); err != nil {
		return err
	}
	return tx.Commit()
}

func insertSeedPage(tx *sql.Tx, p seedPage, positions map[string]float64, now string) error {
	doc := emptyDocument()
	if len(p.doc) > 0 {
		b, err := json.Marshal(p.doc)
		if err != nil {
			return err
		}
		doc = string(b)
	}
	analysis, err := blocknote.Analyze(doc)
	if err != nil {
		return err
	}
	kind := p.kind
	if kind == "" {
		kind = KindPage
	}
	positions[p.parent] += 1024
	if _, err := tx.Exec(`INSERT INTO pages(id,parent_id,title,icon,cover,position,doc_json,text_content,revision,created_at,updated_at,kind,data) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		p.id, p.parent, p.title, p.icon, p.cover, positions[p.parent], doc, analysis.Text, 1, now, now, kind, p.data); err != nil {
		return err
	}
	return indexLinks(tx, p.id, doc, now)
}

// welcomeLibrary lists the seeded items parents first, in sidebar order.
func welcomeLibrary() []seedPage { return welcomeLibraryWith(welcomePageID) }

// welcomeLibraryWith is the welcome library with its start page at id start.
func welcomeLibraryWith(start string) []seedPage {
	folder := "pg_" + randomHex(8)
	writing := "pg_" + randomHex(8)
	linking := "pg_" + randomHex(8)
	reading := "pg_" + randomHex(8)
	weekly := "pg_" + randomHex(8)
	keys := "pg_" + randomHex(8)
	ids := tourIDs{start: start, writing: writing, linking: linking, reading: reading, weekly: weekly, keys: keys}

	pages := []seedPage{
		{id: folder, title: "Welcome", icon: "👋", kind: KindFolder},
		{id: start, parent: folder, title: "Welcome to Noteral", icon: "🏡", cover: "image:mountain-lake", doc: startHereDoc(ids)},
		{id: writing, parent: folder, title: "Writing basics", icon: "✍️", cover: "gradient:apricot-silk", doc: writingDoc(ids)},
		{id: linking, parent: folder, title: "Linking ideas", icon: "🔗", cover: "gradient:sea-glass", doc: linkingDoc(ids)},
		{id: reading, parent: folder, title: "Reading list", icon: "📚", kind: KindDatabase, data: readingSchema()},
	}
	pages = append(pages, readingRows(reading, ids)...)
	pages = append(pages,
		seedPage{id: weekly, parent: folder, title: "Weekly plan", icon: "🗓️", cover: "image:lone-tree", doc: weeklyDoc(ids)},
		seedPage{id: keys, parent: folder, title: "Keyboard shortcuts", icon: "⌨️", doc: shortcutsDoc(ids)},
	)
	return pages
}

type tourIDs struct{ start, writing, linking, reading, weekly, keys string }

// --- block builders ---------------------------------------------------------

func inline(parts ...any) []any {
	out := make([]any, 0, len(parts))
	for _, p := range parts {
		switch v := p.(type) {
		case string:
			out = append(out, map[string]any{"type": "text", "text": v, "styles": map[string]any{}})
		case map[string]any:
			out = append(out, v)
		}
	}
	return out
}

func styled(text string, styles map[string]any) map[string]any {
	return map[string]any{"type": "text", "text": text, "styles": styles}
}

func bold(text string) map[string]any { return styled(text, map[string]any{"bold": true}) }

func pageLink(id string) map[string]any {
	return map[string]any{"type": "pageLink", "props": map[string]any{"pageId": id}}
}

func baseProps() map[string]any {
	return map[string]any{"textAlignment": "left", "backgroundColor": "default", "textColor": "default"}
}

func block(kind string, props map[string]any, content []any, children ...any) map[string]any {
	if props == nil {
		props = baseProps()
	}
	if children == nil {
		children = []any{}
	}
	return map[string]any{"id": blocknote.NewBlockID(), "type": kind, "props": props, "content": content, "children": children}
}

func paragraph(parts ...any) map[string]any { return block("paragraph", nil, inline(parts...)) }

func heading(level int, text string) map[string]any {
	p := baseProps()
	p["level"] = level
	p["isToggleable"] = false
	return block("heading", p, inline(text))
}

func bullet(parts ...any) map[string]any { return block("bulletListItem", nil, inline(parts...)) }

func numbered(parts ...any) map[string]any { return block("numberedListItem", nil, inline(parts...)) }

func todo(checked bool, parts ...any) map[string]any {
	p := baseProps()
	p["checked"] = checked
	return block("checkListItem", p, inline(parts...))
}

func toggle(text string, children ...any) map[string]any {
	return block("toggleListItem", nil, inline(text), children...)
}

func quote(parts ...any) map[string]any { return block("quote", nil, inline(parts...)) }

func callout(icon, tone string, parts ...any) map[string]any {
	return block("callout", map[string]any{"icon": icon, "tone": tone}, inline(parts...))
}

func divider() map[string]any {
	return map[string]any{"id": blocknote.NewBlockID(), "type": "divider", "props": map[string]any{}, "children": []any{}}
}

func codeBlock(language, code string) map[string]any {
	p := baseProps()
	p["language"] = language
	return block("codeBlock", p, inline(code))
}

// table builds a table whose first row is a header.
func table(rows ...[]string) map[string]any {
	out := make([]any, 0, len(rows))
	for i, row := range rows {
		cells := make([]any, 0, len(row))
		for _, cell := range row {
			if i == 0 {
				cells = append(cells, inline(bold(cell)))
			} else {
				cells = append(cells, inline(cell))
			}
		}
		out = append(out, map[string]any{"cells": cells})
	}
	return map[string]any{
		"id": blocknote.NewBlockID(), "type": "table", "props": map[string]any{"textColor": "default"},
		"content":  map[string]any{"type": "tableContent", "headerRows": 1, "rows": out},
		"children": []any{},
	}
}

func nextLink(label, id string) map[string]any {
	return paragraph(styled(label+" ", map[string]any{"textColor": "gray"}), pageLink(id))
}

// --- pages ------------------------------------------------------------------

func startHereDoc(ids tourIDs) []any {
	return []any{
		paragraph("Noteral is a calm place for your notes, plans and ideas. This folder is a short, hands-on tour: every page in it is a real page, so click around, type, tick boxes and change anything you like."),
		heading(2, "Take the tour"),
		bullet(pageLink(ids.writing), " — blocks, formatting and the / menu"),
		bullet(pageLink(ids.linking), " — links, backlinks, tags and the graph"),
		bullet(pageLink(ids.reading), " — a database you can view as a table, a board or a gallery"),
		bullet(pageLink(ids.weekly), " — an everyday page with to-dos to tick off"),
		bullet(pageLink(ids.keys), " — the keys worth learning first"),
		heading(2, "Try these first"),
		todo(false, "Press ", bold("Ctrl/⌘ K"), ", type “shortcuts” and press Enter"),
		todo(false, "Press ", bold("Ctrl/⌘ N"), " to make a page of your own"),
		todo(false, "Press ", bold("Ctrl/⌘ Shift D"), " to open today's note"),
		heading(2, "More to explore"),
		bullet(bold("Assistant"), " — press Ctrl/⌘ J to ask about a page, summarize it or rewrite a passage."),
		bullet(bold("Browser"), " — the globe on the left opens web pages in a tab next to your notes."),
		bullet(bold("Plugins"), " — the puzzle piece adds extra features, made by the community."),
		bullet(bold("Settings"), " — the gear changes the theme, colors, fonts and shortcuts."),
		callout("🔒", "green", bold("Your notes stay yours. "), "Everything is kept on this computer, with no account to create. Nothing leaves it unless you choose to, for example by asking the assistant. Noteral saves as you type."),
		paragraph(styled("Done with the tour? Delete the Welcome folder from the sidebar, or keep it around as a reference.", map[string]any{"textColor": "gray"})),
	}
}

func writingDoc(ids tourIDs) []any {
	return []any{
		paragraph("Everything on a page is a ", bold("block"), ": a paragraph, a heading, a list, a picture. Type ", bold("/"), " on an empty line to choose one, or just start typing."),
		callout("💡", "yellow", "Hover over any block and drag the handle on its left to move it. Click the handle for more options, like color and delete."),
		heading(2, "Make text stand out"),
		paragraph("Select some text to make it ",
			bold("bold"), ", ",
			styled("italic", map[string]any{"italic": true}), ", ",
			styled("underlined", map[string]any{"underline": true}), ", ",
			styled("struck through", map[string]any{"strike": true}), ", ",
			styled("highlighted", map[string]any{"backgroundColor": "yellow"}), " or ",
			styled("colored", map[string]any{"textColor": "blue"}), ". You can also write ",
			styled("inline code", map[string]any{"code": true}), "."),
		heading(2, "Lists"),
		bullet("Start a line with ", bold("-"), " for a bullet list"),
		bullet("Press Tab to indent and Shift+Tab to come back"),
		numbered("Start a line with ", bold("1."), " for steps"),
		numbered("They number themselves"),
		numbered("Even when you move them around"),
		todo(true, "Type ", bold("[]"), " for a to-do like this one"),
		todo(false, "Tick me off"),
		toggle("Toggles hide details until you need them — click the arrow",
			paragraph("Here they are. Toggles are good for answers, long notes and anything you only need now and then.")),
		heading(2, "Callouts and quotes"),
		callout("✅", "green", "Callouts are good for tips, warnings and summaries. Click the icon to change it and the color."),
		callout("⚠️", "orange", "This one is a warning. Try changing it to something friendlier."),
		quote("The faintest ink is better than the best memory."),
		heading(2, "Tables"),
		table(
			[]string{"Idea", "Effort", "Excitement"},
			[]string{"Start a journal", "Low", "★★★"},
			[]string{"Plan a weekend trip", "Medium", "★★★★"},
			[]string{"Learn to bake bread", "High", "★★★★★"},
		),
		heading(2, "Code"),
		paragraph("Code blocks keep their spacing and color the syntax. Pick the language in the block's corner."),
		codeBlock("javascript", "function greet(name) {\n  return `Hello, ${name}!`;\n}"),
		divider(),
		nextLink("Next:", ids.linking),
	}
}

func linkingDoc(ids tourIDs) []any {
	return []any{
		paragraph("Notes get more useful when they point to each other. A link takes one click to follow, and the page on the other end remembers it."),
		heading(2, "Link to a page"),
		paragraph("Type ", bold("@"), " or ", bold("[["), " and start typing a page name, then press Enter. Like this one: ", pageLink(ids.writing), "."),
		paragraph("If the page doesn't exist yet, pick “New page” in the same menu to create it and link it in one go."),
		heading(2, "See what links here"),
		paragraph("Every page keeps a list of the pages that link to it, its ", bold("backlinks"), ". Press ", bold("Ctrl/⌘ Shift B"), " to open the side panel and look at the links tab: ", pageLink(ids.start), " links here."),
		heading(2, "Tag related notes"),
		paragraph("Type ", bold("#"), " and a word to tag a page, like #ideas or #reading. Run “Open tags” from Ctrl/⌘ K to see every tag and the pages that use it."),
		heading(2, "See the big picture"),
		paragraph("The graph view, the connected dots on the left, draws your pages and the links between them. The pages in this folder already make a small one."),
		callout("🧭", "blue", "A good habit: when you mention a person, project or topic that has its own page, link it. Months from now, the links are how you find your way back."),
		divider(),
		nextLink("Next:", ids.reading),
	}
}

func weeklyDoc(ids tourIDs) []any {
	return []any{
		paragraph("An example of an everyday page. Copy the idea, or turn it into a template of your own."),
		heading(2, "This week"),
		todo(true, "Look through the Welcome folder"),
		todo(false, "Write down three things I want to get done"),
		todo(false, "Finish the book I'm reading — see ", pageLink(ids.reading)),
		todo(false, "Call a friend I haven't talked to in a while"),
		heading(2, "Ideas"),
		bullet("Try a ten-minute walk after lunch"),
		bullet("Keep a list of films people recommend #ideas"),
		heading(2, "Notes"),
		paragraph("Anything that doesn't fit above goes here. Open today's note with ", bold("Ctrl/⌘ Shift D"), " for thoughts that belong to a single day."),
		divider(),
		nextLink("Next:", ids.keys),
	}
}

func shortcutsDoc(ids tourIDs) []any {
	return []any{
		paragraph("A few keys make Noteral much faster. On a Mac use ⌘, elsewhere use Ctrl. You can change any of them in Settings → Shortcuts."),
		heading(2, "Get around"),
		table(
			[]string{"Do this", "Press"},
			[]string{"Find a page or run a command", "Ctrl/⌘ K"},
			[]string{"New page", "Ctrl/⌘ N"},
			[]string{"Today's note", "Ctrl/⌘ Shift D"},
			[]string{"Quick capture to today's note", "Ctrl/⌘ Shift A"},
			[]string{"New tab / close tab", "Ctrl/⌘ T / Ctrl/⌘ W"},
			[]string{"Reopen a closed tab", "Ctrl/⌘ Shift T"},
			[]string{"Split right", "Ctrl/⌘ \\"},
			[]string{"Show or hide the sidebar (when not typing)", "Ctrl/⌘ B"},
			[]string{"Show or hide the side panel", "Ctrl/⌘ Shift B"},
			[]string{"Focus mode", "Ctrl/⌘ ."},
			[]string{"Assistant", "Ctrl/⌘ J"},
		),
		heading(2, "While writing"),
		table(
			[]string{"Do this", "Press"},
			[]string{"Choose a block", "/"},
			[]string{"Link a page", "@ or [["},
			[]string{"Add a tag", "#"},
			[]string{"Bold / italic / underline", "Ctrl/⌘ B / I / U"},
			[]string{"Find and replace in every page", "Ctrl/⌘ Shift F"},
		),
		divider(),
		nextLink("Back to", ids.start),
	}
}

// --- the reading list database ---------------------------------------------

const (
	propStatus = "prop_status"
	propAuthor = "prop_author"
	propGenre  = "prop_genre"
	propRating = "prop_rating"
	propDone   = "prop_finished"
)

func readingSchema() string {
	opt := func(id, name, color string) map[string]any {
		return map[string]any{"id": id, "name": name, "color": color}
	}
	status := []any{
		map[string]any{"id": "opt_want", "name": "Want to read", "color": "default", "group": "todo"},
		map[string]any{"id": "opt_reading", "name": "Reading", "color": "blue", "group": "inProgress"},
		map[string]any{"id": "opt_read", "name": "Finished", "color": "green", "group": "complete"},
	}
	view := func(id, name, kind string, extra map[string]any) map[string]any {
		v := map[string]any{"id": id, "name": name, "type": kind, "filters": []any{}, "sorts": []any{}, "hidden": []any{}, "order": []any{}, "widths": map[string]any{}}
		for k, val := range extra {
			v[k] = val
		}
		return v
	}
	schema := map[string]any{
		"version":   1,
		"titleName": "Title",
		"properties": []any{
			map[string]any{"id": propStatus, "name": "Status", "type": "status", "options": status},
			map[string]any{"id": propAuthor, "name": "Author", "type": "text"},
			map[string]any{"id": propGenre, "name": "Genre", "type": "multiSelect", "options": []any{
				opt("opt_fiction", "Fiction", "purple"),
				opt("opt_science", "Science", "blue"),
				opt("opt_design", "Design", "orange"),
				opt("opt_history", "History", "brown"),
				opt("opt_habits", "Self-improvement", "green"),
			}},
			map[string]any{"id": propRating, "name": "Rating", "type": "select", "options": []any{
				opt("opt_r5", "★★★★★", "yellow"),
				opt("opt_r4", "★★★★", "yellow"),
				opt("opt_r3", "★★★", "gray"),
			}},
			map[string]any{"id": propDone, "name": "Finished on", "type": "date"},
		},
		"views": []any{
			view("view_table", "All books", "table", nil),
			view("view_board", "By status", "board", map[string]any{"groupBy": propStatus, "hidden": []any{propRating, propDone}}),
			view("view_gallery", "Covers", "gallery", map[string]any{"cardPreview": "cover", "hidden": []any{propGenre, propRating, propDone}}),
		},
	}
	b, _ := json.Marshal(schema)
	return string(b)
}

func readingRows(database string, ids tourIDs) []seedPage {
	type book struct {
		title, author, status, rating, finished, cover string
		genres                                         []string
		notes                                          []any
	}
	books := []book{
		{title: "The Hobbit", author: "J. R. R. Tolkien", status: "opt_read", rating: "opt_r5", finished: "2026-10-12", cover: "image:forest-bridge", genres: []string{"opt_fiction"},
			notes: []any{
				paragraph("Each row in a database is a page too, so it can hold notes like these."),
				heading(3, "Favorite moments"),
				bullet("The riddles in the dark"),
				bullet("Arriving at Lake-town"),
				quote("In a hole in the ground there lived a hobbit."),
				nextLink("Back to", ids.reading),
			}},
		{title: "The Design of Everyday Things", author: "Don Norman", status: "opt_reading", cover: "gradient:golden-field", genres: []string{"opt_design"},
			notes: []any{
				paragraph("Reading a chapter every evening."),
				todo(true, "Chapter 1: The psychopathology of everyday things"),
				todo(false, "Chapter 2: The psychology of everyday actions"),
			}},
		{title: "A Brief History of Time", author: "Stephen Hawking", status: "opt_reading", cover: "gradient:midnight", genres: []string{"opt_science"}},
		{title: "Pride and Prejudice", author: "Jane Austen", status: "opt_read", rating: "opt_r4", finished: "2026-08-03", cover: "gradient:quiet-rose", genres: []string{"opt_fiction"}},
		{title: "Atomic Habits", author: "James Clear", status: "opt_want", cover: "gradient:sea-glass", genres: []string{"opt_habits"}},
		{title: "Sapiens", author: "Yuval Noah Harari", status: "opt_want", cover: "image:desert-sunset", genres: []string{"opt_history", "opt_science"}},
	}
	out := make([]seedPage, 0, len(books))
	for _, b := range books {
		values := map[string]any{propStatus: b.status, propAuthor: b.author, propGenre: b.genres}
		if b.rating != "" {
			values[propRating] = b.rating
		}
		if b.finished != "" {
			values[propDone] = map[string]any{"start": b.finished}
		}
		data, _ := json.Marshal(map[string]any{"values": values})
		out = append(out, seedPage{id: "pg_" + randomHex(8), parent: database, title: b.title, cover: b.cover, data: string(data), doc: b.notes})
	}
	return out
}
