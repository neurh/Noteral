package store

import (
	"database/sql"
	"fmt"
	"log"
	"strconv"
	"time"
)

// TrashRetentionChoices are the allowed automatic-emptying policies, in days.
// 0 means trash is never emptied automatically, which is the default so an
// upgrade never deletes anything on its own.
var TrashRetentionChoices = []int{0, 30, 90}

const trashRetentionKey = "trash_retention_days"

// TrashRetentionDays is how many days a page stays in the trash before it is
// deleted for good. 0 means never.
func (s *Store) TrashRetentionDays() int {
	s.appMu.Lock()
	defer s.appMu.Unlock()
	var raw string
	if err := s.appDB.QueryRow(`SELECT value FROM app_settings WHERE key=?`, trashRetentionKey).Scan(&raw); err != nil {
		return 0
	}
	n, err := strconv.Atoi(raw)
	if err != nil || !validTrashRetention(n) {
		return 0
	}
	return n
}

// SetTrashRetentionDays saves the automatic-emptying policy.
func (s *Store) SetTrashRetentionDays(days int) error {
	if !validTrashRetention(days) {
		return fmt.Errorf("trash can be emptied automatically after 30 or 90 days, or never")
	}
	s.appMu.Lock()
	defer s.appMu.Unlock()
	_, err := s.appDB.Exec(`INSERT INTO app_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, trashRetentionKey, strconv.Itoa(days))
	return err
}

func validTrashRetention(days int) bool {
	for _, choice := range TrashRetentionChoices {
		if days == choice {
			return true
		}
	}
	return false
}

// PurgeTrashOlderThan permanently deletes pages that went to the trash before
// cutoff, together with every trashed page below them (even ones trashed
// later), so nothing is left orphaned in the trash. Live pages are never
// touched. It returns how many pages were deleted.
func (s *Store) PurgeTrashOlderThan(workspaceID string, cutoff time.Time) (int, error) {
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return 0, err
	}
	tx, err := ws.DB.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	rows, err := tx.Query(`SELECT id,parent_id,deleted_at FROM pages WHERE deleted_at IS NOT NULL AND deleted_at<>''`)
	if err != nil {
		return 0, err
	}
	type trashed struct {
		parentID string
		expired  bool
	}
	trash := map[string]trashed{}
	children := map[string][]string{}
	for rows.Next() {
		var id, parentID, deletedAt string
		if err := rows.Scan(&id, &parentID, &deletedAt); err != nil {
			rows.Close()
			return 0, err
		}
		at, perr := time.Parse(time.RFC3339Nano, deletedAt)
		// A timestamp that does not parse is kept: never delete on a guess.
		trash[id] = trashed{parentID: parentID, expired: perr == nil && at.Before(cutoff)}
		children[parentID] = append(children[parentID], id)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return 0, err
	}
	selected := map[string]bool{}
	var walk func(id string)
	walk = func(id string) {
		if selected[id] {
			return
		}
		selected[id] = true
		for _, child := range children[id] {
			walk(child)
		}
	}
	for id, page := range trash {
		if page.expired {
			walk(id)
		}
	}
	if len(selected) == 0 {
		return 0, tx.Commit()
	}
	ids := make([]string, 0, len(selected))
	parents := map[string]bool{}
	for id := range selected {
		ids = append(ids, id)
		if parent := trash[id].parentID; !selected[parent] {
			parents[parent] = true
		}
	}
	if err := purgePages(tx, ids, parents); err != nil {
		return 0, err
	}
	if err := tx.Commit(); err != nil {
		return 0, err
	}
	return len(ids), nil
}

// purgePages deletes trashed pages for good and closes the gaps they leave
// among the siblings under each of parents.
func purgePages(tx *sql.Tx, ids []string, parents map[string]bool) error {
	if len(ids) == 0 {
		return nil
	}
	if err := deletePages(tx, ids); err != nil {
		return err
	}
	for parentID := range parents {
		if err := renumberSiblings(tx, parentID); err != nil {
			return err
		}
	}
	return nil
}

// purgeExpiredTrash applies the retention policy to every workspace. It runs
// from the daily maintenance pass, after that day's backup.
func (s *Store) purgeExpiredTrash() {
	days := s.TrashRetentionDays()
	if days <= 0 {
		return
	}
	workspaces, err := s.ListWorkspaces()
	if err != nil {
		log.Printf("noteral: list workspaces for trash cleanup: %v", err)
		return
	}
	cutoff := time.Now().AddDate(0, 0, -days)
	for _, w := range workspaces {
		if s.backupCtx.Err() != nil {
			return
		}
		n, err := s.PurgeTrashOlderThan(w.ID, cutoff)
		if err != nil {
			log.Printf("noteral: empty old trash in %s: %v", w.ID, err)
			continue
		}
		if n > 0 {
			log.Printf("noteral: deleted %d page(s) that were in the trash for over %d days in %s", n, days, w.ID)
			s.notifyTrashPurged(w.ID)
		}
	}
}

// SetOnTrashPurged sets the function told, from the maintenance goroutine,
// each time trash retention deletes pages from a workspace's trash, so an
// open window can refresh its trash list. nil clears it.
func (s *Store) SetOnTrashPurged(fn func(workspaceID string)) {
	s.hookMu.Lock()
	s.onTrashPurged = fn
	s.hookMu.Unlock()
}

func (s *Store) notifyTrashPurged(workspaceID string) {
	s.hookMu.Lock()
	fn := s.onTrashPurged
	s.hookMu.Unlock()
	if fn != nil {
		fn(workspaceID)
	}
}

// ListTrashContents returns the trashed pages that sit inside another
// trashed page (the contents of each trashed folder, database or page), so
// the trash can show a deleted folder's pages and restore them one by one.
// ListTrash has the top pages; together they are the whole trash.
func (s *Store) ListTrashContents(workspaceID string) ([]PageMeta, error) {
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return nil, err
	}
	rows, err := ws.DB.Query(`SELECT ` + metaColumnsP + `,p.deleted_at
		FROM pages p
		WHERE p.deleted_at IS NOT NULL
		  AND EXISTS (SELECT 1 FROM pages parent WHERE parent.id=p.parent_id AND parent.deleted_at IS NOT NULL)
		ORDER BY p.parent_id, p.position`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PageMeta{}
	for rows.Next() {
		var p PageMeta
		if err := rows.Scan(append(metaDest(&p), &p.DeletedAt)...); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// ListTrash returns the workspace's trash as the sidebar shows it: each
// deleted subtree once, by its top page, most recently deleted first.
func (s *Store) ListTrash(workspaceID string) ([]PageMeta, error) {
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return nil, err
	}
	trash, err := listTrash(ws.DB)
	if err != nil {
		return nil, err
	}
	if trash == nil {
		trash = []PageMeta{}
	}
	return trash, nil
}
