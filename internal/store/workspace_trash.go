package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"syscall"
	"time"
)

// Deleting a workspace never removes files. The workspace folder (database and
// attachments) is moved into DeletedWorkspacesDir with a small manifest, and
// can be put back with RestoreDeletedWorkspace until it is deleted forever.

const deletedManifestName = "deleted.json"

// deletedEntryPattern is "<unix millis>-<workspace id>"; it is the only shape
// accepted from the UI, so an entry ID can never point outside the folder.
var deletedEntryPattern = regexp.MustCompile(`^([0-9]{10,16})-([a-z][a-z0-9_-]{1,80})$`)

// DeletedWorkspace is one workspace waiting in Deleted workspaces.
type DeletedWorkspace struct {
	ID          string `json:"id"`
	WorkspaceID string `json:"workspaceId"`
	Name        string `json:"name"`
	CreatedAt   string `json:"createdAt"`
	DeletedAt   string `json:"deletedAt"`
	PageCount   int    `json:"pageCount"`
	Size        int64  `json:"size"`
	// path is the chosen folder the workspace lived in, if any; restoring
	// puts it back there when that folder is still free.
	path string
}

type deletedManifest struct {
	WorkspaceID string `json:"workspaceId"`
	Name        string `json:"name"`
	CreatedAt   string `json:"createdAt"`
	DeletedAt   string `json:"deletedAt"`
	PageCount   int    `json:"pageCount"`
	Path        string `json:"path,omitempty"`
}

// DeletedWorkspacesDir holds workspaces removed from the workspace list.
func (s *Store) DeletedWorkspacesDir() string {
	return filepath.Join(s.info.Root, "deleted-workspaces")
}

func (s *Store) deletedEntryPath(entryID string) (string, error) {
	if !deletedEntryPattern.MatchString(entryID) {
		return "", errors.New("deleted workspace not found")
	}
	return filepath.Join(s.DeletedWorkspacesDir(), entryID), nil
}

// DeleteWorkspace removes a workspace from the list and moves its folder into
// Deleted workspaces. The last remaining workspace cannot be deleted.
func (s *Store) DeleteWorkspace(id string) (DeletedWorkspace, error) {
	if !idPattern.MatchString(id) {
		return DeletedWorkspace{}, fmt.Errorf("invalid workspace id")
	}
	// A backup copies every listed workspace; let one in flight finish first
	// so it never reads a database that is being closed and moved.
	s.backupMu.Lock()
	defer s.backupMu.Unlock()

	s.appMu.Lock()
	var count int
	if err := s.appDB.QueryRow(`SELECT COUNT(*) FROM workspaces`).Scan(&count); err != nil {
		s.appMu.Unlock()
		return DeletedWorkspace{}, err
	}
	var w Workspace
	var position int
	err := s.appDB.QueryRow(`SELECT id,name,created_at,updated_at,last_opened_at,position FROM workspaces WHERE id=?`, id).
		Scan(&w.ID, &w.Name, &w.CreatedAt, &w.UpdatedAt, &w.LastOpenedAt, &position)
	s.appMu.Unlock()
	if errors.Is(err, sql.ErrNoRows) {
		return DeletedWorkspace{}, fmt.Errorf("workspace not found")
	}
	if err != nil {
		return DeletedWorkspace{}, err
	}
	if count <= 1 {
		return DeletedWorkspace{}, fmt.Errorf("you can't delete your only workspace — create another one first")
	}

	if ws, err := s.workspace(id); err == nil {
		_ = ws.DB.QueryRow(`SELECT COUNT(*) FROM pages WHERE deleted_at IS NULL`).Scan(&w.PageCount)
	}

	if err := os.MkdirAll(s.DeletedWorkspacesDir(), 0o755); err != nil {
		return DeletedWorkspace{}, fmt.Errorf("prepare deleted workspaces folder: %w", err)
	}
	now := time.Now()
	entryID := strconv.FormatInt(now.UnixMilli(), 10) + "-" + id
	entry := filepath.Join(s.DeletedWorkspacesDir(), entryID)
	root := s.info.WorkspaceRoot(id)
	manifest := deletedManifest{WorkspaceID: id, Name: w.Name, CreatedAt: w.CreatedAt, DeletedAt: now.UTC().Format(time.RFC3339Nano), PageCount: w.PageCount, Path: s.info.CustomWorkspaceRoot(id)}

	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return DeletedWorkspace{}, errors.New("store is closed")
	}
	s.gone[id] = true
	if ws, ok := s.workspaces[id]; ok {
		_, _ = ws.DB.Exec("PRAGMA wal_checkpoint(TRUNCATE)")
		_ = ws.DB.Close()
		delete(s.workspaces, id)
	}
	moveErr := writeDeletedManifest(root, manifest)
	if moveErr == nil {
		if moveErr = moveDir(root, entry); moveErr != nil {
			_ = os.Remove(filepath.Join(root, deletedManifestName))
		}
	}
	if moveErr != nil {
		delete(s.gone, id)
		s.mu.Unlock()
		return DeletedWorkspace{}, fmt.Errorf("move workspace to Deleted workspaces: %w", moveErr)
	}
	s.mu.Unlock()

	s.appMu.Lock()
	tx, err := s.appDB.Begin()
	if err == nil {
		_, err = tx.Exec(`DELETE FROM workspaces WHERE id=?`, id)
		if err == nil {
			_, err = tx.Exec(`UPDATE app_settings SET value=(SELECT id FROM workspaces ORDER BY last_opened_at DESC LIMIT 1) WHERE key='last_workspace' AND value=?`, id)
		}
		if err == nil {
			err = tx.Commit()
		} else {
			_ = tx.Rollback()
		}
	}
	s.appMu.Unlock()
	if err != nil {
		// Put the folder back so the workspace is exactly as it was.
		s.mu.Lock()
		if moveDir(entry, root) == nil {
			_ = os.Remove(filepath.Join(root, deletedManifestName))
			delete(s.gone, id)
		}
		s.mu.Unlock()
		return DeletedWorkspace{}, fmt.Errorf("remove workspace from list: %w", err)
	}
	s.info.SetWorkspaceRoot(id, "")
	log.Printf("noteral: moved workspace %s to %s", id, entry)
	return DeletedWorkspace{ID: entryID, WorkspaceID: id, Name: w.Name, CreatedAt: w.CreatedAt, DeletedAt: manifest.DeletedAt, PageCount: w.PageCount, Size: treeSize(entry)}, nil
}

func writeDeletedManifest(dir string, m deletedManifest) error {
	if _, err := os.Stat(dir); err != nil {
		return err
	}
	b, _ := json.MarshalIndent(m, "", "  ")
	return os.WriteFile(filepath.Join(dir, deletedManifestName), b, 0o644)
}

// ListDeletedWorkspaces returns deleted workspaces, most recently deleted first.
func (s *Store) ListDeletedWorkspaces() ([]DeletedWorkspace, error) {
	entries, err := os.ReadDir(s.DeletedWorkspacesDir())
	if errors.Is(err, fs.ErrNotExist) {
		return []DeletedWorkspace{}, nil
	}
	if err != nil {
		return nil, err
	}
	out := []DeletedWorkspace{}
	for _, e := range entries {
		if !e.IsDir() {
			continue
		}
		item, ok := s.readDeleted(e.Name())
		if ok {
			out = append(out, item)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID > out[j].ID })
	return out, nil
}

func (s *Store) readDeleted(entryID string) (DeletedWorkspace, bool) {
	m := deletedEntryPattern.FindStringSubmatch(entryID)
	if m == nil {
		return DeletedWorkspace{}, false
	}
	dir := filepath.Join(s.DeletedWorkspacesDir(), entryID)
	if _, err := os.Stat(filepath.Join(dir, "workspace.db")); err != nil {
		return DeletedWorkspace{}, false
	}
	item := DeletedWorkspace{ID: entryID, WorkspaceID: m[2], Name: m[2]}
	if ms, err := strconv.ParseInt(m[1], 10, 64); err == nil {
		item.DeletedAt = time.UnixMilli(ms).UTC().Format(time.RFC3339Nano)
	}
	if b, err := os.ReadFile(filepath.Join(dir, deletedManifestName)); err == nil {
		var man deletedManifest
		if json.Unmarshal(b, &man) == nil && man.WorkspaceID == m[2] {
			item.Name = cleanWorkspaceName(man.Name)
			item.CreatedAt = man.CreatedAt
			if man.DeletedAt != "" {
				item.DeletedAt = man.DeletedAt
			}
			item.PageCount = man.PageCount
			item.path = man.Path
		}
	}
	item.Size = treeSize(dir)
	return item, true
}

// RestoreDeletedWorkspace moves a deleted workspace back into the workspace
// list under its old name. It keeps its old ID unless that is taken again.
func (s *Store) RestoreDeletedWorkspace(entryID string) (Workspace, error) {
	entry, err := s.deletedEntryPath(entryID)
	if err != nil {
		return Workspace{}, err
	}
	item, ok := s.readDeleted(entryID)
	if !ok {
		return Workspace{}, errors.New("deleted workspace not found")
	}
	id := item.WorkspaceID
	s.appMu.Lock()
	var taken int
	err = s.appDB.QueryRow(`SELECT COUNT(*) FROM workspaces WHERE id=?`, id).Scan(&taken)
	s.appMu.Unlock()
	if err != nil {
		return Workspace{}, err
	}
	if _, statErr := os.Stat(s.info.DefaultWorkspaceRoot(id)); taken > 0 || statErr == nil {
		id = "ws_" + randomHex(8)
	}
	// A workspace from a chosen folder goes back there if that folder is
	// still free and its parent still exists; otherwise to the default place.
	root, custom := s.info.DefaultWorkspaceRoot(id), ""
	if item.path != "" {
		if _, err := os.Lstat(item.path); errors.Is(err, fs.ErrNotExist) {
			if st, err := os.Stat(filepath.Dir(item.path)); err == nil && st.IsDir() {
				root, custom = item.path, item.path
			}
		}
	}
	if err := os.MkdirAll(filepath.Dir(root), 0o755); err != nil {
		return Workspace{}, err
	}

	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return Workspace{}, errors.New("store is closed")
	}
	if err := moveDir(entry, root); err != nil {
		s.mu.Unlock()
		return Workspace{}, fmt.Errorf("move workspace back: %w", err)
	}
	s.info.SetWorkspaceRoot(id, custom)
	putBack := func(cause error) (Workspace, error) {
		if ws, ok := s.workspaces[id]; ok {
			_ = ws.DB.Close()
			delete(s.workspaces, id)
		}
		s.info.SetWorkspaceRoot(id, "")
		_ = moveDir(root, entry)
		return Workspace{}, cause
	}
	delete(s.gone, id)
	ws, err := s.openWorkspaceLocked(id, false)
	if err != nil {
		defer s.mu.Unlock()
		return putBack(fmt.Errorf("open restored workspace: %w", err))
	}
	var check string
	if err := ws.DB.QueryRow(`PRAGMA quick_check`).Scan(&check); err != nil || check != "ok" {
		if err == nil {
			err = errors.New(check)
		}
		defer s.mu.Unlock()
		return putBack(fmt.Errorf("workspace is damaged: %w", err))
	}
	var pages int
	_ = ws.DB.QueryRow(`SELECT COUNT(*) FROM pages WHERE deleted_at IS NULL`).Scan(&pages)
	s.mu.Unlock()

	now := nowString()
	created := item.CreatedAt
	if created == "" {
		created = now
	}
	name := cleanWorkspaceName(item.Name)
	s.appMu.Lock()
	_, err = s.appDB.Exec(`INSERT INTO workspaces(id,name,created_at,updated_at,last_opened_at,position,path) VALUES(?,?,?,?,?,(SELECT COALESCE(MAX(position),0)+1 FROM workspaces),?)`, id, name, created, now, now, custom)
	s.appMu.Unlock()
	if err != nil {
		s.mu.Lock()
		defer s.mu.Unlock()
		return putBack(err)
	}
	_ = os.Remove(filepath.Join(root, deletedManifestName))
	log.Printf("noteral: restored deleted workspace %s as %s", entryID, id)
	return Workspace{ID: id, Name: name, CreatedAt: created, UpdatedAt: now, LastOpenedAt: now, PageCount: pages, Path: custom}, nil
}

// moveDir renames src to dst. A workspace in a chosen folder can sit on
// another drive than the app data folder, where a rename cannot cross, so it
// then copies the folder and removes the original only once the copy is
// complete.
func moveDir(src, dst string) error {
	err := os.Rename(src, dst)
	if err == nil {
		return nil
	}
	if !crossDevice(err) {
		return err
	}
	if _, statErr := os.Lstat(dst); statErr == nil {
		return err
	}
	if _, _, copyErr := copyTree(context.Background(), src, dst); copyErr != nil {
		_ = os.RemoveAll(dst)
		return copyErr
	}
	return os.RemoveAll(src)
}

// PurgeDeletedWorkspace permanently removes a deleted workspace's folder.
func (s *Store) PurgeDeletedWorkspace(entryID string) error {
	entry, err := s.deletedEntryPath(entryID)
	if err != nil {
		return err
	}
	if _, ok := s.readDeleted(entryID); !ok {
		return errors.New("deleted workspace not found")
	}
	if err := os.RemoveAll(entry); err != nil {
		return fmt.Errorf("delete forever: %w", err)
	}
	log.Printf("noteral: permanently deleted %s", entry)
	return nil
}

// deletedAssetsDir finds the attachments of a workspace that was deleted, so
// restoring it from a backup still brings its images along.
func (s *Store) deletedAssetsDir(workspaceID string) string {
	entries, err := os.ReadDir(s.DeletedWorkspacesDir())
	if err != nil {
		return ""
	}
	best := ""
	for _, e := range entries {
		m := deletedEntryPattern.FindStringSubmatch(e.Name())
		if m == nil || m[2] != workspaceID || !e.IsDir() {
			continue
		}
		if e.Name() > best {
			best = e.Name()
		}
	}
	if best == "" {
		return ""
	}
	return filepath.Join(s.DeletedWorkspacesDir(), best, "assets")
}

func treeSize(dir string) int64 {
	var total int64
	_ = filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		if info, err := d.Info(); err == nil {
			total += info.Size()
		}
		return nil
	})
	return total
}

// crossDevice reports a rename that failed only because src and dst are on
// different drives.
func crossDevice(err error) bool {
	var errno syscall.Errno
	if !errors.As(err, &errno) {
		return false
	}
	if runtime.GOOS == "windows" {
		return errno == 17 // ERROR_NOT_SAME_DEVICE
	}
	return errno == syscall.EXDEV
}
