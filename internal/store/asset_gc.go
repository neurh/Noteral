package store

import (
	"database/sql"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
)

// UnusedAssetMinAge keeps attachments uploaded in the last day out of the
// unused list: an upload may sit in an open editor that has not saved yet.
const UnusedAssetMinAge = 24 * time.Hour

// UnusedAsset is an attachment file that nothing in the library mentions.
type UnusedAsset struct {
	// Path is the stored reference form, "assets/2026/11/<hex>-photo.png".
	Path    string `json:"path"`
	Name    string `json:"name"`
	Size    int64  `json:"size"`
	ModTime string `json:"modTime"`
}

// UnusedAssetsReport is the result of scanning a workspace's attachments.
type UnusedAssetsReport struct {
	Assets    []UnusedAsset `json:"assets"`
	TotalSize int64         `json:"totalSize"`
	// Checked is how many attachment files were looked at.
	Checked int `json:"checked"`
}

// DeleteAssetsResult reports what DeleteUnusedAssets removed.
type DeleteAssetsResult struct {
	Deleted int   `json:"deleted"`
	Freed   int64 `json:"freed"`
	// Skipped counts requested files that were kept: they are referenced
	// again, too new, missing, or not attachment files at all.
	Skipped int `json:"skipped"`
}

// storedAssetPattern matches attachments written by assets.Manager.Save:
// "<year>/<month>/<16 hex>-<name>". Anything else in the folder (a file put
// there by hand, a different naming scheme) is never offered for deletion.
var storedAssetPattern = regexp.MustCompile(`^\d{4}/\d{2}/([0-9a-f]{16})-[^/]+$`)

type assetFile struct {
	rel  string // relative to the assets folder, slash separated
	key  string // the unique hex prefix
	size int64
	mod  time.Time
}

// UnusedAssets lists the workspace's attachment files that no stored text
// mentions. The check is deliberately broad: every text value of every table
// in this workspace's database (pages in the trash and old page versions
// included), in the other workspaces' databases, and in the app database is
// searched for the file's unique hex prefix, and any mention at all keeps the
// file. Files younger than minAge are never listed.
func (s *Store) UnusedAssets(workspaceID string, minAge time.Duration) (UnusedAssetsReport, error) {
	if _, err := s.workspace(workspaceID); err != nil {
		return UnusedAssetsReport{}, err
	}
	files, err := s.assetFiles(workspaceID)
	if err != nil {
		return UnusedAssetsReport{}, err
	}
	report := UnusedAssetsReport{Assets: []UnusedAsset{}, Checked: len(files)}
	if len(files) == 0 {
		return report, nil
	}
	referenced, err := s.referencedAssetKeys(workspaceID, files)
	if err != nil {
		return UnusedAssetsReport{}, err
	}
	cutoff := time.Now().Add(-minAge)
	for _, f := range files {
		if referenced[f.key] || f.mod.After(cutoff) {
			continue
		}
		name := path.Base(f.rel)
		if i := strings.IndexByte(name, '-'); i >= 0 {
			name = name[i+1:]
		}
		report.Assets = append(report.Assets, UnusedAsset{
			Path:    "assets/" + f.rel,
			Name:    name,
			Size:    f.size,
			ModTime: f.mod.UTC().Format(time.RFC3339),
		})
		report.TotalSize += f.size
	}
	sort.Slice(report.Assets, func(i, j int) bool { return report.Assets[i].Path < report.Assets[j].Path })
	return report, nil
}

// DeleteUnusedAssets removes the given attachments ("assets/YYYY/MM/<name>",
// as UnusedAssets lists them). It scans again first and only removes files
// that are still unused and old enough at that moment; anything else is
// skipped. Month and year folders left empty are removed too.
func (s *Store) DeleteUnusedAssets(workspaceID string, paths []string) (DeleteAssetsResult, error) {
	var result DeleteAssetsResult
	if len(paths) == 0 {
		return result, nil
	}
	report, err := s.UnusedAssets(workspaceID, UnusedAssetMinAge)
	if err != nil {
		return result, err
	}
	unused := make(map[string]UnusedAsset, len(report.Assets))
	for _, a := range report.Assets {
		unused[a.Path] = a
	}
	root := s.info.AssetsDir(workspaceID)
	dirs := map[string]bool{}
	seen := map[string]bool{}
	for _, p := range paths {
		if seen[p] {
			continue
		}
		seen[p] = true
		asset, ok := unused[p]
		rel := strings.TrimPrefix(p, "assets/")
		if !ok || !storedAssetPattern.MatchString(rel) || path.Clean(rel) != rel {
			result.Skipped++
			continue
		}
		abs := filepath.Join(root, filepath.FromSlash(rel))
		info, err := os.Lstat(abs)
		if err != nil || !info.Mode().IsRegular() {
			result.Skipped++
			continue
		}
		if err := os.Remove(abs); err != nil {
			if errors.Is(err, fs.ErrNotExist) {
				result.Skipped++
				continue
			}
			return result, fmt.Errorf("delete %s: %w", asset.Name, err)
		}
		result.Deleted++
		result.Freed += info.Size()
		dirs[filepath.Dir(abs)] = true
	}
	// Remove month folders, then year folders, that are now empty. os.Remove
	// refuses a folder that still holds anything.
	for dir := range dirs {
		if os.Remove(dir) == nil {
			_ = os.Remove(filepath.Dir(dir))
		}
	}
	if result.Deleted > 0 {
		log.Printf("noteral: deleted %d unused attachment(s) (%d bytes) in %s", result.Deleted, result.Freed, workspaceID)
	}
	return result, nil
}

// assetFiles lists the attachment files of a workspace that follow the stored
// naming scheme. Symlinks and anything else are left out.
func (s *Store) assetFiles(workspaceID string) ([]assetFile, error) {
	root := s.info.AssetsDir(workspaceID)
	var out []assetFile
	err := filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			if p == root && errors.Is(err, fs.ErrNotExist) {
				return filepath.SkipDir
			}
			return err
		}
		if d.IsDir() || !d.Type().IsRegular() {
			return nil
		}
		rel, err := filepath.Rel(root, p)
		if err != nil {
			return nil
		}
		rel = filepath.ToSlash(rel)
		m := storedAssetPattern.FindStringSubmatch(rel)
		if m == nil {
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return nil
		}
		out = append(out, assetFile{rel: rel, key: m[1], size: info.Size(), mod: info.ModTime()})
		return nil
	})
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, err
	}
	return out, nil
}

// referencedAssetKeys reports which of the files' hex keys appear anywhere in
// stored text.
func (s *Store) referencedAssetKeys(workspaceID string, files []assetFile) (map[string]bool, error) {
	keys := make(map[string]bool, len(files))
	for _, f := range files {
		keys[f.key] = false
	}
	found := map[string]bool{}
	mark := func(text string) { markHexKeys(text, keys, found) }

	ws, err := s.workspace(workspaceID)
	if err != nil {
		return nil, err
	}
	if err := scanAllText(ws.DB, mark); err != nil {
		return nil, fmt.Errorf("scan workspace: %w", err)
	}
	// A link pasted from another workspace keeps the full asset URL, so the
	// other workspaces are searched too.
	workspaces, err := s.ListWorkspaces()
	if err != nil {
		return nil, err
	}
	for _, w := range workspaces {
		if w.ID == workspaceID {
			continue
		}
		other, err := s.workspace(w.ID)
		if err != nil {
			return nil, fmt.Errorf("open workspace %s: %w", w.ID, err)
		}
		if err := scanAllText(other.DB, mark); err != nil {
			return nil, fmt.Errorf("scan workspace %s: %w", w.ID, err)
		}
	}
	s.appMu.Lock()
	err = scanAllText(s.appDB, mark)
	s.appMu.Unlock()
	if err != nil {
		return nil, fmt.Errorf("scan app settings: %w", err)
	}
	return found, nil
}

// scanAllText feeds every text and blob value of every table in the database
// to mark.
func scanAllText(db *sql.DB, mark func(string)) error {
	rows, err := db.Query(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'`)
	if err != nil {
		return err
	}
	var tables []string
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			rows.Close()
			return err
		}
		tables = append(tables, name)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	for _, table := range tables {
		if err := scanTableText(db, table, mark); err != nil {
			return fmt.Errorf("%s: %w", table, err)
		}
	}
	return nil
}

func scanTableText(db *sql.DB, table string, mark func(string)) error {
	rows, err := db.Query(`SELECT * FROM "` + strings.ReplaceAll(table, `"`, `""`) + `"`)
	if err != nil {
		return err
	}
	defer rows.Close()
	cols, err := rows.Columns()
	if err != nil {
		return err
	}
	values := make([]any, len(cols))
	ptrs := make([]any, len(cols))
	for i := range values {
		ptrs[i] = &values[i]
	}
	for rows.Next() {
		if err := rows.Scan(ptrs...); err != nil {
			return err
		}
		for _, v := range values {
			switch t := v.(type) {
			case string:
				mark(t)
			case []byte:
				mark(string(t))
			}
		}
	}
	return rows.Err()
}

// markHexKeys finds every 16-character window of hex digits in text that is,
// ignoring case, one of keys and records it in found.
func markHexKeys(text string, keys, found map[string]bool) {
	const n = 16
	run := 0
	for i := 0; i < len(text); i++ {
		if isHex(text[i]) {
			run++
			if run >= n {
				// Keys are lower case; a reference that was upper-cased
				// somewhere still counts.
				window := strings.ToLower(text[i-n+1 : i+1])
				if _, ok := keys[window]; ok {
					found[window] = true
				}
			}
			continue
		}
		run = 0
	}
}

func isHex(c byte) bool {
	return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')
}
