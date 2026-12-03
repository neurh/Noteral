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
	if match == "" && len(q.folders) == 0 && len(q.tags) == 0 {
		return []SearchHit{}, nil
	}
	out, err := s.searchIndex(ws, q, limit)
	if err == nil {
		return out, nil
	}
	if match == "" {
		return nil, err
	}
	// The fallback is a plain LIKE scan for the words; it does not read tags.
	return s.searchFallback(ws, q.plain(), limit)
}

// searchIndex runs a parsed query against pages_fts. With only in:Folder or
// tag: and no words it lists the matching pages, most recently edited first.
// Tags are narrowed in SQL with a LIKE and then checked against each page's
// real tags (inline #tags outside code and links, plus a Tags property).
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
		sql.WriteString(`SELECT p.id,p.title,snippet(pages_fts,-1,?,?,'…',24),p.updated_at,p.doc_json,p.data
			FROM pages_fts JOIN pages p ON p.seq=pages_fts.rowid
			WHERE pages_fts MATCH ? AND p.deleted_at IS NULL`)
		args = append(args, snipStart, snipEnd, match)
	} else {
		sql.WriteString(`SELECT p.id,p.title,substr(p.text_content,1,180),p.updated_at,p.doc_json,p.data
			FROM pages p WHERE p.deleted_at IS NULL AND p.kind <> 'folder'`)
	}
	for _, tag := range q.tags {
		// LIKE folds ASCII case only, so a tag with other letters is narrowed
		// to pages with any # or a Tags property and checked below.
		docLike, dataLike := "%#"+tag+"%", "%"+tag+"%"
		if !isASCII(tag) {
			docLike, dataLike = "%#%", `%"tag%`
		}
		sql.WriteString(` AND (p.doc_json LIKE ? OR p.data LIKE ?)`)
		args = append(args, docLike, dataLike)
	}
	if len(q.folders) > 0 {
		sql.WriteString(` AND p.id IN (SELECT id FROM scope WHERE depth > 0)`)
	}
	if exclude := q.exclude(); exclude != "" {
		sql.WriteString(` AND p.seq NOT IN (SELECT rowid FROM pages_fts WHERE pages_fts MATCH ?)`)
		args = append(args, exclude)
	}
	if match != "" {
		sql.WriteString(` ORDER BY bm25(pages_fts,8.0,1.0,1.0), p.updated_at DESC LIMIT ?`)
	} else {
		sql.WriteString(` ORDER BY p.updated_at DESC LIMIT ?`)
	}
	tagged := len(q.tags) > 0 || len(q.notTags) > 0
	sqlLimit := limit
	if tagged {
		// Some rows the LIKE lets through carry no such tag; read more so the page still fills.
		sqlLimit = min(limit*5, searchTagScanCap)
	}
	args = append(args, sqlLimit)
	var titles map[string]string
	if tagged {
		var err error
		if titles, err = pageTitles(ws.DB); err != nil {
			return nil, err
		}
	}
	rows, err := ws.DB.Query(sql.String(), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []SearchHit{}
	for rows.Next() && len(out) < limit {
		var h SearchHit
		var doc, data string
		if err := rows.Scan(&h.PageID, &h.Title, &h.Snippet, &h.UpdatedAt, &doc, &data); err != nil {
			return nil, err
		}
		if tagged {
			if len(q.notTags) > 0 {
				if _, _, has := pageHasTag(doc, data, titles, q.notTags, false); has {
					continue
				}
			}
			if len(q.tags) > 0 {
				blockID, snippet, ok := pageHasTag(doc, data, titles, q.tags, true)
				if !ok {
					continue
				}
				if match == "" {
					// Only tags (and folders) asked for: open the page at the tag.
					h.BlockID = blockID
					if snippet != nil {
						h.Snippet = snippet.Before + snipStart + snippet.Match + snipEnd + snippet.After
					}
					out = append(out, h)
					continue
				}
			}
		}
		h.BlockID = firstMatchingBlock(doc, q)
		out = append(out, h)
	}
	return out, rows.Err()
}

// searchTagScanCap bounds the rows a tag search reads before filtering.
const searchTagScanCap = 250

// tagMatches reports whether a page's tag (any case) is want or nested under it.
func tagMatches(tag, want string) bool {
	tag = strings.ToLower(tag)
	return tag == want || strings.HasPrefix(tag, want+"/")
}

// pageHasTag reports whether a page carries the tags in want: every one of
// them when all is set, any one otherwise. A page's tags are its inline #tags
// (not in code or link text) and its Tags property. blockID and snippet are
// where the first inline tag in want sits, when one does.
func pageHasTag(doc, data string, titles map[string]string, want []string, all bool) (blockID string, snippet *MentionSnippet, ok bool) {
	found := make([]bool, len(want))
	mark := func(tag string) bool {
		hit := false
		for i, w := range want {
			if !found[i] && tagMatches(tag, w) {
				found[i] = true
				hit = true
			}
		}
		return hit
	}
	for _, name := range propertyTags(data) {
		mark(name)
	}
	done := func() bool {
		count := 0
		for _, f := range found {
			if f {
				count++
			}
		}
		return (all && count == len(want)) || (!all && count > 0)
	}
	// The walk goes on past a property match to find a block to open at.
	eachTagText(doc, titles, func(id string, text []rune, mask []bool) {
		if snippet != nil && done() {
			return
		}
		for _, span := range findTags(text, mask) {
			tag := string(text[span.start+1 : span.end])
			matched := false
			for _, w := range want {
				if tagMatches(tag, w) {
					matched = true
				}
			}
			mark(tag)
			if matched && snippet == nil {
				cut := cutSnippet(id, text, span)
				snippet = &cut
				blockID = id
			}
		}
	})
	return blockID, snippet, done()
}

func isASCII(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] >= 0x80 {
			return false
		}
	}
	return true
}

func (s *Store) searchFallback(ws *WorkspaceDB, query string, limit int) ([]SearchHit, error) {
	like := "%" + query + "%"
	rows, err := ws.DB.Query(`SELECT id,title,text_content,props_text,updated_at FROM pages
		WHERE deleted_at IS NULL AND (title LIKE ? COLLATE NOCASE OR text_content LIKE ? COLLATE NOCASE OR props_text LIKE ? COLLATE NOCASE)
		ORDER BY updated_at DESC LIMIT ?`, like, like, like, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []SearchHit
	for rows.Next() {
		var id, title, text, props, updated string
		if err := rows.Scan(&id, &title, &text, &props, &updated); err != nil {
			return nil, err
		}
		if !strings.Contains(strings.ToLower(text), strings.ToLower(query)) && strings.Contains(strings.ToLower(props), strings.ToLower(query)) {
			text = props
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
