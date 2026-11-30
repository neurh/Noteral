package store

import (
	"fmt"
	"strings"
)

const (
	snipStart = "\uE000"
	snipEnd   = "\uE001"
)

// Search queries the FTS5 index (see parseSearchQuery for the syntax). If FTS
// is unavailable at runtime it falls back to a bounded LIKE scan so search
// still works.
func (s *Store) Search(workspaceID, query string, limit int) ([]SearchHit, error) {
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return nil, err
	}
	if limit <= 0 || limit > 50 {
		limit = 20
	}
	q := parseSearchQuery(query)
	match := q.match()
	if match == "" && len(q.folders) == 0 {
		return []SearchHit{}, nil
	}
	out, err := s.searchIndex(ws, q, limit)
	if err == nil {
		return out, nil
	}
	if match == "" {
		return nil, err
	}
	return s.searchFallback(ws, q.plain(), limit)
}

// searchIndex runs a parsed query against pages_fts. With only in:Folder and
// no words it lists that folder's pages, most recently edited first.
func (s *Store) searchIndex(ws *WorkspaceDB, q searchQuery, limit int) ([]SearchHit, error) {
	var sql strings.Builder
	var args []any
	if len(q.folders) > 0 {
		marks := strings.TrimSuffix(strings.Repeat("?,", len(q.folders)), ",")
		sql.WriteString(`WITH RECURSIVE scope(id, depth) AS (
			SELECT id, 0 FROM pages WHERE deleted_at IS NULL AND lower(trim(title)) IN (` + marks + `)
			UNION SELECT p.id, s.depth+1 FROM pages p JOIN scope s ON p.parent_id = s.id
				WHERE p.deleted_at IS NULL AND s.depth < 64
		) `)
		for _, f := range q.folders {
			args = append(args, strings.ToLower(strings.TrimSpace(f)))
		}
	}
	match := q.match()
	if match != "" {
		sql.WriteString(`SELECT p.id,p.title,snippet(pages_fts,1,?,?,'…',24),p.updated_at,p.doc_json
			FROM pages_fts JOIN pages p ON p.seq=pages_fts.rowid
			WHERE pages_fts MATCH ? AND p.deleted_at IS NULL`)
		args = append(args, snipStart, snipEnd, match)
	} else {
		sql.WriteString(`SELECT p.id,p.title,substr(p.text_content,1,180),p.updated_at,''
			FROM pages p WHERE p.deleted_at IS NULL AND p.kind <> 'folder'`)
	}
	if len(q.folders) > 0 {
		sql.WriteString(` AND p.id IN (SELECT id FROM scope WHERE depth > 0)`)
	}
	if exclude := q.exclude(); exclude != "" {
		sql.WriteString(` AND p.seq NOT IN (SELECT rowid FROM pages_fts WHERE pages_fts MATCH ?)`)
		args = append(args, exclude)
	}
	if match != "" {
		sql.WriteString(` ORDER BY bm25(pages_fts,8.0,1.0), p.updated_at DESC LIMIT ?`)
	} else {
		sql.WriteString(` ORDER BY p.updated_at DESC LIMIT ?`)
	}
	args = append(args, limit)
	rows, err := ws.DB.Query(sql.String(), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []SearchHit{}
	for rows.Next() {
		var h SearchHit
		var doc string
		if err := rows.Scan(&h.PageID, &h.Title, &h.Snippet, &h.UpdatedAt, &doc); err != nil {
			return nil, err
		}
		h.BlockID = firstMatchingBlock(doc, q)
		out = append(out, h)
	}
	return out, rows.Err()
}

func (s *Store) searchFallback(ws *WorkspaceDB, query string, limit int) ([]SearchHit, error) {
	like := "%" + query + "%"
	rows, err := ws.DB.Query(`SELECT id,title,text_content,updated_at FROM pages
		WHERE deleted_at IS NULL AND (title LIKE ? COLLATE NOCASE OR text_content LIKE ? COLLATE NOCASE)
		ORDER BY updated_at DESC LIMIT ?`, like, like, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []SearchHit
	for rows.Next() {
		var id, title, text, updated string
		if err := rows.Scan(&id, &title, &text, &updated); err != nil {
			return nil, err
		}
		out = append(out, SearchHit{PageID: id, Title: title, Snippet: makeSnippet(text, query), UpdatedAt: updated})
	}
	if out == nil {
		out = []SearchHit{}
	}
	return out, rows.Err()
}

func makeSnippet(text, query string) string {
	if text == "" {
		return ""
	}
	lower := strings.ToLower(text)
	q := strings.ToLower(query)
	idx := strings.Index(lower, q)
	if idx < 0 {
		r := []rune(text)
		if len(r) > 180 {
			r = r[:180]
		}
		return string(r)
	}
	start := idx - 60
	if start < 0 {
		start = 0
	}
	end := idx + len(q) + 100
	if end > len(text) {
		end = len(text)
	}
	// Ensure rune boundaries.
	for start > 0 && !isRuneBoundary(text[start]) {
		start--
	}
	for end < len(text) && !isRuneBoundary(text[end]) {
		end++
	}
	pre := ""
	if start > 0 {
		pre = "…"
	}
	post := ""
	if end < len(text) {
		post = "…"
	}
	return pre + text[start:idx] + snipStart + text[idx:idx+len(q)] + snipEnd + text[idx+len(q):end] + post
}

func isRuneBoundary(b byte) bool { return b&0xC0 != 0x80 }

// SearchStatus is used by diagnostics/tests to confirm the index is usable.
func (s *Store) SearchStatus(workspaceID string) error {
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return err
	}
	var n int
	if err := ws.DB.QueryRow(`SELECT COUNT(*) FROM pages_fts`).Scan(&n); err != nil {
		return fmt.Errorf("full-text index unavailable: %w", err)
	}
	return nil
}
