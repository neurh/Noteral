package store

import (
	"path/filepath"
	"strings"
	"testing"
)

const propsTestSchema = `{"titleName":"Name","properties":[
	{"id":"co","name":"Company","type":"text"},
	{"id":"st","name":"Stage","type":"status","options":[{"id":"s1","name":"In progress"},{"id":"s2","name":"Done"}]},
	{"id":"tg","name":"Labels","type":"multiSelect","options":[{"id":"t1","name":"Priority"}]},
	{"id":"am","name":"Amount","type":"number"},
	{"id":"ok","name":"Paid","type":"checkbox"},
	{"id":"rel","name":"Related","type":"relation"}
]}`

func searchIDs(t *testing.T, st *Store, query string) map[string]string {
	t.Helper()
	hits, err := st.Search("ws_default", query, 20)
	if err != nil {
		t.Fatalf("search %q: %v", query, err)
	}
	out := map[string]string{}
	for _, h := range hits {
		out[h.PageID] = h.Snippet
	}
	return out
}

func TestRowPropsText(t *testing.T) {
	got := rowPropsText(propsTestSchema, `{"values":{"co":"Acme Ltd","st":"s1","tg":["t1","gone"],"am":1250.5,"ok":true,"rel":["pg_x"],"zz":"orphan"}}`)
	if got != "Acme Ltd · In progress · Priority · 1250.5" {
		t.Fatalf("rowPropsText = %q", got)
	}
	if rowPropsText("", `{"values":{"co":"x"}}`) != "" || rowPropsText(propsTestSchema, "") != "" || rowPropsText("nope", `{}`) != "" {
		t.Fatal("empty or invalid input should give no text")
	}
}

func TestSearchFindsDatabaseProperties(t *testing.T) {
	st, _ := openTestStore(t)
	db, err := st.CreateItem("ws_default", "", KindDatabase, "Deals", propsTestSchema)
	if err != nil {
		t.Fatal(err)
	}
	row, err := st.CreateItem("ws_default", db.ID, KindPage, "First deal", `{"values":{"co":"Acme Ltd","st":"s1"}}`)
	if err != nil {
		t.Fatal(err)
	}
	batch, err := st.CreateItems("ws_default", db.ID, KindPage, []NewItem{{Title: "Second deal", Data: `{"values":{"tg":["t1"]}}`}})
	if err != nil {
		t.Fatal(err)
	}
	// A page outside a database with the same data shape is not indexed.
	loose, err := st.CreateItem("ws_default", "", KindPage, "Loose", `{"values":{"co":"Acme Ltd"}}`)
	if err != nil {
		t.Fatal(err)
	}

	hits := searchIDs(t, st, "Acme")
	if _, ok := hits[row.ID]; !ok {
		t.Fatalf("Acme did not find the row: %#v", hits)
	}
	if _, ok := hits[loose.ID]; ok {
		t.Fatal("a page outside a database matched its data")
	}
	if !strings.Contains(hits[row.ID], snipStart+"Acme"+snipEnd) {
		t.Fatalf("snippet does not mark the property match: %q", hits[row.ID])
	}
	if _, ok := searchIDs(t, st, "progress")[row.ID]; !ok {
		t.Fatal("status option name was not searchable")
	}
	if _, ok := searchIDs(t, st, "priority")[batch[0].ID]; !ok {
		t.Fatal("a row created in a batch was not indexed")
	}

	// Editing the row's values re-indexes it.
	if _, err := st.SetPageData("ws_default", row.ID, `{"values":{"co":"Globex","st":"s2"}}`); err != nil {
		t.Fatal(err)
	}
	if _, ok := searchIDs(t, st, "Acme")[row.ID]; ok {
		t.Fatal("old value still matches after an edit")
	}
	if _, ok := searchIDs(t, st, "Globex")[row.ID]; !ok {
		t.Fatal("new value is not searchable")
	}

	// Renaming an option in the schema re-indexes the database's rows.
	renamed := strings.Replace(propsTestSchema, `"name":"Done"`, `"name":"Shipped"`, 1)
	if _, err := st.SetPageData("ws_default", db.ID, renamed); err != nil {
		t.Fatal(err)
	}
	if _, ok := searchIDs(t, st, "shipped")[row.ID]; !ok {
		t.Fatal("renamed option did not re-index the row")
	}

	// A duplicated row carries its values; a row moved out of the database does not.
	copyID, err := st.DuplicatePage("ws_default", row.ID)
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := searchIDs(t, st, "Globex")[copyID]; !ok {
		t.Fatal("duplicated row was not indexed")
	}
	if _, err := st.MovePage("ws_default", copyID, "", ""); err != nil {
		t.Fatal(err)
	}
	if _, ok := searchIDs(t, st, "Globex")[copyID]; ok {
		t.Fatal("a row moved out of its database still matches its old properties")
	}

	// The LIKE fallback sees property text too.
	ws, err := st.workspace("ws_default")
	if err != nil {
		t.Fatal(err)
	}
	fallback, err := st.searchFallback(ws, "globex", 20)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, h := range fallback {
		if h.PageID == row.ID && strings.Contains(h.Snippet, "Globex") {
			found = true
		}
	}
	if !found {
		t.Fatalf("fallback search missed the property: %#v", fallback)
	}
}

func TestWorkspaceMigrationIndexesProperties(t *testing.T) {
	db, err := openDB(filepath.Join(t.TempDir(), "workspace.db"))
	if err != nil {
		t.Fatalf("open workspace db: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	// The version 3 layout: pages without props_text, a two-column index.
	for _, stmt := range []string{
		`CREATE TABLE pages (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
			parent_id TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '', icon TEXT NOT NULL DEFAULT '',
			cover TEXT NOT NULL DEFAULT '', position REAL NOT NULL DEFAULT 0, doc_json TEXT NOT NULL DEFAULT '[]',
			text_content TEXT NOT NULL DEFAULT '', revision INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL, deleted_at TEXT, kind TEXT NOT NULL DEFAULT 'page', data TEXT NOT NULL DEFAULT '')`,
		`CREATE VIRTUAL TABLE pages_fts USING fts5(title, text_content, content='pages', content_rowid='seq', tokenize='unicode61 remove_diacritics 2')`,
		`CREATE TRIGGER pages_ai AFTER INSERT ON pages BEGIN
			INSERT INTO pages_fts(rowid,title,text_content) VALUES(new.seq,new.title,new.text_content);
		END`,
		`CREATE TRIGGER pages_au AFTER UPDATE OF title,text_content ON pages BEGIN
			INSERT INTO pages_fts(pages_fts,rowid,title,text_content) VALUES('delete',old.seq,old.title,old.text_content);
			INSERT INTO pages_fts(rowid,title,text_content) VALUES(new.seq,new.title,new.text_content);
		END`,
		`INSERT INTO pages(id,title,text_content,created_at,updated_at,kind,data) VALUES('pg_db','Deals','','t','t','database','` + strings.ReplaceAll(propsTestSchema, "'", "''") + `')`,
		`INSERT INTO pages(id,parent_id,title,text_content,created_at,updated_at,data) VALUES('pg_row','pg_db','Deal','','t','t','{"values":{"co":"Initech"}}')`,
		`INSERT INTO pages(id,title,text_content,created_at,updated_at) VALUES('pg_note','Notes','meeting about lunch','t','t')`,
		`PRAGMA user_version = 3`,
	} {
		if _, err := db.Exec(stmt); err != nil {
			t.Fatalf("set up version 3: %v\n%s", err, stmt)
		}
	}
	if err := migrateWorkspace(db); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	var version int
	if err := db.QueryRow(`PRAGMA user_version`).Scan(&version); err != nil || version != workspaceSchemaVersion {
		t.Fatalf("schema version = %d, %v", version, err)
	}
	var props string
	if err := db.QueryRow(`SELECT props_text FROM pages WHERE id='pg_row'`).Scan(&props); err != nil || props != "Initech" {
		t.Fatalf("backfilled props_text = %q, %v", props, err)
	}
	match := func(q string) string {
		var id string
		err := db.QueryRow(`SELECT p.id FROM pages_fts JOIN pages p ON p.seq=pages_fts.rowid WHERE pages_fts MATCH ?`, q).Scan(&id)
		if err != nil {
			t.Fatalf("match %q: %v", q, err)
		}
		return id
	}
	if match("initech") != "pg_row" {
		t.Fatal("migrated index misses property text")
	}
	if match("lunch") != "pg_note" {
		t.Fatal("rebuilt index lost body text")
	}
	// The new triggers keep the index in step.
	if _, err := db.Exec(`UPDATE pages SET props_text='Umbrella' WHERE id='pg_row'`); err != nil {
		t.Fatal(err)
	}
	if match("umbrella") != "pg_row" {
		t.Fatal("update trigger does not index props_text")
	}
	if err := migrateWorkspace(db); err != nil {
		t.Fatalf("second migrate run: %v", err)
	}
}

func TestSetPageDataReindexesRowsOnlyWhenIndexedSchemaChanges(t *testing.T) {
	st, _ := openTestStore(t)
	st.waitStartupBackup()
	db, err := st.CreateItem("ws_default", "", KindDatabase, "Deals", propsTestSchema)
	if err != nil {
		t.Fatal(err)
	}
	row, err := st.CreateItem("ws_default", db.ID, KindPage, "First deal", `{"values":{"co":"Acme Ltd","st":"s1"}}`)
	if err != nil {
		t.Fatal(err)
	}
	ws, err := st.workspace("ws_default")
	if err != nil {
		t.Fatal(err)
	}
	propsText := func() string {
		t.Helper()
		var text string
		if err := ws.DB.QueryRow(`SELECT props_text FROM pages WHERE id=?`, row.ID).Scan(&text); err != nil {
			t.Fatal(err)
		}
		return text
	}
	if got := propsText(); got != "Acme Ltd · In progress" {
		t.Fatalf("props_text = %q", got)
	}
	// Mark the row so a re-index would be visible.
	if _, err := ws.DB.Exec(`UPDATE pages SET props_text='stale marker' WHERE id=?`, row.ID); err != nil {
		t.Fatal(err)
	}
	schema := propsTestSchema[:len(propsTestSchema)-1]
	for _, tweak := range []string{
		`,"views":[{"id":"v1","type":"table","widths":{"co":180}}]}`,
		`,"views":[{"id":"v1","type":"table","filters":[{"property":"st","op":"is","value":"s2"}],"sorts":[{"property":"am"}]}]}`,
		`,"titleName":"Deal"}`,
	} {
		if _, err := st.SetPageData("ws_default", db.ID, schema+tweak); err != nil {
			t.Fatal(err)
		}
		if got := propsText(); got != "stale marker" {
			t.Fatalf("view change %s re-indexed the rows: %q", tweak, got)
		}
	}
	// Renaming a property is not indexed either: only values and option names are.
	renamed := strings.Replace(propsTestSchema, `"name":"Company"`, `"name":"Client"`, 1)
	if _, err := st.SetPageData("ws_default", db.ID, renamed); err != nil {
		t.Fatal(err)
	}
	if got := propsText(); got != "stale marker" {
		t.Fatalf("property rename re-indexed the rows: %q", got)
	}
	// Renaming an option changes what rows read as, so they are re-indexed.
	optionRenamed := strings.Replace(renamed, `"name":"In progress"`, `"name":"Negotiating"`, 1)
	if _, err := st.SetPageData("ws_default", db.ID, optionRenamed); err != nil {
		t.Fatal(err)
	}
	if got := propsText(); got != "Acme Ltd · Negotiating" {
		t.Fatalf("option rename: props_text = %q", got)
	}
	if hits := searchIDs(t, st, "Negotiating"); hits[row.ID] == "" {
		t.Fatalf("search after option rename missed the row: %v", hits)
	}
	// Retyping a property re-indexes too.
	retyped := strings.Replace(optionRenamed, `{"id":"co","name":"Client","type":"text"}`, `{"id":"co","name":"Client","type":"checkbox"}`, 1)
	if _, err := st.SetPageData("ws_default", db.ID, retyped); err != nil {
		t.Fatal(err)
	}
	if got := propsText(); got != "Negotiating" {
		t.Fatalf("retype: props_text = %q", got)
	}
	// A row's own data change is still indexed right away.
	if _, err := st.SetPageData("ws_default", row.ID, `{"values":{"st":"s2"}}`); err != nil {
		t.Fatal(err)
	}
	if got := propsText(); got != "Done" {
		t.Fatalf("row change: props_text = %q", got)
	}
}

func TestIndexFingerprint(t *testing.T) {
	base := indexFingerprint(propsTestSchema)
	if base == indexFingerprint("") || base == indexFingerprint("not json") {
		t.Fatal("an indexed schema must differ from an empty one")
	}
	withView := propsTestSchema[:len(propsTestSchema)-1] + `,"views":[{"widths":{"co":90}}]}`
	if indexFingerprint(withView) != base {
		t.Fatal("views must not change the fingerprint")
	}
	// Changes to non-indexed properties (checkbox, relation) don't matter.
	if indexFingerprint(strings.Replace(propsTestSchema, `"name":"Paid"`, `"name":"Settled"`, 1)) != base {
		t.Fatal("renaming a property must not change the fingerprint")
	}
	if indexFingerprint(strings.Replace(propsTestSchema, `"name":"Priority"`, `"name":"Urgent"`, 1)) == base {
		t.Fatal("renaming an option must change the fingerprint")
	}
}
