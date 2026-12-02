package store

import (
	"database/sql"
	"errors"
	"fmt"

	"noteral/internal/blocknote"
)

// linksRescanKey marks a workspace whose page_links table was rebuilt after
// noteral://page/ links started counting as backlinks. Links are otherwise
// only recomputed when a page is saved, so older documents need one pass.
const linksRescanKey = "links_rescan_v2"

// rescanPageLinks rebuilds page_links from every live page once per
// workspace. It is a data fix, not a schema change, so it does not touch
// PRAGMA user_version (older builds would then refuse the workspace).
func rescanPageLinks(db *sql.DB) error {
	var done string
	err := db.QueryRow(`SELECT value FROM workspace_settings WHERE key=?`, linksRescanKey).Scan(&done)
	if err == nil {
		return nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	rows, err := tx.Query(`SELECT id, doc_json FROM pages WHERE deleted_at IS NULL`)
	if err != nil {
		return err
	}
	type pageDoc struct{ id, doc string }
	var pages []pageDoc
	for rows.Next() {
		var p pageDoc
		if err := rows.Scan(&p.id, &p.doc); err != nil {
			rows.Close()
			return err
		}
		pages = append(pages, p)
	}
	if err := rows.Close(); err != nil {
		return err
	}
	if err := rows.Err(); err != nil {
		return err
	}
	now := nowString()
	for _, p := range pages {
		analysis, err := blocknote.Analyze(p.doc)
		if err != nil {
			// A malformed document keeps whatever links it already had.
			continue
		}
		if _, err := tx.Exec(`DELETE FROM page_links WHERE source_page_id=?`, p.id); err != nil {
			return err
		}
		for _, target := range analysis.Backlinks {
			if target == p.id {
				continue
			}
			if _, err := tx.Exec(`INSERT OR IGNORE INTO page_links(source_page_id,target_page_id,created_at) VALUES(?,?,?)`, p.id, target, now); err != nil {
				return err
			}
		}
	}
	if _, err := tx.Exec(`INSERT INTO workspace_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, linksRescanKey, now); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("rescan page links: %w", err)
	}
	return nil
}
