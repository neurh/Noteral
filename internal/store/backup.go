package store

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

// keepBackups is how many daily snapshots are retained.
const keepBackups = 7

// staleBackupAge is how old an unfinished ".backup-*" temp directory must be
// before it is treated as left over from a crash and removed.
const staleBackupAge = time.Hour

// BackupIfNeeded creates one consistent vacuum snapshot per day and keeps the
// most recent seven snapshots. It is deliberately asynchronous and never
// prevents startup; failures are logged and the live databases stay authoritative.
// Close cancels an in-flight backup and waits for it to clean up.
func (s *Store) BackupIfNeeded() {
	s.backupMu.Lock()
	defer s.backupMu.Unlock()
	ctx := s.backupCtx
	if ctx == nil {
		ctx = context.Background()
	}
	if ctx.Err() != nil {
		return
	}
	if err := os.MkdirAll(s.info.BackupsDir, 0o755); err != nil {
		log.Printf("noteral: backup skipped: %v", err)
		return
	}
	s.removeStaleBackupTemps(time.Now())
	day := time.Now().Format("2006-01-02")
	final := filepath.Join(s.info.BackupsDir, day)
	if _, err := os.Stat(filepath.Join(final, "noteral.db")); err == nil {
		return
	}
	tmp, err := os.MkdirTemp(s.info.BackupsDir, ".backup-*")
	if err != nil {
		log.Printf("noteral: backup skipped: %v", err)
		return
	}
	defer os.RemoveAll(tmp)
	if err := s.writeBackup(ctx, tmp); err != nil {
		if ctx.Err() != nil {
			log.Printf("noteral: backup cancelled at shutdown")
			return
		}
		log.Printf("noteral: backup failed: %v", err)
		return
	}
	if err := os.RemoveAll(final); err != nil {
		log.Printf("noteral: backup cleanup: %v", err)
		return
	}
	if err := os.Rename(tmp, final); err != nil {
		log.Printf("noteral: backup finalize: %v", err)
		return
	}
	s.pruneBackups()
	log.Printf("noteral: daily backup written to %s", final)
}

func (s *Store) writeBackup(ctx context.Context, dir string) error {
	wsDir := filepath.Join(dir, "workspaces")
	if err := os.MkdirAll(wsDir, 0o755); err != nil {
		return err
	}
	s.appMu.Lock()
	_, err := s.appDB.ExecContext(ctx, `VACUUM INTO ?`, filepath.Join(dir, "noteral.db"))
	if err != nil {
		s.appMu.Unlock()
		return fmt.Errorf("snapshot app database: %w", err)
	}
	rows, err := s.appDB.QueryContext(ctx, `SELECT id,name FROM workspaces ORDER BY position`)
	var ids []string
	names := map[string]string{}
	if err == nil {
		for rows.Next() {
			var id, name string
			if rows.Scan(&id, &name) == nil {
				ids = append(ids, id)
				names[id] = name
			}
		}
		rows.Close()
	}
	s.appMu.Unlock()
	if err != nil {
		return fmt.Errorf("list workspaces for backup: %w", err)
	}
	for _, id := range ids {
		if err := ctx.Err(); err != nil {
			return err
		}
		ws, err := s.workspace(id)
		if err != nil {
			return fmt.Errorf("open workspace %s for backup: %w", id, err)
		}
		if _, err := ws.DB.ExecContext(ctx, `VACUUM INTO ?`, filepath.Join(wsDir, id+".db")); err != nil {
			return fmt.Errorf("snapshot workspace %s: %w", id, err)
		}
	}
	manifest := map[string]any{
		"createdAt":  nowString(),
		"schema":     schemaVersion,
		"workspaces": names,
		"note":       "Portable Noteral backup. Restore by copying noteral.db and workspaces/ into a Data directory.",
	}
	b, _ := json.MarshalIndent(manifest, "", "  ")
	return os.WriteFile(filepath.Join(dir, "manifest.json"), b, 0o644)
}

func (s *Store) pruneBackups() {
	entries, err := os.ReadDir(s.info.BackupsDir)
	if err != nil {
		return
	}
	var dirs []string
	for _, e := range entries {
		if _, err := time.Parse("2006-01-02", e.Name()); e.IsDir() && err == nil {
			dirs = append(dirs, e.Name())
		}
	}
	sort.Strings(dirs)
	for len(dirs) > keepBackups {
		_ = os.RemoveAll(filepath.Join(s.info.BackupsDir, dirs[0]))
		dirs = dirs[1:]
	}
}

// removeStaleBackupTemps deletes ".backup-*" directories that a crashed or
// killed backup left behind. Only directories older than staleBackupAge are
// touched, so a backup running in another process is never disturbed.
func (s *Store) removeStaleBackupTemps(now time.Time) {
	entries, err := os.ReadDir(s.info.BackupsDir)
	if err != nil {
		return
	}
	for _, e := range entries {
		if !e.IsDir() || !strings.HasPrefix(e.Name(), ".backup-") {
			continue
		}
		info, err := e.Info()
		if err != nil || now.Sub(info.ModTime()) < staleBackupAge {
			continue
		}
		path := filepath.Join(s.info.BackupsDir, e.Name())
		if err := os.RemoveAll(path); err != nil {
			log.Printf("noteral: remove stale backup temp %s: %v", path, err)
		}
	}
}
