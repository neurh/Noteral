package store

import (
	"database/sql"
	"encoding/json"
	"strings"
)

// propsTextTypes are the database property types whose values are indexed for
// search. Relations, rollups, formulas and buttons are computed or point at
// other pages; checkboxes, timestamps and plugin types have no useful words.
// Images and files are found by their file names.
var propsTextTypes = map[string]bool{
	"text": true, "url": true, "email": true, "phone": true, "number": true,
	"select": true, "status": true, "multiSelect": true, "date": true,
	"images": true, "files": true,
}

// rowPropsText is the searchable text of a database row's property values,
// joined with " · " in schema order. Option ids become option names.
func rowPropsText(schemaJSON, rowData string) string {
	return rowPropsTextParsed(parseIndexSchema(schemaJSON), rowData)
}

// parseIndexSchema parses a database schema and keeps only the properties
// whose values are indexed for search. An empty or invalid schema has none.
func parseIndexSchema(schemaJSON string) []dbProperty {
	if schemaJSON == "" {
		return nil
	}
	var schema dbSchema
	if json.Unmarshal([]byte(schemaJSON), &schema) != nil {
		return nil
	}
	props := make([]dbProperty, 0, len(schema.Properties))
	for _, p := range schema.Properties {
		if propsTextTypes[p.Type] {
			props = append(props, p)
		}
	}
	return props
}

// rowPropsTextParsed is rowPropsText for a schema already parsed by
// parseIndexSchema.
func rowPropsTextParsed(props []dbProperty, rowData string) string {
	if len(props) == 0 || rowData == "" {
		return ""
	}
	var row dbRow
	if json.Unmarshal([]byte(rowData), &row) != nil || len(row.Values) == 0 {
		return ""
	}
	var parts []string
	for _, p := range props {
		v, ok := row.Values[p.ID]
		if !ok {
			continue
		}
		if s := strings.TrimSpace(formatDBValue(p, v, PageMeta{}, nil)); s != "" {
			parts = append(parts, s)
		}
	}
	return strings.Join(parts, " · ")
}

// indexFingerprint is everything in a database schema that the search index
// depends on: the indexed properties in order, with their ids, types and
// options (formatDBValue turns option ids into names). Two schemas with the
// same fingerprint index every row the same way, so view changes such as
// column widths, filters and sorts need no re-index.
func indexFingerprint(schemaJSON string) string {
	type indexedProperty struct {
		ID      string     `json:"id"`
		Type    string     `json:"type"`
		Options []dbOption `json:"options"`
	}
	props := parseIndexSchema(schemaJSON)
	out := make([]indexedProperty, len(props))
	for i, p := range props {
		out[i] = indexedProperty{ID: p.ID, Type: p.Type, Options: p.Options}
	}
	raw, _ := json.Marshal(out)
	return string(raw)
}

type sqlRunner interface {
	Exec(query string, args ...any) (sql.Result, error)
	Query(query string, args ...any) (*sql.Rows, error)
	QueryRow(query string, args ...any) *sql.Row
	Prepare(query string) (*sql.Stmt, error)
}

// refreshPropsText recomputes props_text for the given pages from their parent
// database's schema. Pages that are not database rows get an empty value, so a
// row moved out of a database stops matching its old properties.
func refreshPropsText(db sqlRunner, ids ...string) error {
	// Parsed once per parent, however many of its rows are refreshed.
	schemas := map[string][]dbProperty{}
	for _, id := range ids {
		var parentID, data, current string
		err := db.QueryRow(`SELECT parent_id,data,props_text FROM pages WHERE id=?`, id).Scan(&parentID, &data, &current)
		if err == sql.ErrNoRows {
			continue
		}
		if err != nil {
			return err
		}
		schema, seen := schemas[parentID]
		if !seen {
			if parentID != "" {
				var kind, parentData string
				err := db.QueryRow(`SELECT kind,data FROM pages WHERE id=?`, parentID).Scan(&kind, &parentData)
				if err != nil && err != sql.ErrNoRows {
					return err
				}
				if kind == KindDatabase {
					schema = parseIndexSchema(parentData)
				}
			}
			schemas[parentID] = schema
		}
		text := rowPropsTextParsed(schema, data)
		if text == current {
			continue
		}
		if _, err := db.Exec(`UPDATE pages SET props_text=? WHERE id=?`, text, id); err != nil {
			return err
		}
	}
	return nil
}

// refreshDatabaseRows re-indexes every row of a database, after its schema
// changed (an option renamed, a property removed or retyped). The rows are
// read in one query and only rows whose text changes are written.
func refreshDatabaseRows(db sqlRunner, databaseID string) error {
	var kind, schemaJSON string
	err := db.QueryRow(`SELECT kind,data FROM pages WHERE id=?`, databaseID).Scan(&kind, &schemaJSON)
	if err != nil && err != sql.ErrNoRows {
		return err
	}
	var props []dbProperty
	if kind == KindDatabase {
		props = parseIndexSchema(schemaJSON)
	}
	rows, err := db.Query(`SELECT id,data,COALESCE(props_text,'') FROM pages WHERE parent_id=?`, databaseID)
	if err != nil {
		return err
	}
	type change struct{ id, text string }
	var changes []change
	for rows.Next() {
		var id, data, current string
		if err := rows.Scan(&id, &data, &current); err != nil {
			rows.Close()
			return err
		}
		if text := rowPropsTextParsed(props, data); text != current {
			changes = append(changes, change{id, text})
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	if len(changes) == 0 {
		return nil
	}
	stmt, err := db.Prepare(`UPDATE pages SET props_text=? WHERE id=?`)
	if err != nil {
		return err
	}
	defer stmt.Close()
	for _, c := range changes {
		if _, err := stmt.Exec(c.text, c.id); err != nil {
			return err
		}
	}
	return nil
}

// refreshAfterDataChange re-indexes a page whose data changed: the page itself
// when it is a database row, and all of its rows when it is a database.
func refreshAfterDataChange(db sqlRunner, pageID string) error {
	return refreshAfterDataChangeFrom(db, pageID, "", false)
}

// refreshAfterDataChangeFrom is refreshAfterDataChange when the page's data
// before the change is known. A database whose indexed properties did not
// change (only its views, widths, filters or sorts did) keeps its row index.
func refreshAfterDataChangeFrom(db sqlRunner, pageID, oldData string, knownOld bool) error {
	if err := refreshPropsText(db, pageID); err != nil {
		return err
	}
	var kind, data string
	err := db.QueryRow(`SELECT kind,data FROM pages WHERE id=?`, pageID).Scan(&kind, &data)
	if err == sql.ErrNoRows {
		return nil
	}
	if err != nil {
		return err
	}
	if kind != KindDatabase {
		return nil
	}
	if knownOld && indexFingerprint(oldData) == indexFingerprint(data) {
		return nil
	}
	return refreshDatabaseRows(db, pageID)
}
