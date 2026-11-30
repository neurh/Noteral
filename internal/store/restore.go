package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

// BackupWorkspace describes one workspace database inside a backup.
type BackupWorkspace struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	PageCount int    `json:"pageCount"`
	SizeBytes int64  `json:"sizeBytes"`
	// Attachments is how many attachment files the backup holds for this
	// workspace, or -1 for backups written before attachments were included.
	Attachments int `json:"attachments"`
	// Exists reports whether the workspace is still in the live library.
	Exists bool `json:"exists"`
}

// BackupInfo describes one snapshot directory in BackupsDir.
type BackupInfo struct {
	ID         string            `json:"id"`
	CreatedAt  string            `json:"createdAt"`
	Manual     bool              `json:"manual"`
	SizeBytes  int64             `json:"sizeBytes"`
	Workspaces []BackupWorkspace `json:"workspaces"`
}

type backupManifest struct {
	CreatedAt  string            `json:"createdAt"`
	Workspaces map[string]string `json:"workspaces"`
	PageCounts map[string]int    `json:"pageCounts"`
	// Attachments is absent in backups written before attachments were kept.
	Attachments map[string]backupAssets `json:"attachments"`
}

// parseBackupName recognises the two directory layouts backups are written
// with. Anything else in BackupsDir (temp dirs, user folders) is ignored.
func parseBackupName(name string) (time.Time, bool, bool) {
	if t, err := time.ParseInLocation(manualBackupLayout, name, time.Local); err == nil {
		return t, true, true
	}
	if t, err := time.ParseInLocation(dailyBackupLayout, name, time.Local); err == nil {
		return t, false, true
	}
	return time.Time{}, false, false
}

// ListBackups returns the complete snapshots on disk, newest first.
func (s *Store) ListBackups() ([]BackupInfo, error) {
	entries, err := os.ReadDir(s.info.BackupsDir)
	if errors.Is(err, fs.ErrNotExist) {
		return []BackupInfo{}, nil
	}
	if err != nil {
		return nil, err
	}
	out := []BackupInfo{}
	for _, e := range entries {
		if !e.IsDir() {
			continue
		}
		if _, _, ok := parseBackupName(e.Name()); !ok {
			continue
		}
		info, err := s.readBackupInfo(e.Name())
		if err != nil {
			continue // incomplete or unreadable; never offer it for restore
		}
		out = append(out, info)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].CreatedAt > out[j].CreatedAt })
	return out, nil
}

func (s *Store) readBackupInfo(name string) (BackupInfo, error) {
	when, manual, ok := parseBackupName(name)
	if !ok {
		return BackupInfo{}, fmt.Errorf("backup not found")
	}
	dir := filepath.Join(s.info.BackupsDir, name)
	appStat, err := os.Stat(filepath.Join(dir, "noteral.db"))
	if err != nil {
		return BackupInfo{}, fmt.Errorf("backup not found")
	}
	var manifest backupManifest
	if raw, err := os.ReadFile(filepath.Join(dir, "manifest.json")); err == nil {
		_ = json.Unmarshal(raw, &manifest)
	}
	info := BackupInfo{ID: name, Manual: manual, SizeBytes: appStat.Size(), Workspaces: []BackupWorkspace{}}
	info.CreatedAt = manifest.CreatedAt
	if info.CreatedAt == "" {
		info.CreatedAt = when.UTC().Format(time.RFC3339Nano)
	}
	live := s.liveWorkspaceIDs()
	files, _ := os.ReadDir(filepath.Join(dir, "workspaces"))
	for _, f := range files {
		id, isDB := strings.CutSuffix(f.Name(), ".db")
		if f.IsDir() || !isDB || !idPattern.MatchString(id) {
			continue
		}
		st, err := f.Info()
		if err != nil {
			continue
		}
		ws := BackupWorkspace{ID: id, Name: manifest.Workspaces[id], SizeBytes: st.Size(), Attachments: -1, Exists: live[id]}
		if a, ok := manifest.Attachments[id]; ok {
			ws.Attachments = a.Files
		}
		if ws.Name == "" {
			ws.Name = id
		}
		if n, ok := manifest.PageCounts[id]; ok {
			ws.PageCount = n
		} else {
			ws.PageCount = countBackupPages(filepath.Join(dir, "workspaces", f.Name()))
		}
		info.SizeBytes += st.Size()
		info.Workspaces = append(info.Workspaces, ws)
	}
	return info, nil
}

func (s *Store) liveWorkspaceIDs() map[string]bool {
	out := map[string]bool{}
	s.appMu.Lock()
	defer s.appMu.Unlock()
	rows, err := s.appDB.Query(`SELECT id FROM workspaces`)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		if rows.Scan(&id) == nil {
			out[id] = true
		}
	}
	return out
}

// countBackupPages reads a backup database without writing to it (older
// backups have no page counts in their manifest). Returns -1 when unreadable.
func countBackupPages(path string) int {
	db, err := sql.Open("sqlite", "file:"+filepath.ToSlash(path)+"?mode=ro&immutable=1")
	if err != nil {
		return -1
	}
	defer db.Close()
	var n int
	if err := db.QueryRow(`SELECT COUNT(*) FROM pages WHERE deleted_at IS NULL`).Scan(&n); err != nil {
		return -1
	}
	return n
}

// RestoreWorkspaceBackup imports a workspace from a backup as a brand-new
// workspace next to the existing ones. Nothing live is overwritten: the
// original workspace (if it still exists) is left untouched, so a restore can
// be undone by simply deleting the copy. Attachments come from the backup's
// own assets/ folder (see restoreBackupAssets); files are hard-linked where
// possible, which is safe because attachments are never modified in place.
func (s *Store) RestoreWorkspaceBackup(backupID, workspaceID string) (Workspace, error) {
	if _, _, ok := parseBackupName(backupID); !ok {
		return Workspace{}, fmt.Errorf("backup not found")
	}
	if !idPattern.MatchString(workspaceID) {
		return Workspace{}, fmt.Errorf("invalid workspace id")
	}
	info, err := s.readBackupInfo(backupID)
	if err != nil {
		return Workspace{}, err
	}
	var source *BackupWorkspace
	for i := range info.Workspaces {
		if info.Workspaces[i].ID == workspaceID {
			source = &info.Workspaces[i]
		}
	}
	if source == nil {
		return Workspace{}, fmt.Errorf("this backup does not contain that workspace")
	}
	src := filepath.Join(s.info.BackupsDir, backupID, "workspaces", workspaceID+".db")

	id := "ws_" + randomHex(8)
	root := s.info.WorkspaceRoot(id)
	if err := os.MkdirAll(root, 0o755); err != nil {
		return Workspace{}, fmt.Errorf("create workspace directory: %w", err)
	}
	fail := func(err error) (Workspace, error) {
		s.mu.Lock()
		if ws, ok := s.workspaces[id]; ok {
			_ = ws.DB.Close()
			delete(s.workspaces, id)
		}
		s.mu.Unlock()
		_ = os.RemoveAll(root)
		return Workspace{}, err
	}
	if err := copyFileAtomic(src, s.info.WorkspaceDB(id)); err != nil {
		return fail(fmt.Errorf("copy backup: %w", err))
	}
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return fail(errors.New("store is closed"))
	}
	ws, err := s.openWorkspaceLocked(id, false)
	s.mu.Unlock()
	if err != nil {
		return fail(fmt.Errorf("open restored workspace: %w", err))
	}
	var check string
	if err := ws.DB.QueryRow(`PRAGMA quick_check`).Scan(&check); err != nil || check != "ok" {
		if err == nil {
			err = errors.New(check)
		}
		return fail(fmt.Errorf("backup is damaged: %w", err))
	}
	n, err := s.restoreBackupAssets(backupID, workspaceID, s.info.AssetsDir(id))
	if err != nil {
		return fail(fmt.Errorf("copy attachments: %w", err))
	}
	if n > 0 {
		log.Printf("noteral: restored workspace %s with %d attachments from %s", id, n, workspaceID)
	}
	var pages int
	_ = ws.DB.QueryRow(`SELECT COUNT(*) FROM pages WHERE deleted_at IS NULL`).Scan(&pages)

	when, _, _ := parseBackupName(backupID)
	name := cleanWorkspaceName(fmt.Sprintf("%s (restored %s)", source.Name, when.Format("Jan 2")))
	now := nowString()
	s.appMu.Lock()
	_, err = s.appDB.Exec(`INSERT INTO workspaces(id,name,created_at,updated_at,last_opened_at,position) VALUES(?,?,?,?,?,(SELECT COALESCE(MAX(position),0)+1 FROM workspaces))`, id, name, now, now, now)
	s.appMu.Unlock()
	if err != nil {
		return fail(err)
	}
	return Workspace{ID: id, Name: name, CreatedAt: now, UpdatedAt: now, LastOpenedAt: now, PageCount: pages}, nil
}

// restoreBackupAssets places a restored workspace's attachments in dst. The
// backup's own copy comes first: it is exactly what the pages referenced on
// that day and survives the original being deleted forever. Older backups, or
// ones whose attachments were cut short, are filled in from the original
// workspace (live, or waiting in Deleted workspaces) without overwriting.
func (s *Store) restoreBackupAssets(backupID, workspaceID, dst string) (int, error) {
	dir := filepath.Join(s.info.BackupsDir, backupID)
	var manifest backupManifest
	if raw, err := os.ReadFile(filepath.Join(dir, "manifest.json")); err == nil {
		_ = json.Unmarshal(raw, &manifest)
	}
	n, err := linkOrCopyTree(filepath.Join(dir, "assets", workspaceID), dst)
	if err != nil {
		return n, err
	}
	if a, ok := manifest.Attachments[workspaceID]; ok && a.Complete {
		return n, nil
	}
	live := s.info.AssetsDir(workspaceID)
	if _, err := os.Stat(live); errors.Is(err, fs.ErrNotExist) {
		if alt := s.deletedAssetsDir(workspaceID); alt != "" {
			live = alt
		}
	}
	more, err := linkOrCopyTree(live, dst)
	return n + more, err
}

func copyFileAtomic(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	tmp, err := os.CreateTemp(filepath.Dir(dst), ".restore-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	if _, err := io.Copy(tmp, in); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), dst)
}

// linkOrCopyTree mirrors the regular files under src into dst, hard-linking
// where the filesystem allows and copying otherwise. Files already in dst are
// kept. A missing src is not an error. Returns the number of files placed.
func linkOrCopyTree(src, dst string) (int, error) {
	if _, err := os.Stat(src); errors.Is(err, fs.ErrNotExist) {
		return 0, nil
	}
	n := 0
	err := filepath.WalkDir(src, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(src, path)
		if err != nil {
			return err
		}
		target := filepath.Join(dst, rel)
		if d.IsDir() {
			return os.MkdirAll(target, 0o755)
		}
		if !d.Type().IsRegular() {
			return nil
		}
		if _, err := os.Lstat(target); err == nil {
			return nil
		}
		if err := os.Link(path, target); err == nil {
			n++
			return nil
		}
		if err := copyFileAtomic(path, target); err != nil {
			return err
		}
		n++
		return nil
	})
	return n, err
}
