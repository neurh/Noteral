package store

import (
	"database/sql"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"

	"noteral/internal/blocknote"
)

// Page states a backup page can be in compared with the live workspace.
const (
	BackupPageSame    = "same"    // the live page has the same title and body
	BackupPageChanged = "changed" // the live page has been edited since
	BackupPageTrashed = "trashed" // the live page is in the trash
	BackupPageMissing = "missing" // no live page has this id (deleted forever, or its workspace is gone)
)

// BackupPage is one page inside a backup's workspace database.
type BackupPage struct {
	ID        string `json:"id"`
	ParentID  string `json:"parentId"`
	Title     string `json:"title"`
	Icon      string `json:"icon"`
	Kind      string `json:"kind"`
	UpdatedAt string `json:"updatedAt"`
	// Path is the titles of the page's ancestors inside the backup, root first.
	Path []string `json:"path"`
	// Descendants counts the pages under it that a restore brings along.
	Descendants int `json:"descendants"`
	// Live is BackupPageSame / Changed / Trashed / Missing.
	Live string `json:"live"`
}

// BackupPageDocument is a backup page with its body rendered for a preview.
type BackupPageDocument struct {
	Page     BackupPage `json:"page"`
	Markdown string     `json:"markdown"`
	// CurrentMarkdown is the live page's body when it still exists, for a comparison.
	CurrentMarkdown string `json:"currentMarkdown"`
}

// BackupPageRestore reports a page copied out of a backup.
type BackupPageRestore struct {
	PageID      string `json:"pageId"`
	Title       string `json:"title"`
	Pages       int    `json:"pages"`
	Attachments int    `json:"attachments"`
	// KeptID reports that the page came back under its original id, so links to
	// it from other pages work again.
	KeptID bool `json:"keptId"`
}

type backupPageRow struct {
	id, parentID, title, icon, cover, docJSON, textContent, kind, data, updatedAt string
	position                                                                      float64
}

// openBackupWorkspace opens one workspace database of a backup read-only.
func (s *Store) openBackupWorkspace(backupID, workspaceID string) (*sql.DB, error) {
	if _, _, ok := parseBackupName(backupID); !ok {
		return nil, fmt.Errorf("backup not found")
	}
	if !idPattern.MatchString(workspaceID) {
		return nil, fmt.Errorf("invalid workspace id")
	}
	path := filepath.Join(s.info.BackupsDir, backupID, "workspaces", workspaceID+".db")
	if _, err := os.Stat(path); err != nil {
		return nil, fmt.Errorf("this backup does not contain that workspace")
	}
	db, err := sql.Open("sqlite", "file:"+filepath.ToSlash(path)+"?mode=ro&immutable=1")
	if err != nil {
		return nil, err
	}
	return db, nil
}

// readBackupPages loads every live page of a backup workspace. Columns added
// after a backup was written (cover, kind, data) read as their defaults.
func readBackupPages(db *sql.DB) ([]backupPageRow, error) {
	have := map[string]bool{}
	cols, err := db.Query(`PRAGMA table_info(pages)`)
	if err != nil {
		return nil, err
	}
	for cols.Next() {
		var cid, notNull, pk int
		var name, typ string
		var def sql.NullString
		if err := cols.Scan(&cid, &name, &typ, &notNull, &def, &pk); err != nil {
			cols.Close()
			return nil, err
		}
		have[name] = true
	}
	cols.Close()
	if !have["id"] {
		return nil, fmt.Errorf("backup is damaged: no pages table")
	}
	column := func(name, fallback string) string {
		if have[name] {
			return name
		}
		return fallback + " AS " + name
	}
	query := `SELECT id,parent_id,title,icon,` + column("cover", "''") + `,position,doc_json,text_content,` +
		column("kind", "'page'") + `,` + column("data", "''") + `,updated_at FROM pages WHERE deleted_at IS NULL ORDER BY position,title COLLATE NOCASE`
	rows, err := db.Query(query)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []backupPageRow
	for rows.Next() {
		var r backupPageRow
		if err := rows.Scan(&r.id, &r.parentID, &r.title, &r.icon, &r.cover, &r.position, &r.docJSON, &r.textContent, &r.kind, &r.data, &r.updatedAt); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// livePageState is the live copy of a page (if any) to compare a backup page with.
type livePageState struct {
	title, docJSON string
	trashed        bool
}

func (s *Store) livePageStates(workspaceID string) map[string]livePageState {
	out := map[string]livePageState{}
	if !s.liveWorkspaceIDs()[workspaceID] {
		return out
	}
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return out
	}
	rows, err := ws.DB.Query(`SELECT id,title,doc_json,deleted_at IS NOT NULL FROM pages`)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		var st livePageState
		if rows.Scan(&id, &st.title, &st.docJSON, &st.trashed) == nil {
			out[id] = st
		}
	}
	return out
}

func liveState(row backupPageRow, live map[string]livePageState) string {
	st, ok := live[row.id]
	switch {
	case !ok:
		return BackupPageMissing
	case st.trashed:
		return BackupPageTrashed
	case st.title == row.title && st.docJSON == row.docJSON:
		return BackupPageSame
	default:
		return BackupPageChanged
	}
}

// describeBackupPages builds the listing: paths, descendant counts and live state.
func describeBackupPages(rows []backupPageRow, live map[string]livePageState) []BackupPage {
	byID := make(map[string]*backupPageRow, len(rows))
	children := map[string][]string{}
	for i := range rows {
		byID[rows[i].id] = &rows[i]
		children[rows[i].parentID] = append(children[rows[i].parentID], rows[i].id)
	}
	var count func(id string, depth int) int
	count = func(id string, depth int) int {
		if depth > 10000 {
			return 0
		}
		n := 0
		for _, c := range children[id] {
			n += 1 + count(c, depth+1)
		}
		return n
	}
	out := make([]BackupPage, 0, len(rows))
	for _, r := range rows {
		var path []string
		seen := map[string]bool{r.id: true}
		for p := r.parentID; p != "" && !seen[p]; {
			seen[p] = true
			parent, ok := byID[p]
			if !ok {
				break
			}
			path = append([]string{displayTitle(parent.title)}, path...)
			p = parent.parentID
		}
		if path == nil {
			path = []string{}
		}
		out = append(out, BackupPage{
			ID: r.id, ParentID: r.parentID, Title: r.title, Icon: r.icon, Kind: r.kind, UpdatedAt: r.updatedAt,
			Path: path, Descendants: count(r.id, 0), Live: liveState(r, live),
		})
	}
	return out
}

// ListBackupPages lists the pages of one workspace inside a backup, most
// recently edited first, each marked with how it compares with the live page.
func (s *Store) ListBackupPages(backupID, workspaceID string) ([]BackupPage, error) {
	db, err := s.openBackupWorkspace(backupID, workspaceID)
	if err != nil {
		return nil, err
	}
	defer db.Close()
	rows, err := readBackupPages(db)
	if err != nil {
		return nil, err
	}
	out := describeBackupPages(rows, s.livePageStates(workspaceID))
	sort.SliceStable(out, func(i, j int) bool { return out[i].UpdatedAt > out[j].UpdatedAt })
	return out, nil
}

// GetBackupPage renders one backup page (and the live page, when it exists) as Markdown.
func (s *Store) GetBackupPage(backupID, workspaceID, pageID string) (BackupPageDocument, error) {
	db, err := s.openBackupWorkspace(backupID, workspaceID)
	if err != nil {
		return BackupPageDocument{}, err
	}
	defer db.Close()
	rows, err := readBackupPages(db)
	if err != nil {
		return BackupPageDocument{}, err
	}
	live := s.livePageStates(workspaceID)
	pages := describeBackupPages(rows, live)
	titles := make(map[string]string, len(rows))
	for _, r := range rows {
		titles[r.id] = r.title
	}
	opts := blocknote.RenderOptions{ResolvePageTitle: func(id string) string {
		if t, ok := titles[id]; ok {
			return t
		}
		return "Missing page"
	}}
	for i, r := range rows {
		if r.id != pageID {
			continue
		}
		doc := BackupPageDocument{Page: pages[i]}
		if md, err := blocknote.RenderMarkdown(r.docJSON, opts); err == nil {
			doc.Markdown = md
		}
		if st, ok := live[pageID]; ok && !st.trashed {
			if md, err := blocknote.RenderMarkdown(st.docJSON, opts); err == nil {
				doc.CurrentMarkdown = md
			}
		}
		return doc, nil
	}
	return BackupPageDocument{}, fmt.Errorf("page not found in this backup")
}

// assetRefPattern finds stored attachment paths ("assets/2026/11/ab12-photo.png") in a page.
var assetRefPattern = regexp.MustCompile(`assets/\d{4}/\d{2}/[^"\\/?#]+`)

// RestoreBackupPage copies a page and the pages under it out of a backup into
// a live workspace, placed last at the top level. Nothing live is changed:
// when the original page still exists (or sits in the trash) the copy gets a
// new id and a "(from <date> backup)" title, so restoring can be undone by
// deleting the copy. A page that is gone for good comes back under its own id,
// so mentions and links to it from other pages resolve again. Attachments the
// pages use are copied from the backup (or the original workspace) without
// overwriting anything.
func (s *Store) RestoreBackupPage(backupID, sourceWorkspaceID, pageID, targetWorkspaceID string) (BackupPageRestore, error) {
	db, err := s.openBackupWorkspace(backupID, sourceWorkspaceID)
	if err != nil {
		return BackupPageRestore{}, err
	}
	defer db.Close()
	rows, err := readBackupPages(db)
	if err != nil {
		return BackupPageRestore{}, err
	}
	byID := make(map[string]backupPageRow, len(rows))
	children := map[string][]backupPageRow{}
	for _, r := range rows {
		byID[r.id] = r
		children[r.parentID] = append(children[r.parentID], r)
	}
	root, ok := byID[pageID]
	if !ok {
		return BackupPageRestore{}, fmt.Errorf("page not found in this backup")
	}
	ws, err := s.workspace(targetWorkspaceID)
	if err != nil {
		return BackupPageRestore{}, err
	}

	tx, err := ws.DB.Begin()
	if err != nil {
		return BackupPageRestore{}, err
	}
	defer tx.Rollback()
	taken := func(id string) (bool, error) {
		var n int
		err := tx.QueryRow(`SELECT COUNT(*) FROM pages WHERE id=?`, id).Scan(&n)
		return n > 0, err
	}
	var maxPos float64
	if err := tx.QueryRow(`SELECT COALESCE(MAX(position),0) FROM pages WHERE parent_id='' AND deleted_at IS NULL`).Scan(&maxPos); err != nil {
		return BackupPageRestore{}, err
	}
	now := nowString()
	result := BackupPageRestore{}
	idMap := map[string]string{}
	refs := map[string]bool{}
	sameWorkspace := sourceWorkspaceID == targetWorkspaceID

	var insert func(r backupPageRow, parentID string, position float64, title string, depth int) error
	insert = func(r backupPageRow, parentID string, position float64, title string, depth int) error {
		if depth > 10000 {
			return fmt.Errorf("page tree is too deep")
		}
		newID := r.id
		used, err := taken(newID)
		if err != nil {
			return err
		}
		if used || !sameWorkspace || !strings.HasPrefix(newID, "pg_") {
			newID = "pg_" + randomHex(8)
		}
		idMap[r.id] = newID
		if _, err := tx.Exec(`INSERT INTO pages(id,parent_id,title,icon,cover,position,doc_json,text_content,revision,created_at,updated_at,kind,data) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
			newID, parentID, title, r.icon, r.cover, position, r.docJSON, r.textContent, 1, now, now, r.kind, r.data); err != nil {
			return err
		}
		if err := indexLinks(tx, newID, r.docJSON, now); err != nil {
			return err
		}
		for _, field := range []string{r.docJSON, r.cover, r.data} {
			for _, ref := range assetRefPattern.FindAllString(field, -1) {
				refs[ref] = true
			}
		}
		result.Pages++
		for _, c := range children[r.id] {
			if err := insert(c, newID, c.position, c.title, depth+1); err != nil {
				return err
			}
		}
		return nil
	}

	title := root.title
	if existing, err := taken(root.id); err != nil {
		return BackupPageRestore{}, err
	} else if existing {
		when, _, _ := parseBackupName(backupID)
		title = cleanTitle(fmt.Sprintf("%s (from %s backup)", displayTitle(root.title), when.Format("Jan 2")))
	}
	if err := insert(root, "", maxPos+1024, title, 0); err != nil {
		return BackupPageRestore{}, err
	}
	if err := remapDatabaseBlocks(tx, idMap); err != nil {
		return BackupPageRestore{}, err
	}
	restored := make([]string, 0, len(idMap))
	for _, id := range idMap {
		restored = append(restored, id)
	}
	if err := refreshPropsText(tx, restored...); err != nil {
		return BackupPageRestore{}, err
	}
	n, err := s.copyBackupAttachments(backupID, sourceWorkspaceID, targetWorkspaceID, refs)
	if err != nil {
		return BackupPageRestore{}, fmt.Errorf("copy attachments: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return BackupPageRestore{}, err
	}
	result.PageID = idMap[root.id]
	result.Title = title
	result.Attachments = n
	result.KeptID = result.PageID == root.id
	return result, nil
}

// copyBackupAttachments places the named attachments ("assets/YYYY/MM/name")
// in the target workspace, from the backup's copy first, then the source
// workspace (live, or waiting in Deleted workspaces). Existing files are kept:
// attachments are write-once, so the same path means the same file. Returns
// how many files were placed.
func (s *Store) copyBackupAttachments(backupID, sourceWorkspaceID, targetWorkspaceID string, refs map[string]bool) (int, error) {
	if len(refs) == 0 {
		return 0, nil
	}
	sources := []string{filepath.Join(s.info.BackupsDir, backupID, "assets", sourceWorkspaceID), s.info.AssetsDir(sourceWorkspaceID)}
	if alt := s.deletedAssetsDir(sourceWorkspaceID); alt != "" {
		sources = append(sources, alt)
	}
	dstRoot := s.info.AssetsDir(targetWorkspaceID)
	n := 0
	for ref := range refs {
		rel := filepath.FromSlash(strings.TrimPrefix(ref, "assets/"))
		if !filepath.IsLocal(rel) {
			continue
		}
		dst := filepath.Join(dstRoot, rel)
		if _, err := os.Stat(dst); err == nil {
			continue
		}
		for _, root := range sources {
			src := filepath.Join(root, rel)
			if _, err := os.Stat(src); errors.Is(err, fs.ErrNotExist) {
				continue
			}
			if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
				return n, err
			}
			if err := linkFile(src, dst); err != nil {
				if err := copyFileAtomic(src, dst); err != nil {
					return n, err
				}
			}
			n++
			break
		}
	}
	return n, nil
}
