package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"

	"noteral/internal/blocknote"
)

const maxDocBytes = 32 << 20
const maxAppearanceBytes = 64 << 10
const maxDataBytes = 4 << 20

// metaColumns is the column list scanned by metaDest, in order.
const metaColumns = "id,parent_id,title,icon,cover,position,updated_at,kind,data,created_at"
const metaColumnsP = "p.id,p.parent_id,p.title,p.icon,p.cover,p.position,p.updated_at,p.kind,p.data,p.created_at"

func metaDest(p *PageMeta) []any {
	return []any{&p.ID, &p.ParentID, &p.Title, &p.Icon, &p.Cover, &p.Position, &p.UpdatedAt, &p.Kind, &p.Data, &p.CreatedAt}
}

func validKind(kind string) bool {
	return kind == KindPage || kind == KindFolder || kind == KindDatabase || kind == KindCustom || kind == KindCanvas
}

// PageMetaByID returns a single page's metadata.
func (s *Store) PageMetaByID(workspaceID, pageID string) (PageMeta, error) {
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return PageMeta{}, err
	}
	return pageMetaByID(ws.DB, pageID)
}

func pageMetaByID(db *sql.DB, pageID string) (PageMeta, error) {
	var p PageMeta
	err := db.QueryRow(`SELECT `+metaColumns+` FROM pages WHERE id=? AND deleted_at IS NULL`, pageID).
		Scan(metaDest(&p)...)
	if errors.Is(err, sql.ErrNoRows) {
		return PageMeta{}, fmt.Errorf("page not found")
	}
	return p, err
}

// ListPages returns all non-deleted page metadata, shallowest/position order.
func (s *Store) ListPages(workspaceID string) ([]PageMeta, error) {
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return nil, err
	}
	return listPages(ws.DB)
}

func listPages(db *sql.DB) ([]PageMeta, error) {
	rows, err := db.Query(`SELECT ` + metaColumns + ` FROM pages WHERE deleted_at IS NULL ORDER BY position ASC, title COLLATE NOCASE ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []PageMeta
	for rows.Next() {
		var p PageMeta
		if err := rows.Scan(metaDest(&p)...); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// Snapshot returns the shell state for a workspace.
func (s *Store) Snapshot(workspaceID string) (WorkspaceSnapshot, error) {
	ws, w, err := s.SwitchWorkspace(workspaceID)
	if err != nil {
		return WorkspaceSnapshot{}, err
	}
	pages, err := listPages(ws.DB)
	if err != nil {
		return WorkspaceSnapshot{}, err
	}
	favorites, _ := listFavorites(ws.DB)
	recent, _ := listRecent(ws.DB)
	trash, _ := listTrash(ws.DB)
	ui, _ := loadUISettings(ws.DB)
	w.PageCount = len(pages)
	valid := make(map[string]bool, len(pages))
	for _, page := range pages {
		valid[page.ID] = true
	}
	tabs, activeTab := normalizeTabState(ui.Tabs, ui.ActiveTabID, valid)
	return WorkspaceSnapshot{Workspace: w, Pages: pages, Favorites: favorites, Recent: recent, Tabs: tabs, ActiveTabID: activeTab, ActivePageID: activePageForTab(activeTab), HomeTabs: normalizeHomeTabs(tabs, ui.HomeTabs), Layout: ui.Layout, HomeViews: ui.HomeViews, HomePrefs: ui.HomePrefs, Trash: trash}, nil
}

// listTrash returns trashed pages whose parent is not also trashed, so each
// deleted subtree appears once in the trash instead of page by page.
func listTrash(db *sql.DB) ([]PageMeta, error) {
	rows, err := db.Query(`SELECT ` + metaColumnsP + `,p.deleted_at
		FROM pages p
		WHERE p.deleted_at IS NOT NULL
		  AND NOT EXISTS (SELECT 1 FROM pages parent WHERE parent.id=p.parent_id AND parent.deleted_at IS NOT NULL)
		ORDER BY p.deleted_at DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []PageMeta
	for rows.Next() {
		var p PageMeta
		if err := rows.Scan(append(metaDest(&p), &p.DeletedAt)...); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// OpenPage loads a full body, hydrating asset URLs for the webview, and records
// the page in recents.
func (s *Store) OpenPage(workspaceID, pageID string) (PageDocument, error) {
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return PageDocument{}, err
	}
	d, err := loadPage(ws.DB, pageID, true, workspaceID)
	if err != nil {
		return PageDocument{}, err
	}
	now := nowString()
	_, _ = ws.DB.Exec(`INSERT INTO recent(page_id,opened_at) VALUES(?,?) ON CONFLICT(page_id) DO UPDATE SET opened_at=excluded.opened_at`, pageID, now)
	_, _ = ws.DB.Exec(`DELETE FROM recent WHERE page_id NOT IN (SELECT page_id FROM recent ORDER BY opened_at DESC LIMIT 15)`)
	return d, nil
}

// LoadPageForExport loads a page without changing recents and without hydrating
// asset paths. It is used by JSON/Markdown export.
func (s *Store) LoadPageForExport(workspaceID, pageID string) (PageDocument, error) {
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return PageDocument{}, err
	}
	return loadPage(ws.DB, pageID, false, workspaceID)
}

func loadPage(db *sql.DB, pageID string, hydrate bool, workspaceID string) (PageDocument, error) {
	var d PageDocument
	err := db.QueryRow(`SELECT `+metaColumns+`,doc_json,revision FROM pages WHERE id=? AND deleted_at IS NULL`, pageID).
		Scan(append(metaDest(&d.PageMeta), &d.DocJSON, &d.Revision)...)
	if errors.Is(err, sql.ErrNoRows) {
		return PageDocument{}, fmt.Errorf("page not found")
	}
	if err != nil {
		return PageDocument{}, err
	}
	if hydrate {
		d.DocJSON = hydrateAssetURLs(d.DocJSON, workspaceID)
	}
	return d, nil
}

// SavePage commits a document with optimistic concurrency and transactional
// search/backlink indexing. It never reports success before the commit exists.
func (s *Store) SavePage(workspaceID, pageID, docJSON string, expectedRevision int64) (SaveResult, error) {
	if len(docJSON) > maxDocBytes {
		return SaveResult{}, fmt.Errorf("note is too large")
	}
	normalized := normalizeAssetURLs(docJSON, workspaceID)
	analysis, err := blocknote.Analyze(normalized)
	if err != nil {
		return SaveResult{}, err
	}
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return SaveResult{}, err
	}
	tx, err := ws.DB.Begin()
	if err != nil {
		return SaveResult{}, err
	}
	defer tx.Rollback()
	var old pageBody
	err = tx.QueryRow(`SELECT revision,title,doc_json,text_content,updated_at FROM pages WHERE id=? AND deleted_at IS NULL`, pageID).
		Scan(&old.Revision, &old.Title, &old.DocJSON, &old.Text, &old.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return SaveResult{}, fmt.Errorf("page not found")
	}
	if err != nil {
		return SaveResult{}, err
	}
	current := old.Revision
	if expectedRevision > 0 && current != expectedRevision {
		return SaveResult{}, &ConflictError{Expected: expectedRevision, Current: current}
	}
	if err := maybeSnapshot(tx, pageID, old, normalized, analysis.Text); err != nil {
		return SaveResult{}, err
	}
	result, err := writePageTx(tx, pageID, normalized, analysis, current)
	if err != nil {
		return SaveResult{}, err
	}
	if err := tx.Commit(); err != nil {
		return SaveResult{}, err
	}
	return result, nil
}

// writePageTx stores normalized as revision current+1 and re-indexes the
// page's outgoing links inside tx.
func writePageTx(tx *sql.Tx, pageID, normalized string, analysis blocknote.Analysis, current int64) (SaveResult, error) {
	now := nowString()
	newRevision := current + 1
	res, err := tx.Exec(`UPDATE pages SET doc_json=?, text_content=?, revision=?, updated_at=? WHERE id=? AND deleted_at IS NULL`,
		normalized, analysis.Text, newRevision, now, pageID)
	if err != nil {
		return SaveResult{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return SaveResult{}, fmt.Errorf("page not found")
	}
	if _, err := tx.Exec(`DELETE FROM page_links WHERE source_page_id=?`, pageID); err != nil {
		return SaveResult{}, err
	}
	for _, target := range analysis.Backlinks {
		if target == pageID {
			continue
		}
		if _, err := tx.Exec(`INSERT OR IGNORE INTO page_links(source_page_id,target_page_id,created_at) VALUES(?,?,?)`, pageID, target, now); err != nil {
			return SaveResult{}, err
		}
	}
	return SaveResult{Revision: newRevision, UpdatedAt: now, WordCount: analysis.WordCount, BlockCount: analysis.BlockCount}, nil
}

// ResolveConflict settles a save that failed with ERR_CONFLICT. seenRevision is
// the revision the stored page had when the conflict was reported, so a third
// writer since then is reported as a fresh conflict instead of being clobbered.
// keepMine writes docJSON over the stored body, which is kept in page history
// first; otherwise docJSON is kept in page history and the page is untouched.
// Either way neither version is lost.
func (s *Store) ResolveConflict(workspaceID, pageID, docJSON string, seenRevision int64, keepMine bool) (SaveResult, error) {
	if len(docJSON) > maxDocBytes {
		return SaveResult{}, fmt.Errorf("note is too large")
	}
	normalized := normalizeAssetURLs(docJSON, workspaceID)
	analysis, err := blocknote.Analyze(normalized)
	if err != nil {
		return SaveResult{}, err
	}
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return SaveResult{}, err
	}
	tx, err := ws.DB.Begin()
	if err != nil {
		return SaveResult{}, err
	}
	defer tx.Rollback()
	var old pageBody
	err = tx.QueryRow(`SELECT revision,title,doc_json,text_content,updated_at FROM pages WHERE id=? AND deleted_at IS NULL`, pageID).
		Scan(&old.Revision, &old.Title, &old.DocJSON, &old.Text, &old.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return SaveResult{}, fmt.Errorf("page not found")
	}
	if err != nil {
		return SaveResult{}, err
	}
	if old.Revision != seenRevision {
		return SaveResult{}, &ConflictError{Expected: seenRevision, Current: old.Revision}
	}
	var result SaveResult
	if keepMine {
		if old.DocJSON != normalized && !isBlankBody(old) {
			if err := insertVersion(tx, pageID, old, VersionReasonConflict); err != nil {
				return SaveResult{}, err
			}
		}
		result, err = writePageTx(tx, pageID, normalized, analysis, old.Revision)
		if err != nil {
			return SaveResult{}, err
		}
	} else {
		mine := pageBody{Revision: old.Revision, Title: old.Title, DocJSON: normalized, Text: analysis.Text, UpdatedAt: nowString()}
		if normalized != old.DocJSON && !isBlankBody(mine) {
			if err := insertVersion(tx, pageID, mine, VersionReasonConflictMine); err != nil {
				return SaveResult{}, err
			}
		}
		stored, err := blocknote.Analyze(old.DocJSON)
		if err != nil {
			return SaveResult{}, err
		}
		result = SaveResult{Revision: old.Revision, UpdatedAt: old.UpdatedAt, WordCount: stored.WordCount, BlockCount: stored.BlockCount}
	}
	if err := tx.Commit(); err != nil {
		return SaveResult{}, err
	}
	return result, nil
}

// ErrPageLocked is returned when a change would edit a locked page.
var ErrPageLocked = errors.New("ERR_LOCKED: page is locked")

// pageReadOnly reports a page locked against editing (data.readOnly), the
// same flag the editor honours.
func pageReadOnly(data string) bool {
	if !strings.Contains(data, "readOnly") {
		return false
	}
	var parsed struct {
		ReadOnly bool `json:"readOnly"`
	}
	if err := json.Unmarshal([]byte(data), &parsed); err != nil {
		return false
	}
	return parsed.ReadOnly
}

// RenamePage changes only title metadata; the body revision is untouched so a
// rename from the sidebar cannot conflict with an open editor.
func (s *Store) RenamePage(workspaceID, pageID, title string) (PageMeta, error) {
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return PageMeta{}, err
	}
	title = cleanTitle(title)
	res, err := ws.DB.Exec(`UPDATE pages SET title=?, updated_at=? WHERE id=? AND deleted_at IS NULL`, title, nowString(), pageID)
	if err != nil {
		return PageMeta{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return PageMeta{}, fmt.Errorf("page not found")
	}
	return pageMetaByID(ws.DB, pageID)
}

// SetPageAppearance updates the decorative icon and cover without touching the
// document body or its revision. Values are opaque to the store; the renderer
// understands lucide/emoji/upload icon references and color/gradient/image
// cover references.
func (s *Store) SetPageAppearance(workspaceID, pageID, icon, cover string) (PageMeta, error) {
	if len(icon) > maxAppearanceBytes || len(cover) > maxAppearanceBytes {
		return PageMeta{}, fmt.Errorf("page appearance is too large")
	}
	if strings.ContainsRune(icon, 0) || strings.ContainsRune(cover, 0) {
		return PageMeta{}, fmt.Errorf("page appearance contains invalid characters")
	}
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return PageMeta{}, err
	}
	res, err := ws.DB.Exec(`UPDATE pages SET icon=?,cover=?,updated_at=? WHERE id=? AND deleted_at IS NULL`, icon, cover, nowString(), pageID)
	if err != nil {
		return PageMeta{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return PageMeta{}, fmt.Errorf("page not found")
	}
	return pageMetaByID(ws.DB, pageID)
}

// CreatePage creates an empty child page and returns its body.
func (s *Store) CreatePage(workspaceID, parentID string) (PageDocument, error) {
	return s.CreateItem(workspaceID, parentID, KindPage, "", "")
}

// CreateItem creates a page, folder or database under parentID. An empty title
// uses the kind's default; data seeds a database schema or row values.
func (s *Store) CreateItem(workspaceID, parentID, kind, title, data string) (PageDocument, error) {
	if kind == "" {
		kind = KindPage
	}
	if !validKind(kind) {
		return PageDocument{}, fmt.Errorf("unknown page kind %q", kind)
	}
	if err := checkData(data); err != nil {
		return PageDocument{}, err
	}
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return PageDocument{}, err
	}
	if parentID != "" {
		if _, err := pageMetaByID(ws.DB, parentID); err != nil {
			return PageDocument{}, fmt.Errorf("parent page not found")
		}
	}
	if strings.TrimSpace(title) == "" {
		switch kind {
		case KindFolder:
			title = "New folder"
		default:
			title = "Untitled"
		}
	}
	title = cleanTitle(title)
	now := nowString()
	id := "pg_" + randomHex(8)
	var maxPos float64
	_ = ws.DB.QueryRow(`SELECT COALESCE(MAX(position),0) FROM pages WHERE parent_id=? AND deleted_at IS NULL`, parentID).Scan(&maxPos)
	doc := emptyDocument()
	if kind == KindCanvas {
		doc = blocknote.EmptyCanvas()
	}
	_, err = ws.DB.Exec(`INSERT INTO pages(id,parent_id,title,icon,cover,position,doc_json,text_content,revision,created_at,updated_at,kind,data) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		id, parentID, title, "", "", maxPos+1024, doc, "", 1, now, now, kind, data)
	if err != nil {
		return PageDocument{}, err
	}
	if err := refreshPropsText(ws.DB, id); err != nil {
		return PageDocument{}, err
	}
	if kind != KindFolder {
		_, _ = ws.DB.Exec(`INSERT INTO recent(page_id,opened_at) VALUES(?,?) ON CONFLICT(page_id) DO UPDATE SET opened_at=excluded.opened_at`, id, now)
	}
	meta := PageMeta{ID: id, ParentID: parentID, Title: title, Position: maxPos + 1024, UpdatedAt: now, Kind: kind, Data: data, CreatedAt: now}
	return PageDocument{PageMeta: meta, DocJSON: hydrateAssetURLs(doc, workspaceID), Revision: 1}, nil
}

// NewItem is one item for CreateItems.
type NewItem struct {
	Title string `json:"title"`
	Data  string `json:"data"`
}

// MaxBatchItems caps one CreateItems call.
const MaxBatchItems = 1000

// CreateItems creates many items of one kind under parentID in a single transaction
// (database rows in bulk). They keep the given order after any existing children.
func (s *Store) CreateItems(workspaceID, parentID, kind string, items []NewItem) ([]PageMeta, error) {
	if kind == "" {
		kind = KindPage
	}
	if !validKind(kind) {
		return nil, fmt.Errorf("unknown page kind %q", kind)
	}
	if len(items) == 0 {
		return []PageMeta{}, nil
	}
	if len(items) > MaxBatchItems {
		return nil, fmt.Errorf("at most %d items per batch", MaxBatchItems)
	}
	for i, item := range items {
		if err := checkData(item.Data); err != nil {
			return nil, fmt.Errorf("item %d: %w", i+1, err)
		}
	}
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return nil, err
	}
	if parentID != "" {
		if _, err := pageMetaByID(ws.DB, parentID); err != nil {
			return nil, fmt.Errorf("parent page not found")
		}
	}
	tx, err := ws.DB.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	var maxPos float64
	_ = tx.QueryRow(`SELECT COALESCE(MAX(position),0) FROM pages WHERE parent_id=? AND deleted_at IS NULL`, parentID).Scan(&maxPos)
	stmt, err := tx.Prepare(`INSERT INTO pages(id,parent_id,title,icon,cover,position,doc_json,text_content,revision,created_at,updated_at,kind,data) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`)
	if err != nil {
		return nil, err
	}
	defer stmt.Close()
	now := nowString()
	doc := emptyDocument()
	if kind == KindCanvas {
		doc = blocknote.EmptyCanvas()
	}
	out := make([]PageMeta, 0, len(items))
	for i, item := range items {
		title := item.Title
		if strings.TrimSpace(title) == "" {
			if kind == KindFolder {
				title = "New folder"
			} else {
				title = "Untitled"
			}
		}
		title = cleanTitle(title)
		id := "pg_" + randomHex(8)
		pos := maxPos + float64(i+1)*1024
		if _, err := stmt.Exec(id, parentID, title, "", "", pos, doc, "", 1, now, now, kind, item.Data); err != nil {
			return nil, err
		}
		if err := refreshPropsText(tx, id); err != nil {
			return nil, err
		}
		out = append(out, PageMeta{ID: id, ParentID: parentID, Title: title, Position: pos, UpdatedAt: now, Kind: kind, Data: item.Data, CreatedAt: now})
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return out, nil
}

func checkData(data string) error {
	if len(data) > maxDataBytes {
		return fmt.Errorf("structured page data is too large")
	}
	if data != "" && !json.Valid([]byte(data)) {
		return fmt.Errorf("structured page data is not valid JSON")
	}
	return nil
}

// SetPageData replaces a page's structured data (a database schema or a row's
// property values). The document body and its revision are untouched, so a
// property edit cannot conflict with an open editor.
func (s *Store) SetPageData(workspaceID, pageID, data string) (PageMeta, error) {
	if err := checkData(data); err != nil {
		return PageMeta{}, err
	}
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return PageMeta{}, err
	}
	tx, err := ws.DB.Begin()
	if err != nil {
		return PageMeta{}, err
	}
	defer tx.Rollback()
	var oldKind, oldData string
	if err := tx.QueryRow(`SELECT kind,data FROM pages WHERE id=? AND deleted_at IS NULL`, pageID).Scan(&oldKind, &oldData); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return PageMeta{}, fmt.Errorf("page not found")
		}
		return PageMeta{}, err
	}
	res, err := tx.Exec(`UPDATE pages SET data=?, updated_at=? WHERE id=? AND deleted_at IS NULL`, data, nowString(), pageID)
	if err != nil {
		return PageMeta{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return PageMeta{}, fmt.Errorf("page not found")
	}
	// The kind does not change here, so the old schema is comparable.
	if err := refreshAfterDataChangeFrom(tx, pageID, oldData, oldKind == KindDatabase); err != nil {
		return PageMeta{}, err
	}
	if err := tx.Commit(); err != nil {
		return PageMeta{}, err
	}
	return pageMetaByID(ws.DB, pageID)
}

// TrashPage soft-deletes a page and its live descendants under one timestamp,
// so restoring the root can bring the whole subtree back. The page is removed
// from tabs, recents and favorites views by the snapshot queries; its rows and
// documents are kept for restore.
func (s *Store) TrashPage(workspaceID, pageID string) error {
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return err
	}
	tx, err := ws.DB.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var parentID string
	if err := tx.QueryRow(`SELECT parent_id FROM pages WHERE id=? AND deleted_at IS NULL`, pageID).Scan(&parentID); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return fmt.Errorf("page not found")
		}
		return err
	}
	ids, err := liveSubtreeIDs(tx, pageID)
	if err != nil {
		return err
	}
	deletedAt := nowString()
	for _, id := range ids {
		if _, err := tx.Exec(`UPDATE pages SET deleted_at=? WHERE id=?`, deletedAt, id); err != nil {
			return err
		}
	}
	if err := removeFromTabsMany(tx, ids); err != nil {
		return err
	}
	if err := renumberSiblings(tx, parentID); err != nil {
		return err
	}
	return tx.Commit()
}

// RestorePage restores a trashed root and every descendant trashed in the same
// operation. If the original parent is gone or still trashed, the restored
// page becomes a root page.
func (s *Store) RestorePage(workspaceID, pageID string) error {
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return err
	}
	tx, err := ws.DB.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var parentID, deletedAt string
	if err := tx.QueryRow(`SELECT parent_id,deleted_at FROM pages WHERE id=?`, pageID).Scan(&parentID, &deletedAt); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return fmt.Errorf("page not found")
		}
		return err
	}
	if deletedAt == "" {
		return fmt.Errorf("page is not in the trash")
	}
	ids, err := trashCohortIDs(tx, pageID, deletedAt)
	if err != nil {
		return err
	}
	if parentID != "" {
		var live int
		if err := tx.QueryRow(`SELECT COUNT(*) FROM pages WHERE id=? AND deleted_at IS NULL`, parentID).Scan(&live); err != nil {
			return err
		}
		if live == 0 {
			parentID = ""
		}
	}
	if parentID == "" {
		var maxPos float64
		if err := tx.QueryRow(`SELECT COALESCE(MAX(position),0) FROM pages WHERE parent_id='' AND deleted_at IS NULL`).Scan(&maxPos); err != nil {
			return err
		}
		if _, err := tx.Exec(`UPDATE pages SET parent_id='', position=? WHERE id=?`, maxPos+1024, pageID); err != nil {
			return err
		}
		if err := refreshPropsText(tx, pageID); err != nil {
			return err
		}
	}
	for _, id := range ids {
		if _, err := tx.Exec(`UPDATE pages SET deleted_at=NULL WHERE id=? AND deleted_at=?`, id, deletedAt); err != nil {
			return err
		}
	}
	if err := renumberSiblings(tx, parentID); err != nil {
		return err
	}
	return tx.Commit()
}

// DeletePagePermanently removes a trashed page and its trashed descendants.
// It refuses to permanently delete a live page.
func (s *Store) DeletePagePermanently(workspaceID, pageID string) error {
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return err
	}
	tx, err := ws.DB.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var parentID, deletedAt string
	if err := tx.QueryRow(`SELECT parent_id,deleted_at FROM pages WHERE id=?`, pageID).Scan(&parentID, &deletedAt); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return fmt.Errorf("page not found")
		}
		return err
	}
	if deletedAt == "" {
		return fmt.Errorf("only pages in the trash can be deleted permanently")
	}
	ids, err := trashCohortIDs(tx, pageID, deletedAt)
	if err != nil {
		return err
	}
	if err := deletePages(tx, ids); err != nil {
		return err
	}
	if err := renumberSiblings(tx, parentID); err != nil {
		return err
	}
	return tx.Commit()
}

// EmptyTrash permanently deletes every page currently in the trash.
func (s *Store) EmptyTrash(workspaceID string) error {
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return err
	}
	tx, err := ws.DB.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	rows, err := tx.Query(`SELECT id,parent_id FROM pages WHERE deleted_at IS NOT NULL`)
	if err != nil {
		return err
	}
	var ids []string
	parents := map[string]bool{}
	for rows.Next() {
		var id, parentID string
		if err := rows.Scan(&id, &parentID); err != nil {
			rows.Close()
			return err
		}
		ids = append(ids, id)
		parents[parentID] = true
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	if err := purgePages(tx, ids, parents); err != nil {
		return err
	}
	return tx.Commit()
}

// DuplicatePage deep-copies a live page subtree. The copy is inserted directly
// after the source page and gets the same document bodies, a fresh revision and
// freshly indexed page links.
func (s *Store) DuplicatePage(workspaceID, pageID string) (string, error) {
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return "", err
	}
	tx, err := ws.DB.Begin()
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	var parentID, title, icon, cover, docJSON, textContent, kind, data string
	var position float64
	if err := tx.QueryRow(`SELECT parent_id,title,icon,cover,position,doc_json,text_content,kind,data FROM pages WHERE id=? AND deleted_at IS NULL`, pageID).
		Scan(&parentID, &title, &icon, &cover, &position, &docJSON, &textContent, &kind, &data); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return "", fmt.Errorf("page not found")
		}
		return "", err
	}
	var nextPosition float64
	if err := tx.QueryRow(`SELECT COALESCE(MIN(position),0) FROM pages WHERE parent_id=? AND deleted_at IS NULL AND position>?`, parentID, position).Scan(&nextPosition); err != nil {
		return "", err
	}
	newPosition := position + 1024
	if nextPosition > position {
		newPosition = (position + nextPosition) / 2
	}
	newID := "pg_" + randomHex(8)
	now := nowString()
	if _, err := tx.Exec(`INSERT INTO pages(id,parent_id,title,icon,cover,position,doc_json,text_content,revision,created_at,updated_at,kind,data) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		newID, parentID, cleanTitle("Copy of "+title), icon, cover, newPosition, docJSON, textContent, 1, now, now, kind, data); err != nil {
		return "", err
	}
	if err := indexLinks(tx, newID, docJSON, now); err != nil {
		return "", err
	}
	idMap := map[string]string{pageID: newID}
	if err := cloneChildren(tx, pageID, newID, now, idMap); err != nil {
		return "", err
	}
	if err := remapDatabaseBlocks(tx, idMap); err != nil {
		return "", err
	}
	copies := make([]string, 0, len(idMap))
	for _, id := range idMap {
		copies = append(copies, id)
	}
	if err := refreshPropsText(tx, copies...); err != nil {
		return "", err
	}
	if err := tx.Commit(); err != nil {
		return "", err
	}
	return newID, nil
}

// MovePage reparents and/or reorders a page. beforeID is the sibling to insert
// before; empty means append. The tree is returned so the UI can reconcile.
func (s *Store) MovePage(workspaceID, pageID, newParentID, beforeID string) ([]PageMeta, error) {
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return nil, err
	}
	if pageID == newParentID {
		return nil, fmt.Errorf("a page cannot contain itself")
	}
	if newParentID != "" {
		if _, err := pageMetaByID(ws.DB, newParentID); err != nil {
			return nil, fmt.Errorf("target page not found")
		}
	}
	tx, err := ws.DB.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	var oldParent string
	if err := tx.QueryRow(`SELECT parent_id FROM pages WHERE id=? AND deleted_at IS NULL`, pageID).Scan(&oldParent); err != nil {
		return nil, fmt.Errorf("page not found")
	}
	// Refuse cycles by walking up from the target parent.
	if newParentID != "" {
		cur := newParentID
		for depth := 0; depth < 10000 && cur != ""; depth++ {
			if cur == pageID {
				return nil, fmt.Errorf("a page cannot be moved inside itself")
			}
			if err := tx.QueryRow(`SELECT parent_id FROM pages WHERE id=?`, cur).Scan(&cur); err != nil {
				return nil, err
			}
		}
	}
	if _, err := tx.Exec(`UPDATE pages SET parent_id=?, updated_at=? WHERE id=?`, newParentID, nowString(), pageID); err != nil {
		return nil, err
	}
	if err := refreshPropsText(tx, pageID); err != nil {
		return nil, err
	}
	// Renumber target siblings in the requested order.
	rows, err := tx.Query(`SELECT id FROM pages WHERE parent_id=? AND deleted_at IS NULL AND id<>? ORDER BY position,title COLLATE NOCASE`, newParentID, pageID)
	if err != nil {
		return nil, err
	}
	var siblings []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return nil, err
		}
		siblings = append(siblings, id)
	}
	rows.Close()
	insertAt := len(siblings)
	if beforeID != "" {
		for i, id := range siblings {
			if id == beforeID {
				insertAt = i
				break
			}
		}
	}
	siblings = append(siblings[:insertAt], append([]string{pageID}, siblings[insertAt:]...)...)
	for i, id := range siblings {
		if _, err := tx.Exec(`UPDATE pages SET position=? WHERE id=?`, float64(i+1)*1024, id); err != nil {
			return nil, err
		}
	}
	if oldParent != newParentID {
		if err := renumberSiblings(tx, oldParent); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return listPages(ws.DB)
}

func renumberSiblings(tx *sql.Tx, parentID string) error {
	ids, err := childIDs(tx, parentID)
	if err != nil {
		return err
	}
	return setPositions(tx, ids)
}

// childIDs lists a parent's non-deleted children in their sidebar order.
func childIDs(tx *sql.Tx, parentID string) ([]string, error) {
	rows, err := tx.Query(`SELECT id FROM pages WHERE parent_id=? AND deleted_at IS NULL ORDER BY position,title COLLATE NOCASE`, parentID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

// setPositions numbers ids 1024, 2048, … in the order given. It leaves updated_at alone:
// reordering is not an edit.
func setPositions(tx *sql.Tx, ids []string) error {
	for i, id := range ids {
		if _, err := tx.Exec(`UPDATE pages SET position=? WHERE id=?`, float64(i+1)*1024, id); err != nil {
			return err
		}
	}
	return nil
}

// ReorderChildren puts a parent's children (parentID "" for the top level) in the order
// given. Ids that are not current children of that parent are ignored, and children left
// out keep their relative order after the ones given, so a stale list from the UI can
// never drop or move a page into another folder. The tree is returned.
func (s *Store) ReorderChildren(workspaceID, parentID string, orderedIDs []string) ([]PageMeta, error) {
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return nil, err
	}
	tx, err := ws.DB.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	current, err := childIDs(tx, parentID)
	if err != nil {
		return nil, err
	}
	isChild := make(map[string]bool, len(current))
	for _, id := range current {
		isChild[id] = true
	}
	placed := make(map[string]bool, len(current))
	next := make([]string, 0, len(current))
	for _, id := range orderedIDs {
		if isChild[id] && !placed[id] {
			placed[id] = true
			next = append(next, id)
		}
	}
	for _, id := range current {
		if !placed[id] {
			next = append(next, id)
		}
	}
	if err := setPositions(tx, next); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return listPages(ws.DB)
}

// ToggleFavorite returns the new favorite state.
func (s *Store) ToggleFavorite(workspaceID, pageID string) (bool, error) {
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return false, err
	}
	if _, err := pageMetaByID(ws.DB, pageID); err != nil {
		return false, err
	}
	var n int
	_ = ws.DB.QueryRow(`SELECT COUNT(*) FROM favorites WHERE page_id=?`, pageID).Scan(&n)
	if n > 0 {
		_, err = ws.DB.Exec(`DELETE FROM favorites WHERE page_id=?`, pageID)
		return false, err
	}
	_, err = ws.DB.Exec(`INSERT INTO favorites(page_id,created_at) VALUES(?,?)`, pageID, nowString())
	return true, err
}

func listFavorites(db *sql.DB) ([]string, error) {
	rows, err := db.Query(`SELECT f.page_id FROM favorites f JOIN pages p ON p.id=f.page_id WHERE p.deleted_at IS NULL ORDER BY f.created_at DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}

func listRecent(db *sql.DB) ([]PageMeta, error) {
	rows, err := db.Query(`SELECT ` + metaColumnsP + ` FROM recent r JOIN pages p ON p.id=r.page_id WHERE p.deleted_at IS NULL ORDER BY r.opened_at DESC LIMIT 12`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []PageMeta
	for rows.Next() {
		var p PageMeta
		if err := rows.Scan(metaDest(&p)...); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// GetRecent returns recent metadata.
func (s *Store) GetRecent(workspaceID string) ([]PageMeta, error) {
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return nil, err
	}
	return listRecent(ws.DB)
}

// GetFavorites returns favorite page IDs.
func (s *Store) GetFavorites(workspaceID string) ([]string, error) {
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return nil, err
	}
	return listFavorites(ws.DB)
}

// GetBacklinks returns pages that link to pageID.
func (s *Store) GetBacklinks(workspaceID, pageID string) ([]PageMeta, error) {
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return nil, err
	}
	rows, err := ws.DB.Query(`SELECT `+metaColumnsP+`
		FROM page_links l JOIN pages p ON p.id=l.source_page_id
		WHERE l.target_page_id=? AND p.deleted_at IS NULL AND p.id<>?
		ORDER BY p.updated_at DESC LIMIT 100`, pageID, pageID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []PageMeta
	for rows.Next() {
		var p PageMeta
		if err := rows.Scan(metaDest(&p)...); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// GetLinkGraph returns every link between two live pages of a workspace.
// Links to or from trashed or missing pages and self links are left out.
func (s *Store) GetLinkGraph(workspaceID string) (LinkGraph, error) {
	graph := LinkGraph{Edges: []LinkEdge{}}
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return graph, err
	}
	rows, err := ws.DB.Query(`SELECT l.source_page_id, l.target_page_id
		FROM page_links l
		JOIN pages ps ON ps.id=l.source_page_id
		JOIN pages pt ON pt.id=l.target_page_id
		WHERE ps.deleted_at IS NULL AND pt.deleted_at IS NULL
			AND l.source_page_id<>l.target_page_id
		ORDER BY l.source_page_id, l.target_page_id`)
	if err != nil {
		return graph, err
	}
	defer rows.Close()
	for rows.Next() {
		var e LinkEdge
		if err := rows.Scan(&e.Source, &e.Target); err != nil {
			return graph, err
		}
		graph.Edges = append(graph.Edges, e)
	}
	return graph, rows.Err()
}

const (
	homeTabPrefix = "home:"
	// webTabPrefix marks an in-app browser tab; its address lives in the
	// workspace's browser state, not in the tab list.
	webTabPrefix = "web:"
	// graphTabPrefix marks the workspace graph view tab ("graph:main").
	graphTabPrefix = "graph:"
	// collectionTabPrefix marks a collection tab ("col:images").
	collectionTabPrefix = "col:"
	// terminalTabPrefix marks a terminal tab; the tab id names its shell
	// session (internal/terminal).
	terminalTabPrefix = "term:"
)

func isHomeTabID(id string) bool { return isReservedTabID(id, homeTabPrefix) }

func isWebTabID(id string) bool { return isReservedTabID(id, webTabPrefix) }

func isGraphTabID(id string) bool { return isReservedTabID(id, graphTabPrefix) }

func isCollectionTabID(id string) bool { return isReservedTabID(id, collectionTabPrefix) }

func isTerminalTabID(id string) bool { return isReservedTabID(id, terminalTabPrefix) }

// isVirtualTabID reports whether a tab is a Home, browser, graph, collection
// or terminal tab rather than a page.
func isVirtualTabID(id string) bool {
	return isHomeTabID(id) || isWebTabID(id) || isGraphTabID(id) || isCollectionTabID(id) || isTerminalTabID(id)
}

func isReservedTabID(id, prefix string) bool {
	if !strings.HasPrefix(id, prefix) || len(id) > 80 {
		return false
	}
	suffix := id[len(prefix):]
	if suffix == "" {
		return false
	}
	for _, r := range suffix {
		if (r < 'a' || r > 'z') && (r < '0' || r > '9') && r != '-' {
			return false
		}
	}
	return true
}

func newHomeTabID() string {
	return homeTabPrefix + strconv.FormatInt(time.Now().UnixNano(), 36)
}

func activePageForTab(tabID string) string {
	if isVirtualTabID(tabID) {
		return ""
	}
	return tabID
}

var homeTemplates = map[string]bool{
	"desk": true, "focus": true, "dashboard": true, "gallery": true,
	"timeline": true, "index": true, "launchpad": true, "custom": true,
}

// legacyHomeTemplates maps views from earlier releases onto their successors.
var legacyHomeTemplates = map[string]string{"default": "desk", "library": "index"}

var homeBackgrounds = map[string]bool{
	"paper": true, "linen": true, "sage": true, "mist": true, "clay": true, "slate": true, "dusk": true, "ink": true,
	"dawn": true, "meadow": true, "lagoon": true, "peach": true, "aurora": true, "midnight": true,
	"dots": true, "grid": true, "ruled": true, "blueprint": true,
	"ascii-moon": true, "ascii-sunset": true, "ascii-galaxy": true, "ascii-rain": true, "ascii-dunes": true,
	"ascii-topo":   true,
	"custom-color": true, "custom-gradient": true,
}

// legacyHomeBackgrounds maps retired animated backgrounds onto their successors.
var legacyHomeBackgrounds = map[string]string{
	"ascii-waves": "ascii-topo", "ascii-stars": "ascii-galaxy", "ascii-torus": "ascii-galaxy",
	"ascii-embers": "ascii-sunset", "ascii-ripples": "ascii-moon", "ascii-contours": "ascii-dunes",
	"ascii-life": "ascii-moon", "ascii-peaks": "ascii-moon", "ascii-aurora": "ascii-galaxy",
	"ascii-city": "ascii-rain", "ascii-deepsea": "ascii-moon", "ascii-sakura": "ascii-dunes",
	"ascii-silk":      "ascii-topo",
	"ascii-fireflies": "ascii-moon", "ascii-snow": "ascii-moon", "ascii-halftone": "ascii-dunes",
	"ascii-nightsea": "ascii-moon", "ascii-pulse": "ascii-galaxy", "ascii-stitch": "ascii-topo",
	"ascii-signal": "ascii-rain", "ascii-flow": "ascii-galaxy", "ascii-ridges": "ascii-topo",
}

const maxHomeCustomBytes = 64 << 10

// maxHomeViewsBytes bounds the workspace's saved custom Home views.
const maxHomeViewsBytes = 1 << 20

var homeViewID = regexp.MustCompile(`^[\w-]{1,40}$`)

// normalizeHomeViews accepts a bounded JSON array of objects. ok is false when
// the input is unusable, so callers can keep what was stored before.
func normalizeHomeViews(in json.RawMessage) (json.RawMessage, bool) {
	if len(in) == 0 || len(in) > maxHomeViewsBytes {
		return nil, false
	}
	var probe []map[string]json.RawMessage
	if json.Unmarshal(in, &probe) != nil || probe == nil {
		return nil, false
	}
	if len(probe) == 0 {
		return nil, true
	}
	return append(json.RawMessage(nil), in...), true
}

// maxHomePrefsBytes bounds the workspace's Home preferences object.
const maxHomePrefsBytes = 256 << 10

// normalizeHomePrefs accepts a bounded JSON object. ok is false when the input
// is unusable, so callers can keep what was stored before.
func normalizeHomePrefs(in json.RawMessage) (json.RawMessage, bool) {
	if len(in) == 0 || len(in) > maxHomePrefsBytes {
		return nil, false
	}
	var probe map[string]json.RawMessage
	if json.Unmarshal(in, &probe) != nil || probe == nil {
		return nil, false
	}
	if len(probe) == 0 {
		return nil, true
	}
	return append(json.RawMessage(nil), in...), true
}

func isHexColor(v string) bool {
	if len(v) != 7 || v[0] != '#' {
		return false
	}
	for _, c := range v[1:] {
		if !(c >= '0' && c <= '9' || c >= 'a' && c <= 'f' || c >= 'A' && c <= 'F') {
			return false
		}
	}
	return true
}

func normalizeHomeSettings(in HomeTabSettings) HomeTabSettings {
	out := HomeTabSettings{Template: "desk", Background: "paper"}
	if next, ok := legacyHomeTemplates[in.Template]; ok {
		out.Template = next
	} else if homeTemplates[in.Template] {
		out.Template = in.Template
	}
	if next, ok := legacyHomeBackgrounds[in.Background]; ok {
		out.Background = next
	} else if homeBackgrounds[in.Background] {
		out.Background = in.Background
	}
	if isHexColor(in.Color) {
		out.Color = strings.ToLower(in.Color)
	}
	if g := in.Gradient; g != nil && isHexColor(g.From) && isHexColor(g.To) {
		kind := "linear"
		if g.Kind == "radial" {
			kind = "radial"
		}
		angle := ((g.Angle % 360) + 360) % 360
		out.Gradient = &HomeGradient{From: strings.ToLower(g.From), To: strings.ToLower(g.To), Angle: angle, Kind: kind}
	}
	if a := in.ASCII; a != nil {
		speed := a.Speed
		if speed < 0.25 || speed > 3 {
			speed = 1
		}
		ascii := &HomeASCII{Speed: speed, Still: a.Still}
		if isHexColor(a.Ink) {
			ascii.Ink = strings.ToLower(a.Ink)
		}
		if a.Density == "fine" || a.Density == "large" {
			ascii.Density = a.Density
		}
		if a.Veil != nil && *a.Veil >= 0 && *a.Veil <= 0.8 {
			veil := *a.Veil
			ascii.Veil = &veil
		}
		if a.Cursor != nil && !*a.Cursor {
			off := false
			ascii.Cursor = &off
		}
		out.ASCII = ascii
	}
	if len(in.Custom) > 0 && len(in.Custom) <= maxHomeCustomBytes {
		var probe map[string]json.RawMessage
		if json.Unmarshal(in.Custom, &probe) == nil && probe != nil {
			out.Custom = append(json.RawMessage(nil), in.Custom...)
		}
	}
	if out.Template == "custom" && homeViewID.MatchString(in.View) {
		out.View = in.View
	}
	if out.Background == "custom-color" && out.Color == "" {
		out.Background = "paper"
	}
	if out.Background == "custom-gradient" && out.Gradient == nil {
		out.Background = "paper"
	}
	return out
}

// normalizeHomeTabs keeps appearance settings only for Home tabs that are
// actually open, filling defaults for new tabs and dropping stale entries.
func normalizeHomeTabs(tabs []string, in map[string]HomeTabSettings) map[string]HomeTabSettings {
	out := make(map[string]HomeTabSettings)
	for _, tab := range tabs {
		if !isHomeTabID(tab) {
			continue
		}
		out[tab] = normalizeHomeSettings(in[tab])
	}
	return out
}

// normalizeTabState keeps known page tabs and reserved Home and browser tabs, removes
// duplicates, and guarantees that a workspace always has at least one tab.
func normalizeTabState(tabs []string, active string, valid map[string]bool) ([]string, string) {
	seen := make(map[string]bool, len(tabs))
	clean := make([]string, 0, len(tabs))
	for _, id := range tabs {
		if len(clean) >= 50 {
			break
		}
		if !valid[id] && !isVirtualTabID(id) {
			continue
		}
		if seen[id] {
			continue
		}
		clean = append(clean, id)
		seen[id] = true
	}
	if len(clean) == 0 {
		clean = append(clean, newHomeTabID())
		seen[clean[0]] = true
	}
	if !seen[active] {
		active = clean[0]
	}
	return clean, active
}

// SaveUITabs persists open tabs, the active tab, and the pane layout for a
// workspace. Tabs may be page IDs or reserved Home tab IDs; active is the
// active tab, not necessarily a page. layout is opaque JSON owned by the
// frontend and is stored only when it is well-formed. homeViews is the
// workspace's saved custom Home views (an opaque JSON array owned by the
// frontend); it is replaced only when it is a bounded JSON array. homePrefs is
// the workspace's Home preferences (an opaque JSON object owned by the
// frontend), replaced only when it is a bounded JSON object.
func (s *Store) SaveUITabs(workspaceID string, tabs []string, active string, homeTabs map[string]HomeTabSettings, layout string, homeViews json.RawMessage, homePrefs json.RawMessage) error {
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return err
	}
	valid := map[string]bool{}
	rows, err := ws.DB.Query(`SELECT id FROM pages WHERE deleted_at IS NULL`)
	if err != nil {
		return err
	}
	for rows.Next() {
		var id string
		_ = rows.Scan(&id)
		valid[id] = true
	}
	rows.Close()
	clean, active := normalizeTabState(tabs, active, valid)
	if layout != "" && !json.Valid([]byte(layout)) {
		layout = ""
	}
	views, viewsOK := normalizeHomeViews(homeViews)
	prefs, prefsOK := normalizeHomePrefs(homePrefs)
	if !viewsOK || !prefsOK {
		prev, err := loadUISettings(ws.DB)
		if err != nil {
			return err
		}
		if !viewsOK {
			views = prev.HomeViews
		}
		if !prefsOK {
			prefs = prev.HomePrefs
		}
	}
	raw, _ := json.Marshal(UISettings{Tabs: clean, ActiveTabID: active, ActivePageID: activePageForTab(active), HomeTabs: normalizeHomeTabs(clean, homeTabs), Layout: layout, HomeViews: views, HomePrefs: prefs})
	_, err = ws.DB.Exec(`INSERT INTO workspace_settings(key,value) VALUES('ui',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, string(raw))
	return err
}

func loadUISettings(db *sql.DB) (UISettings, error) {
	var raw string
	if err := db.QueryRow(`SELECT value FROM workspace_settings WHERE key='ui'`).Scan(&raw); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return UISettings{Tabs: []string{}}, nil
		}
		return UISettings{Tabs: []string{}}, err
	}
	var ui UISettings
	if err := json.Unmarshal([]byte(raw), &ui); err != nil {
		return UISettings{Tabs: []string{}}, nil
	}
	if ui.Tabs == nil {
		ui.Tabs = []string{}
	}
	if ui.ActiveTabID == "" {
		ui.ActiveTabID = ui.ActivePageID
	}
	if ui.ActiveTabID == "" && len(ui.Tabs) > 0 {
		ui.ActiveTabID = ui.Tabs[0]
	}
	return ui, nil
}

func removeFromTabs(tx *sql.Tx, pageID string) error {
	return removeFromTabsMany(tx, []string{pageID})
}

func removeFromTabsMany(tx *sql.Tx, pageIDs []string) error {
	if len(pageIDs) == 0 {
		return nil
	}
	var raw string
	if err := tx.QueryRow(`SELECT value FROM workspace_settings WHERE key='ui'`).Scan(&raw); err != nil {
		return nil
	}
	var ui UISettings
	if err := json.Unmarshal([]byte(raw), &ui); err != nil {
		return nil
	}
	doomed := make(map[string]bool, len(pageIDs))
	for _, id := range pageIDs {
		doomed[id] = true
	}
	out := make([]string, 0, len(ui.Tabs))
	for _, id := range ui.Tabs {
		if !doomed[id] {
			out = append(out, id)
		}
	}
	if len(out) == 0 {
		out = append(out, newHomeTabID())
	}
	activeTab := ui.ActiveTabID
	if activeTab == "" {
		activeTab = ui.ActivePageID
	}
	present := false
	for _, id := range out {
		if id == activeTab {
			present = true
			break
		}
	}
	if !present {
		activeTab = out[0]
	}
	ui.Tabs = out
	ui.ActiveTabID = activeTab
	ui.ActivePageID = activePageForTab(activeTab)
	ui.HomeTabs = normalizeHomeTabs(out, ui.HomeTabs)
	b, _ := json.Marshal(ui)
	_, err := tx.Exec(`UPDATE workspace_settings SET value=? WHERE key='ui'`, string(b))
	return err
}

func liveSubtreeIDs(tx *sql.Tx, rootID string) ([]string, error) {
	rows, err := tx.Query(`WITH RECURSIVE sub(id) AS (
		SELECT id FROM pages WHERE id=? AND deleted_at IS NULL
		UNION ALL
		SELECT p.id FROM pages p JOIN sub ON p.parent_id=sub.id WHERE p.deleted_at IS NULL
	) SELECT id FROM sub`, rootID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}

func trashCohortIDs(tx *sql.Tx, rootID, deletedAt string) ([]string, error) {
	rows, err := tx.Query(`WITH RECURSIVE sub(id) AS (
		SELECT id FROM pages WHERE id=? AND deleted_at=?
		UNION ALL
		SELECT p.id FROM pages p JOIN sub ON p.parent_id=sub.id WHERE p.deleted_at=?
	) SELECT id FROM sub`, rootID, deletedAt, deletedAt)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}

func deletePages(tx *sql.Tx, ids []string) error {
	if len(ids) == 0 {
		return nil
	}
	args := make([]any, len(ids))
	for i, id := range ids {
		args[i] = id
	}
	marks := strings.TrimSuffix(strings.Repeat("?,", len(ids)), ",")
	if _, err := tx.Exec(`DELETE FROM page_links WHERE source_page_id IN (`+marks+`) OR target_page_id IN (`+marks+`)`, append(args, args...)...); err != nil {
		return err
	}
	for _, stmt := range []string{
		`DELETE FROM favorites WHERE page_id IN (` + marks + `)`,
		`DELETE FROM recent WHERE page_id IN (` + marks + `)`,
		`DELETE FROM tabs WHERE page_id IN (` + marks + `)`,
		`DELETE FROM page_versions WHERE page_id IN (` + marks + `)`,
	} {
		if _, err := tx.Exec(stmt, args...); err != nil {
			return err
		}
	}
	if _, err := tx.Exec(`DELETE FROM pages WHERE id IN (`+marks+`)`, args...); err != nil {
		return err
	}
	return removeFromTabsMany(tx, ids)
}

func indexLinks(tx *sql.Tx, pageID, docJSON, now string) error {
	analysis, err := blocknote.Analyze(docJSON)
	if err != nil {
		return err
	}
	for _, targetID := range analysis.Backlinks {
		if targetID == pageID {
			continue
		}
		if _, err := tx.Exec(`INSERT OR IGNORE INTO page_links(source_page_id,target_page_id,created_at) VALUES(?,?,?)`, pageID, targetID, now); err != nil {
			return err
		}
	}
	return nil
}

func cloneChildren(tx *sql.Tx, sourceParentID, newParentID, now string, idMap map[string]string) error {
	type childPage struct {
		id, title, icon, cover, docJSON, textContent, kind, data string
		position                                                 float64
	}
	rows, err := tx.Query(`SELECT id,title,icon,cover,position,doc_json,text_content,kind,data FROM pages WHERE parent_id=? AND deleted_at IS NULL ORDER BY position,title COLLATE NOCASE`, sourceParentID)
	if err != nil {
		return err
	}
	var children []childPage
	for rows.Next() {
		var c childPage
		if err := rows.Scan(&c.id, &c.title, &c.icon, &c.cover, &c.position, &c.docJSON, &c.textContent, &c.kind, &c.data); err != nil {
			rows.Close()
			return err
		}
		children = append(children, c)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	for _, c := range children {
		newID := "pg_" + randomHex(8)
		if _, err := tx.Exec(`INSERT INTO pages(id,parent_id,title,icon,cover,position,doc_json,text_content,revision,created_at,updated_at,kind,data) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
			newID, newParentID, c.title, c.icon, c.cover, c.position, c.docJSON, c.textContent, 1, now, now, c.kind, c.data); err != nil {
			return err
		}
		if err := indexLinks(tx, newID, c.docJSON, now); err != nil {
			return err
		}
		idMap[c.id] = newID
		if err := cloneChildren(tx, c.id, newID, now, idMap); err != nil {
			return err
		}
	}
	return nil
}

// remapDatabaseBlocks points inline database blocks in a duplicated subtree at
// the duplicated databases instead of the originals, and rewrites page ids in
// the copies' structured data (relation values between copied rows, a copied
// database's relation targets) so the copy links to itself, not the original.
func remapDatabaseBlocks(tx *sql.Tx, idMap map[string]string) error {
	if len(idMap) < 2 {
		return nil
	}
	for _, newID := range idMap {
		var doc, data string
		if err := tx.QueryRow(`SELECT doc_json,data FROM pages WHERE id=?`, newID).Scan(&doc, &data); err != nil {
			return err
		}
		next := doc
		if strings.Contains(doc, "databaseId") {
			for oldID, mapped := range idMap {
				next = strings.ReplaceAll(next, `"databaseId":"`+oldID+`"`, `"databaseId":"`+mapped+`"`)
			}
		}
		nextData := data
		if data != "" {
			for oldID, mapped := range idMap {
				nextData = strings.ReplaceAll(nextData, `"`+oldID+`"`, `"`+mapped+`"`)
			}
		}
		if next != doc || nextData != data {
			if _, err := tx.Exec(`UPDATE pages SET doc_json=?, data=? WHERE id=?`, next, nextData, newID); err != nil {
				return err
			}
		}
	}
	return nil
}

// PageTitles returns a resolver map for all live pages.
func (s *Store) PageTitles(workspaceID string) (map[string]string, error) {
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return nil, err
	}
	rows, err := ws.DB.Query(`SELECT id,title FROM pages WHERE deleted_at IS NULL`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]string{}
	for rows.Next() {
		var id, title string
		if err := rows.Scan(&id, &title); err == nil {
			out[id] = title
		}
	}
	return out, rows.Err()
}

// BuildMarkdown renders a page body with live page-link titles.
func (s *Store) BuildMarkdown(workspaceID, pageID string, assetURL func(string) string) (string, int64, error) {
	doc, err := s.LoadPageForExport(workspaceID, pageID)
	if err != nil {
		return "", 0, err
	}
	if doc.Kind == KindDatabase {
		rows, err := s.PageChildren(workspaceID, pageID)
		if err != nil {
			return "", 0, err
		}
		titles, _ := s.PageTitles(workspaceID)
		return databaseMarkdown(doc.Title, doc.Data, rows, titles), doc.Revision, nil
	}
	titles, err := s.PageTitles(workspaceID)
	if err != nil {
		return "", 0, err
	}
	md, err := blocknote.RenderMarkdown(doc.DocJSON, blocknote.RenderOptions{
		Title: doc.Title,
		ResolvePageTitle: func(id string) string {
			if t, ok := titles[id]; ok {
				return t
			}
			return "Missing page"
		},
		AssetURL: assetURL,
	})
	if err != nil {
		return "", 0, err
	}
	return md, doc.Revision, nil
}

// PageChildren returns direct children, used by export and tests.
func (s *Store) PageChildren(workspaceID, pageID string) ([]PageMeta, error) {
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return nil, err
	}
	rows, err := ws.DB.Query(`SELECT `+metaColumns+` FROM pages WHERE parent_id=? AND deleted_at IS NULL ORDER BY position`, pageID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []PageMeta
	for rows.Next() {
		var p PageMeta
		if err := rows.Scan(metaDest(&p)...); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

func hydrateAssetURLs(raw, workspaceID string) string {
	v, err := decodeAny(raw)
	if err != nil {
		return raw
	}
	prefix := "/__assets/" + workspaceID + "/"
	var walk func(any)
	walk = func(x any) {
		switch m := x.(type) {
		case map[string]any:
			if u, ok := m["url"].(string); ok && u != "" && !strings.HasPrefix(u, "/") && !strings.HasPrefix(u, "http") && !strings.HasPrefix(u, "data:") && !strings.HasPrefix(u, "blob:") {
				m["url"] = prefix + strings.TrimPrefix(u, "/")
			}
			for _, v := range m {
				walk(v)
			}
		case []any:
			for _, v := range m {
				walk(v)
			}
		}
	}
	walk(v)
	b, err := json.Marshal(v)
	if err != nil {
		return raw
	}
	return string(b)
}

func normalizeAssetURLs(raw, workspaceID string) string {
	prefix := "/__assets/" + workspaceID + "/"
	raw = strings.ReplaceAll(raw, prefix, "")
	return raw
}

func decodeAny(raw string) (any, error) {
	var v any
	if err := json.Unmarshal([]byte(raw), &v); err != nil {
		return nil, err
	}
	return v, nil
}
