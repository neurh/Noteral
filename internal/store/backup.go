package store

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

// keepBackups is how many daily snapshots are retained.
const keepBackups = 7

// keepManualBackups is how many "Back up now" snapshots are retained, counted
// separately so manual backups never push out the daily history.
const keepManualBackups = 5

const (
	dailyBackupLayout  = "2006-01-02"
	manualBackupLayout = "2006-01-02_150405"
)

// staleBackupAge is how old an unfinished ".backup-*" temp directory must be
// before it is treated as left over from a crash and removed.
const staleBackupAge = time.Hour

// backupCheckInterval is how often a running app checks whether today's
// daily backup exists, so an app left open for days keeps backing up.
var backupCheckInterval = time.Hour

// runDailyMaintenance runs for the life of the store: once at startup, then on
// every check interval, it writes the daily backup if today has none and then
// empties trash past its retention. It stops when Close cancels backupCtx.
func (s *Store) runDailyMaintenance() {
	defer s.backupWG.Done()
	func() {
		defer close(s.startupBackupDone)
		s.dailyMaintenance()
	}()
	ticker := time.NewTicker(backupCheckInterval)
	defer ticker.Stop()
	for {
		select {
		case <-s.backupCtx.Done():
			return
		case <-ticker.C:
			s.dailyMaintenance()
		}
	}
}

func (s *Store) dailyMaintenance() {
	if !s.ensureDailyBackup() {
		// Trash is only ever emptied automatically once today's backup holds
		// what is about to be deleted.
		return
	}
	s.purgeExpiredTrash()
}

// BackupIfNeeded creates one consistent vacuum snapshot per day and keeps the
// most recent seven snapshots. It is deliberately asynchronous and never
// prevents startup; failures are logged and the live databases stay authoritative.
// Close cancels an in-flight backup and waits for it to clean up.
func (s *Store) BackupIfNeeded() {
	s.ensureDailyBackup()
}

// ensureDailyBackup writes today's backup if it is missing and reports
// whether today's backup exists afterwards.
func (s *Store) ensureDailyBackup() bool {
	day := time.Now().Format(dailyBackupLayout)
	if _, err := os.Stat(filepath.Join(s.info.BackupsDir, day, "noteral.db")); err == nil {
		return true
	}
	final, err := s.writeBackupDir(day)
	if err != nil {
		if !errors.Is(err, errBackupCancelled) {
			if logged, _ := s.backupFailLogged.Load().(string); logged != day {
				s.backupFailLogged.Store(day)
				log.Printf("noteral: backup failed: %v", err)
			}
		}
		return false
	}
	log.Printf("noteral: daily backup written to %s", final)
	return true
}

// BackupNow writes a manual snapshot immediately, independent of the daily one,
// so a user can capture the current state before a risky change.
func (s *Store) BackupNow() (BackupInfo, error) {
	name := time.Now().Format(manualBackupLayout)
	final, err := s.writeBackupDir(name)
	if err != nil {
		return BackupInfo{}, err
	}
	return s.readBackupInfo(filepath.Base(final))
}

var errBackupCancelled = errors.New("backup cancelled at shutdown")

// writeBackupDir snapshots every database into BackupsDir/name, writing into a
// temp directory first so a half-written backup is never mistaken for a
// complete one. It prunes old snapshots afterwards.
func (s *Store) writeBackupDir(name string) (string, error) {
	s.backupMu.Lock()
	defer s.backupMu.Unlock()
	ctx := s.backupCtx
	if ctx == nil {
		ctx = context.Background()
	}
	if ctx.Err() != nil {
		return "", errBackupCancelled
	}
	if err := os.MkdirAll(s.info.BackupsDir, 0o755); err != nil {
		return "", err
	}
	s.removeStaleBackupTemps(time.Now())
	final := filepath.Join(s.info.BackupsDir, name)
	tmp, err := os.MkdirTemp(s.info.BackupsDir, ".backup-*")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(tmp)
	if err := s.writeBackup(ctx, tmp); err != nil {
		if ctx.Err() != nil {
			log.Printf("noteral: backup cancelled at shutdown")
			return "", errBackupCancelled
		}
		return "", err
	}
	if err := os.RemoveAll(final); err != nil {
		return "", fmt.Errorf("backup cleanup: %w", err)
	}
	if err := os.Rename(tmp, final); err != nil {
		return "", fmt.Errorf("backup finalize: %w", err)
	}
	s.pruneBackups()
	return final, nil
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
	counts := map[string]int{}
	attachments := map[string]backupAssets{}
	budget := assetCopyBudget
	for _, id := range ids {
		if err := ctx.Err(); err != nil {
			return err
		}
		ws, err := s.workspace(id)
		if err != nil && s.info.CustomWorkspaceRoot(id) != "" {
			// A workspace in a chosen folder can be out of reach (an unplugged
			// drive); back up the rest rather than nothing.
			log.Printf("noteral: daily backup skipped workspace %s: %v", id, err)
			delete(names, id)
			continue
		}
		if err != nil {
			return fmt.Errorf("open workspace %s for backup: %w", id, err)
		}
		if _, err := ws.DB.ExecContext(ctx, `VACUUM INTO ?`, filepath.Join(wsDir, id+".db")); err != nil {
			return fmt.Errorf("snapshot workspace %s: %w", id, err)
		}
		var n int
		if ws.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM pages WHERE deleted_at IS NULL`).Scan(&n) == nil {
			counts[id] = n
		}
		// Attachments are write-once files with unique names, so hard links give
		// the snapshot its own reference to each one at no disk cost. A failure
		// here is logged and recorded, never allowed to sink the database backup.
		a, err := snapshotAssets(ctx, s.info.AssetsDir(id), filepath.Join(dir, "assets", id), &budget)
		if err != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			log.Printf("noteral: backup attachments of %s incomplete: %v", id, err)
		}
		attachments[id] = a
	}
	manifest := map[string]any{
		"createdAt":   nowString(),
		"schema":      schemaVersion,
		"workspaces":  names,
		"pageCounts":  counts,
		"attachments": attachments,
		"note":        "Portable Noteral backup. Restore a workspace from Settings → Data → Backups, or rebuild a Data directory from noteral.db, workspaces/<id>.db and assets/<id>/.",
	}
	b, _ := json.MarshalIndent(manifest, "", "  ")
	return os.WriteFile(filepath.Join(dir, "manifest.json"), b, 0o644)
}

// assetCopyBudget caps how many bytes of attachments one backup may copy when
// the filesystem cannot hard-link, so seven daily snapshots of a large library
// can't quietly fill the disk. Hard-linked files don't count against it.
var assetCopyBudget int64 = 512 << 20

// linkFile is os.Link, swappable so tests can simulate a filesystem without
// hard links.
var linkFile = os.Link

// backupAssets records the attachments captured for one workspace.
type backupAssets struct {
	Files    int   `json:"files"`
	Bytes    int64 `json:"bytes"`
	Complete bool  `json:"complete"`
}

// snapshotAssets mirrors a workspace's attachment folder into dst, preferring
// hard links and copying only while budget allows. Complete is false when any
// file was left out, so a restore knows to fill gaps from the live folder.
func snapshotAssets(ctx context.Context, src, dst string, budget *int64) (backupAssets, error) {
	out := backupAssets{Complete: true}
	if _, err := os.Stat(src); errors.Is(err, fs.ErrNotExist) {
		return out, nil
	}
	err := filepath.WalkDir(src, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if err := ctx.Err(); err != nil {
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
		info, err := d.Info()
		if err != nil {
			return err
		}
		if linkFile(path, target) != nil {
			if info.Size() > *budget {
				out.Complete = false
				return nil
			}
			if err := copyFileAtomic(path, target); err != nil {
				return err
			}
			*budget -= info.Size()
		}
		out.Files++
		out.Bytes += info.Size()
		return nil
	})
	if err != nil {
		out.Complete = false
	}
	return out, err
}

func (s *Store) pruneBackups() {
	entries, err := os.ReadDir(s.info.BackupsDir)
	if err != nil {
		return
	}
	var daily, manual []string
	for _, e := range entries {
		if !e.IsDir() {
			continue
		}
		if _, isManual, ok := parseBackupName(e.Name()); ok {
			if isManual {
				manual = append(manual, e.Name())
			} else {
				daily = append(daily, e.Name())
			}
		}
	}
	for _, group := range []struct {
		dirs []string
		keep int
	}{{daily, keepBackups}, {manual, keepManualBackups}} {
		sort.Strings(group.dirs)
		for len(group.dirs) > group.keep {
			_ = os.RemoveAll(filepath.Join(s.info.BackupsDir, group.dirs[0]))
			group.dirs = group.dirs[1:]
		}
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
