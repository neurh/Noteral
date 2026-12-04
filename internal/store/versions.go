package store

import (
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"noteral/internal/blocknote"
)

// Page history.
//
// Autosave writes every few hundred milliseconds, so without snapshots an
// accidental select-all-delete or a bad AI rewrite is permanent once the
// editor's undo stack is gone. SavePage therefore keeps the body it is about to
// replace whenever editing resumes after a pause (versionInterval since the last
// snapshot) and whenever a save removes most of the text. Restoring a version
// snapshots the current body first, so a restore can itself be undone.
//
// The table is created with IF NOT EXISTS on every open instead of through a
// schema bump: an older build ignores it and can still open the workspace.

const (
	// versionInterval is the minimum gap between ordinary snapshots of one page.
	versionInterval = 10 * time.Minute
	// maxVersionsPerPage bounds history growth; the oldest snapshots go first.
	maxVersionsPerPage = 50
	// A save that keeps less than half of at least this much text is snapshotted
	// regardless of the interval.
	bigDeletionMinChars = 200
)

// Snapshot reasons, shown in the history list.
const (
	VersionReasonAuto     = "auto"
	VersionReasonDeletion = "deletion"
	VersionReasonRestore  = "restore"
	// VersionReasonConflict is the other writer's body, replaced when the user
	// kept their own version of a conflicting edit.
	VersionReasonConflict = "conflict"
	// VersionReasonConflictMine is the user's own body, kept when they chose the
	// other writer's version of a conflicting edit.
	VersionReasonConflictMine = "conflict-mine"
)

// PageVersion describes one saved snapshot (without its body).
type PageVersion struct {
	ID        int64  `json:"id"`
	PageID    string `json:"pageId"`
	Revision  int64  `json:"revision"`
	Title     string `json:"title"`
	SavedAt   string `json:"savedAt"`
	CreatedAt string `json:"createdAt"`
	WordCount int    `json:"wordCount"`
	Reason    string `json:"reason"`
}

// PageVersionDocument is a snapshot with its body, for previewing.
type PageVersionDocument struct {
	PageVersion
	DocJSON  string `json:"docJson"`
	Markdown string `json:"markdown"`
	// CurrentMarkdown is the page as it is now, rendered the same way, so the
	// history view can show what changed since this version.
	CurrentMarkdown string `json:"currentMarkdown"`
}

func ensureVersionTables(db *sql.DB) error {
	for _, stmt := range []string{
		`CREATE TABLE IF NOT EXISTS page_versions (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			page_id TEXT NOT NULL,
			revision INTEGER NOT NULL,
			title TEXT NOT NULL DEFAULT '',
			doc_json TEXT NOT NULL,
			word_count INTEGER NOT NULL DEFAULT 0,
			reason TEXT NOT NULL DEFAULT 'auto',
			saved_at TEXT NOT NULL,
			created_at TEXT NOT NULL
		)`,
		`CREATE INDEX IF NOT EXISTS idx_page_versions_page ON page_versions(page_id, id)`,
	} {
		if _, err := db.Exec(stmt); err != nil {
			return fmt.Errorf("create page history: %w", err)
		}
	}
	return nil
}

// pageBody is the stored state SavePage is about to replace.
type pageBody struct {
	Revision  int64
	Title     string
	DocJSON   string
	Text      string
	UpdatedAt string
}

// snapshotReason decides whether replacing old with newText deserves a
// snapshot. lastAt is the created_at of the page's newest snapshot ("" if none).
func snapshotReason(old pageBody, newDoc, newText, lastAt string, now time.Time) string {
	if old.DocJSON == newDoc || isBlankBody(old) {
		return ""
	}
	oldChars := len([]rune(strings.TrimSpace(old.Text)))
	newChars := len([]rune(strings.TrimSpace(newText)))
	if oldChars >= bigDeletionMinChars && newChars*2 < oldChars {
		return VersionReasonDeletion
	}
	if lastAt == "" {
		return VersionReasonAuto
	}
	last, err := time.Parse(time.RFC3339Nano, lastAt)
	if err != nil || now.Sub(last) >= versionInterval {
		return VersionReasonAuto
	}
	return ""
}

// isBlankBody reports a page with no text and no media worth keeping.
func isBlankBody(b pageBody) bool {
	if strings.TrimSpace(b.Text) != "" {
		return false
	}
	doc := strings.TrimSpace(b.DocJSON)
	if doc == "" || doc == "[]" || doc == emptyDocument() {
		return true
	}
	if blocknote.IsCanvasDocument(doc) {
		// Shapes and drawings carry no text: any node is content.
		return !strings.Contains(doc, `"x":`)
	}
	// Images, files and embeds carry a url even with no text.
	return !strings.Contains(doc, `"url"`)
}

// maybeSnapshot records old as a version inside tx when snapshotReason says so.
func maybeSnapshot(tx *sql.Tx, pageID string, old pageBody, newDoc, newText string) error {
	var lastAt, lastDoc string
	err := tx.QueryRow(`SELECT created_at, doc_json FROM page_versions WHERE page_id=? ORDER BY id DESC LIMIT 1`, pageID).Scan(&lastAt, &lastDoc)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	reason := snapshotReason(old, newDoc, newText, lastAt, time.Now().UTC())
	if reason == "" || lastDoc == old.DocJSON {
		return nil
	}
	return insertVersion(tx, pageID, old, reason)
}

func insertVersion(tx *sql.Tx, pageID string, old pageBody, reason string) error {
	words := 0
	if analysis, err := blocknote.Analyze(old.DocJSON); err == nil {
		words = analysis.WordCount
	}
	savedAt := old.UpdatedAt
	if savedAt == "" {
		savedAt = nowString()
	}
	if _, err := tx.Exec(`INSERT INTO page_versions(page_id,revision,title,doc_json,word_count,reason,saved_at,created_at) VALUES(?,?,?,?,?,?,?,?)`,
		pageID, old.Revision, old.Title, old.DocJSON, words, reason, savedAt, nowString()); err != nil {
		return err
	}
	_, err := tx.Exec(`DELETE FROM page_versions WHERE page_id=? AND id NOT IN (SELECT id FROM page_versions WHERE page_id=? ORDER BY id DESC LIMIT ?)`,
		pageID, pageID, maxVersionsPerPage)
	return err
}

// ListPageVersions returns a page's snapshots, newest first.
func (s *Store) ListPageVersions(workspaceID, pageID string) ([]PageVersion, error) {
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return nil, err
	}
	rows, err := ws.DB.Query(`SELECT id,page_id,revision,title,saved_at,created_at,word_count,reason FROM page_versions WHERE page_id=? ORDER BY id DESC`, pageID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PageVersion{}
	for rows.Next() {
		var v PageVersion
		if err := rows.Scan(&v.ID, &v.PageID, &v.Revision, &v.Title, &v.SavedAt, &v.CreatedAt, &v.WordCount, &v.Reason); err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

// GetPageVersion returns one snapshot with its body (asset URLs hydrated) and a
// Markdown rendering for previews.
func (s *Store) GetPageVersion(workspaceID, pageID string, versionID int64) (PageVersionDocument, error) {
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return PageVersionDocument{}, err
	}
	var v PageVersionDocument
	err = ws.DB.QueryRow(`SELECT id,page_id,revision,title,saved_at,created_at,word_count,reason,doc_json FROM page_versions WHERE id=? AND page_id=?`, versionID, pageID).
		Scan(&v.ID, &v.PageID, &v.Revision, &v.Title, &v.SavedAt, &v.CreatedAt, &v.WordCount, &v.Reason, &v.DocJSON)
	if errors.Is(err, sql.ErrNoRows) {
		return PageVersionDocument{}, fmt.Errorf("version not found")
	}
	if err != nil {
		return PageVersionDocument{}, err
	}
	titles, err := s.PageTitles(workspaceID)
	if err != nil {
		return PageVersionDocument{}, err
	}
	opts := blocknote.RenderOptions{
		ResolvePageTitle: func(id string) string {
			if t, ok := titles[id]; ok {
				return t
			}
			return "Missing page"
		},
	}
	if md, err := blocknote.RenderMarkdown(v.DocJSON, opts); err == nil {
		v.Markdown = md
	}
	var current string
	if err := ws.DB.QueryRow(`SELECT doc_json FROM pages WHERE id=?`, pageID).Scan(&current); err == nil {
		if md, err := blocknote.RenderMarkdown(current, opts); err == nil {
			v.CurrentMarkdown = md
		}
	}
	v.DocJSON = hydrateAssetURLs(v.DocJSON, workspaceID)
	return v, nil
}

// RestorePageVersion replaces a page's body with a snapshot. The current body is
// snapshotted first, so the restore can be reverted from the same list. The
// title is left alone: history covers the body, renames are separate.
func (s *Store) RestorePageVersion(workspaceID, pageID string, versionID int64) (PageDocument, error) {
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return PageDocument{}, err
	}
	tx, err := ws.DB.Begin()
	if err != nil {
		return PageDocument{}, err
	}
	defer tx.Rollback()
	var doc string
	err = tx.QueryRow(`SELECT doc_json FROM page_versions WHERE id=? AND page_id=?`, versionID, pageID).Scan(&doc)
	if errors.Is(err, sql.ErrNoRows) {
		return PageDocument{}, fmt.Errorf("version not found")
	}
	if err != nil {
		return PageDocument{}, err
	}
	analysis, err := blocknote.Analyze(doc)
	if err != nil {
		return PageDocument{}, err
	}
	var old pageBody
	err = tx.QueryRow(`SELECT revision,title,doc_json,text_content,updated_at FROM pages WHERE id=? AND deleted_at IS NULL`, pageID).
		Scan(&old.Revision, &old.Title, &old.DocJSON, &old.Text, &old.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return PageDocument{}, fmt.Errorf("page not found")
	}
	if err != nil {
		return PageDocument{}, err
	}
	if old.DocJSON != doc && !isBlankBody(old) {
		if err := insertVersion(tx, pageID, old, VersionReasonRestore); err != nil {
			return PageDocument{}, err
		}
	}
	now := nowString()
	if _, err := tx.Exec(`UPDATE pages SET doc_json=?, text_content=?, revision=?, updated_at=? WHERE id=? AND deleted_at IS NULL`,
		doc, analysis.Text, old.Revision+1, now, pageID); err != nil {
		return PageDocument{}, err
	}
	if _, err := tx.Exec(`DELETE FROM page_links WHERE source_page_id=?`, pageID); err != nil {
		return PageDocument{}, err
	}
	if err := indexLinks(tx, pageID, doc, now); err != nil {
		return PageDocument{}, err
	}
	if err := tx.Commit(); err != nil {
		return PageDocument{}, err
	}
	return loadPage(ws.DB, pageID, true, workspaceID)
}
