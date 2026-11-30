package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// ExternalBackupPrefix starts the name of every folder SaveBackupCopy writes,
// so the app only ever reveals folders it created.
const ExternalBackupPrefix = "Noteral backup "

// ExternalBackup describes a complete library copy written outside the data
// folder (a USB drive, a synced cloud folder) by SaveBackupCopy.
type ExternalBackup struct {
	Path        string `json:"path"`
	Workspaces  int    `json:"workspaces"`
	Pages       int    `json:"pages"`
	Attachments int    `json:"attachments"`
	SizeBytes   int64  `json:"sizeBytes"`
}

const externalBackupReadme = `This folder is a complete copy of a Noteral library, taken %s.

It holds every workspace (pages, history, settings) and all attachments, laid
out exactly like Noteral's own library folder.

To use it:
  - Open it directly: start Noteral with  --data-dir "<this folder>"
    (or set the NOTERAL_DATA_DIR environment variable to this folder).
  - Or replace a library: quit Noteral, copy everything in this folder into
    the library folder shown in Settings -> Data, and start Noteral again.

Nothing in here changes unless you open it with Noteral.
`

// SaveBackupCopy writes a consistent copy of the whole library (app database,
// every workspace database, all attachments and installed plugins) into a new
// folder inside parent. Unlike the daily snapshots, which live beside the
// notes, this copy is meant for another disk, so attachments are copied rather
// than hard-linked. The copy is assembled in a hidden temp folder and only
// renamed into place once every database has passed an integrity check, so a
// half-written copy is never left looking complete.
func (s *Store) SaveBackupCopy(parent string) (ExternalBackup, error) {
	parent = strings.TrimSpace(parent)
	if parent == "" || !filepath.IsAbs(parent) {
		return ExternalBackup{}, errors.New("choose a folder for the backup")
	}
	parent = filepath.Clean(parent)
	st, err := os.Stat(parent)
	if err != nil || !st.IsDir() {
		return ExternalBackup{}, fmt.Errorf("that folder is not available")
	}
	if within(resolveLinks(parent), resolveLinks(s.info.Root)) {
		return ExternalBackup{}, errors.New("choose a folder outside the Noteral library; a copy inside it would be lost with it")
	}

	s.backupMu.Lock()
	defer s.backupMu.Unlock()
	ctx := s.backupCtx
	if ctx == nil {
		ctx = context.Background()
	}
	if ctx.Err() != nil {
		return ExternalBackup{}, errBackupCancelled
	}
	tmp, err := os.MkdirTemp(parent, ".noteral-backup-*")
	if err != nil {
		return ExternalBackup{}, fmt.Errorf("cannot write to that folder: %w", err)
	}
	defer os.RemoveAll(tmp)

	out, err := s.writeLibraryCopy(ctx, tmp)
	if err != nil {
		if ctx.Err() != nil {
			return ExternalBackup{}, errBackupCancelled
		}
		return ExternalBackup{}, err
	}
	now := time.Now()
	readme := fmt.Sprintf(externalBackupReadme, now.Format("Monday, January 2, 2006 at 15:04"))
	if err := os.WriteFile(filepath.Join(tmp, "README.txt"), []byte(readme), 0o644); err != nil {
		return ExternalBackup{}, err
	}
	final := uniqueDir(filepath.Join(parent, ExternalBackupPrefix+now.Format("2006-01-02 1504")))
	if err := os.Rename(tmp, final); err != nil {
		return ExternalBackup{}, fmt.Errorf("finish backup: %w", err)
	}
	out.Path = final
	return out, nil
}

// writeLibraryCopy fills dir with the library in its live layout.
func (s *Store) writeLibraryCopy(ctx context.Context, dir string) (ExternalBackup, error) {
	var out ExternalBackup
	s.appMu.Lock()
	_, err := s.appDB.ExecContext(ctx, `VACUUM INTO ?`, filepath.Join(dir, "noteral.db"))
	var ids []string
	if err == nil {
		var rows *sql.Rows
		rows, err = s.appDB.QueryContext(ctx, `SELECT id FROM workspaces ORDER BY position`)
		if err == nil {
			for rows.Next() {
				var id string
				if rows.Scan(&id) == nil {
					ids = append(ids, id)
				}
			}
			err = rows.Err()
			rows.Close()
		}
	}
	s.appMu.Unlock()
	if err != nil {
		return out, fmt.Errorf("copy app database: %w", err)
	}
	if err := checkCopiedDB(filepath.Join(dir, "noteral.db")); err != nil {
		return out, err
	}
	for _, id := range ids {
		ws, err := s.workspace(id)
		if err != nil {
			return out, fmt.Errorf("open workspace %s: %w", id, err)
		}
		wsDir := filepath.Join(dir, "workspaces", id)
		if err := os.MkdirAll(wsDir, 0o755); err != nil {
			return out, err
		}
		dbPath := filepath.Join(wsDir, "workspace.db")
		if _, err := ws.DB.ExecContext(ctx, `VACUUM INTO ?`, dbPath); err != nil {
			return out, fmt.Errorf("copy workspace %s: %w", id, err)
		}
		if err := checkCopiedDB(dbPath); err != nil {
			return out, err
		}
		var pages int
		if ws.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM pages WHERE deleted_at IS NULL`).Scan(&pages) == nil {
			out.Pages += pages
		}
		files, bytes, err := copyTree(ctx, s.info.AssetsDir(id), filepath.Join(wsDir, "assets"))
		if err != nil {
			return out, fmt.Errorf("copy attachments of %s: %w", id, err)
		}
		out.Workspaces++
		out.Attachments += files
		out.SizeBytes += bytes
	}
	if _, _, err := copyTree(ctx, s.info.PluginsDir, filepath.Join(dir, "plugins")); err != nil {
		return out, fmt.Errorf("copy plugins: %w", err)
	}
	out.SizeBytes += dbSizes(dir)
	return out, nil
}

// checkCopiedDB runs SQLite's integrity check on a freshly written copy.
func checkCopiedDB(path string) error {
	db, err := sql.Open("sqlite", "file:"+filepath.ToSlash(path)+"?mode=ro")
	if err != nil {
		return err
	}
	defer db.Close()
	var check string
	if err := db.QueryRow(`PRAGMA quick_check`).Scan(&check); err != nil {
		return fmt.Errorf("verify %s: %w", filepath.Base(path), err)
	}
	if check != "ok" {
		return fmt.Errorf("verify %s: %s", filepath.Base(path), check)
	}
	return nil
}

// copyTree copies the regular files under src into dst (never links: the
// copy must survive the source disk). A missing src is not an error.
func copyTree(ctx context.Context, src, dst string) (int, int64, error) {
	if _, err := os.Stat(src); errors.Is(err, fs.ErrNotExist) {
		return 0, 0, nil
	}
	files, total := 0, int64(0)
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
		if err := copyFileAtomic(path, target); err != nil {
			return err
		}
		files++
		total += info.Size()
		return nil
	})
	return files, total, err
}

func dbSizes(dir string) int64 {
	var total int64
	_ = filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
		if err == nil && !d.IsDir() && strings.HasSuffix(path, ".db") {
			if info, err := d.Info(); err == nil {
				total += info.Size()
			}
		}
		return nil
	})
	return total
}

func resolveLinks(path string) string {
	if real, err := filepath.EvalSymlinks(path); err == nil {
		return real
	}
	return path
}

// within reports whether path is root or inside it.
func within(path, root string) bool {
	rel, err := filepath.Rel(root, path)
	if err != nil {
		return false
	}
	return rel == "." || (rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)))
}

// uniqueDir returns path, or path with " (2)", " (3)"… when it already exists.
func uniqueDir(path string) string {
	candidate := path
	for i := 2; ; i++ {
		if _, err := os.Lstat(candidate); errors.Is(err, fs.ErrNotExist) {
			return candidate
		}
		candidate = fmt.Sprintf("%s (%d)", path, i)
	}
}
