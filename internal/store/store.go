package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"noteral/internal/datadir"

	_ "modernc.org/sqlite"
)

const schemaVersion = 3

// workspaceSchemaVersion is the PRAGMA user_version of a workspace database.
// It moves on its own: version 4 indexes database property values for search.
const workspaceSchemaVersion = 4

var idPattern = regexp.MustCompile(`^[a-z][a-z0-9_-]{1,80}$`)

// Store owns the application registry plus lazily opened workspace databases.
type Store struct {
	info datadir.Info

	appMu sync.Mutex
	appDB *sql.DB

	mu         sync.Mutex
	workspaces map[string]*WorkspaceDB
	closed     bool
	// gone holds workspaces moved to Deleted workspaces this session, so a
	// late save cannot lazily recreate an empty database in their place.
	gone map[string]bool

	backupMu     sync.Mutex
	backupWG     sync.WaitGroup
	backupCtx    context.Context
	cancelBackup context.CancelFunc
	// Closed once the first daily-maintenance pass after Open has finished.
	startupBackupDone chan struct{}
	// The day a daily-backup failure was last logged, so a failing backup
	// logs once a day rather than on every hourly check.
	backupFailLogged atomic.Value

	// onTrashPurged is told which workspace lost pages to trash retention.
	hookMu        sync.Mutex
	onTrashPurged func(workspaceID string)
}

// WorkspaceDB is one isolated workspace database. MaxOpenConns(1) serializes
// writes and makes delayed saves safe within a workspace.
type WorkspaceDB struct {
	DB *sql.DB
	ID string
}

// Open initializes the application registry and default workspace.
func Open(info datadir.Info) (*Store, error) {
	s := &Store{info: info, workspaces: map[string]*WorkspaceDB{}, gone: map[string]bool{}}
	s.backupCtx, s.cancelBackup = context.WithCancel(context.Background())
	db, err := openDB(info.AppDB)
	if err != nil {
		return nil, fmt.Errorf("open application database: %w", err)
	}
	s.appDB = db
	if err := s.migrateApp(); err != nil {
		_ = db.Close()
		return nil, err
	}
	if err := s.ensureDefaultWorkspace(); err != nil {
		_ = db.Close()
		return nil, err
	}
	s.startupBackupDone = make(chan struct{})
	s.backupWG.Add(1)
	go s.runDailyMaintenance()
	return s, nil
}

func openDB(path string) (*sql.DB, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return nil, err
	}
	dsn := "file:" + filepath.ToSlash(path)
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	db.SetMaxIdleConns(1)
	db.SetConnMaxLifetime(0)
	pragmas := []string{
		"PRAGMA journal_mode=WAL",
		"PRAGMA foreign_keys=ON",
		"PRAGMA busy_timeout=5000",
		"PRAGMA synchronous=NORMAL",
	}
	for _, p := range pragmas {
		if _, err := db.Exec(p); err != nil {
			_ = db.Close()
			return nil, fmt.Errorf("%s: %w", p, err)
		}
	}
	if err := db.Ping(); err != nil {
		_ = db.Close()
		return nil, err
	}
	return db, nil
}

func (s *Store) migrateApp() error {
	s.appMu.Lock()
	defer s.appMu.Unlock()
	var version int
	if err := s.appDB.QueryRow("PRAGMA user_version").Scan(&version); err != nil {
		return fmt.Errorf("read application schema version: %w", err)
	}
	if version > schemaVersion {
		return fmt.Errorf("Noteral's data was created by a newer version (schema %d, this build supports %d)", version, schemaVersion)
	}
	if version == 0 {
		tx, err := s.appDB.Begin()
		if err != nil {
			return err
		}
		defer tx.Rollback()
		stmts := []string{
			`CREATE TABLE IF NOT EXISTS workspaces (
				id TEXT PRIMARY KEY,
				name TEXT NOT NULL,
				created_at TEXT NOT NULL,
				updated_at TEXT NOT NULL,
				last_opened_at TEXT NOT NULL DEFAULT '',
				position INTEGER NOT NULL DEFAULT 0
			)`,
			`CREATE TABLE IF NOT EXISTS app_settings (
				key TEXT PRIMARY KEY,
				value TEXT NOT NULL
			)`,
			`CREATE TABLE IF NOT EXISTS plugin_state (
				id TEXT PRIMARY KEY,
				version TEXT NOT NULL,
				enabled INTEGER NOT NULL DEFAULT 0,
				installed_at TEXT NOT NULL,
				source TEXT NOT NULL DEFAULT ''
			)`,
			`CREATE TABLE IF NOT EXISTS meta (
				key TEXT PRIMARY KEY,
				value TEXT NOT NULL
			)`,
			`PRAGMA user_version = 3`,
		}
		for _, stmt := range stmts {
			if _, err := tx.Exec(stmt); err != nil {
				return fmt.Errorf("initialize application database: %w", err)
			}
		}
		if err := tx.Commit(); err != nil {
			return err
		}
	}
	if version > 0 && version < schemaVersion {
		if _, err := s.appDB.Exec(fmt.Sprintf("PRAGMA user_version = %d", schemaVersion)); err != nil {
			return fmt.Errorf("upgrade application schema: %w", err)
		}
	}
	// path is the folder of a workspace kept outside the app data folder ("" =
	// the default location). Adding a column leaves the schema readable by
	// older builds, so it does not bump the version.
	var hasPath int
	if err := s.appDB.QueryRow(`SELECT COUNT(*) FROM pragma_table_info('workspaces') WHERE name='path'`).Scan(&hasPath); err != nil {
		return fmt.Errorf("read workspace registry: %w", err)
	}
	if hasPath == 0 {
		if _, err := s.appDB.Exec(`ALTER TABLE workspaces ADD COLUMN path TEXT NOT NULL DEFAULT ''`); err != nil {
			return fmt.Errorf("upgrade workspace registry: %w", err)
		}
	}
	rows, err := s.appDB.Query(`SELECT id, path FROM workspaces WHERE path != ''`)
	if err != nil {
		return fmt.Errorf("read workspace folders: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var id, dir string
		if err := rows.Scan(&id, &dir); err != nil {
			return err
		}
		s.info.SetWorkspaceRoot(id, dir)
	}
	return rows.Err()
}

func (s *Store) ensureDefaultWorkspace() error {
	s.appMu.Lock()
	defer s.appMu.Unlock()
	var count int
	if err := s.appDB.QueryRow(`SELECT COUNT(*) FROM workspaces`).Scan(&count); err != nil {
		return fmt.Errorf("count workspaces: %w", err)
	}
	if count > 0 {
		return nil
	}
	now := nowString()
	id := defaultWorkspaceID
	_, err := s.appDB.Exec(`INSERT INTO workspaces(id,name,created_at,updated_at,last_opened_at,position) VALUES(?,?,?,?,?,0)`, id, "Default Workspace", now, now, now)
	if err != nil {
		return fmt.Errorf("create default workspace: %w", err)
	}
	if _, err := s.openWorkspaceLocked(id, true); err != nil {
		return fmt.Errorf("create default workspace: %w", err)
	}
	if err := s.setMetaLocked("initialized", "1"); err != nil {
		return err
	}
	_ = s.setMetaLocked("welcome_seeded", "1")
	_ = s.setLastWorkspaceLocked(id)
	return nil
}

// Info exposes the resolved data paths.
func (s *Store) Info() datadir.Info { return s.info }

// AppDB is used by the plugin registry.
func (s *Store) AppDB() *sql.DB { return s.appDB }

// Close checkpoints WAL state and closes every database.
func (s *Store) Close() error {
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return nil
	}
	s.closed = true
	s.mu.Unlock()

	// Stop an in-flight daily backup and wait for it to clean up its temp
	// directory before the databases it reads from are closed.
	s.cancelBackup()
	s.backupWG.Wait()

	s.mu.Lock()
	workspaces := make([]*WorkspaceDB, 0, len(s.workspaces))
	for _, ws := range s.workspaces {
		workspaces = append(workspaces, ws)
	}
	s.workspaces = map[string]*WorkspaceDB{}
	s.mu.Unlock()

	var firstErr error
	for _, ws := range workspaces {
		_, _ = ws.DB.Exec("PRAGMA wal_checkpoint(TRUNCATE)")
		if err := ws.DB.Close(); err != nil && firstErr == nil {
			firstErr = err
		}
	}
	s.appMu.Lock()
	_, _ = s.appDB.Exec("PRAGMA wal_checkpoint(TRUNCATE)")
	if err := s.appDB.Close(); err != nil && firstErr == nil {
		firstErr = err
	}
	s.appMu.Unlock()
	return firstErr
}

// ListWorkspaces returns registry entries with live page counts.
func (s *Store) ListWorkspaces() ([]Workspace, error) {
	s.appMu.Lock()
	defer s.appMu.Unlock()
	rows, err := s.appDB.Query(`SELECT id,name,created_at,updated_at,last_opened_at,path FROM workspaces ORDER BY position, created_at`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Workspace
	for rows.Next() {
		var w Workspace
		if err := rows.Scan(&w.ID, &w.Name, &w.CreatedAt, &w.UpdatedAt, &w.LastOpenedAt, &w.Path); err != nil {
			return nil, err
		}
		if ws, err := s.workspace(w.ID); err == nil {
			var n int
			if err := ws.DB.QueryRow(`SELECT COUNT(*) FROM pages WHERE deleted_at IS NULL`).Scan(&n); err == nil {
				w.PageCount = n
			}
		}
		out = append(out, w)
	}
	return out, rows.Err()
}

// CreateWorkspace creates a new workspace in the app data folder.
func (s *Store) CreateWorkspace(name string) (Workspace, error) {
	return s.CreateWorkspaceIn(name, "")
}

// WorkspaceFolder is the folder a new workspace called name gets inside
// parent: parent/<name>, or "<name> (2)"… when that is taken, so a chosen
// folder's existing files are never mixed with the workspace. An empty parent
// means the default location and returns the app's workspaces folder.
func (s *Store) WorkspaceFolder(parent, name string) (string, error) {
	parent = strings.TrimSpace(parent)
	if parent == "" {
		return s.info.WorkspacesDir, nil
	}
	if !filepath.IsAbs(parent) {
		return "", errors.New("choose a folder for the workspace")
	}
	parent = filepath.Clean(parent)
	if st, err := os.Stat(parent); err != nil || !st.IsDir() {
		return "", errors.New("that folder is not available")
	}
	real := resolveLinks(parent)
	if within(real, resolveLinks(s.info.Root)) {
		return "", errors.New("that folder is inside Noteral's app data folder — use the default location instead")
	}
	s.appMu.Lock()
	rows, err := s.appDB.Query(`SELECT name, path FROM workspaces WHERE path != ''`)
	type placed struct{ name, path string }
	var taken []placed
	if err == nil {
		for rows.Next() {
			var p placed
			if rows.Scan(&p.name, &p.path) == nil {
				taken = append(taken, p)
			}
		}
		_ = rows.Close()
	}
	s.appMu.Unlock()
	for _, p := range taken {
		if within(real, resolveLinks(p.path)) {
			return "", fmt.Errorf("that folder is inside the workspace “%s” — choose another folder", p.name)
		}
	}
	return uniqueDir(filepath.Join(parent, safeFileName(cleanWorkspaceName(name), "Workspace"))), nil
}

// CreateWorkspaceIn creates a workspace, starting with the welcome library, in
// a new folder inside parent (see WorkspaceFolder), or in the app data folder
// when parent is empty.
func (s *Store) CreateWorkspaceIn(name, parent string) (Workspace, error) {
	name = cleanWorkspaceName(name)
	id := "ws_" + randomHex(8)
	now := nowString()
	root, custom := s.info.DefaultWorkspaceRoot(id), ""
	if strings.TrimSpace(parent) != "" {
		dir, err := s.WorkspaceFolder(parent, name)
		if err != nil {
			return Workspace{}, err
		}
		root, custom = dir, dir
		// Mkdir, not MkdirAll: the folder must be new, so cleaning up after a
		// failure can only ever remove what was made here.
		if err := os.Mkdir(root, 0o755); err != nil {
			return Workspace{}, fmt.Errorf("create workspace folder: %w", err)
		}
		s.info.SetWorkspaceRoot(id, custom)
	} else if err := os.MkdirAll(root, 0o755); err != nil {
		return Workspace{}, fmt.Errorf("create workspace directory: %w", err)
	}
	fail := func(ws *WorkspaceDB, err error) (Workspace, error) {
		if ws != nil {
			s.mu.Lock()
			delete(s.workspaces, id)
			s.mu.Unlock()
			_ = ws.DB.Close()
		}
		s.info.SetWorkspaceRoot(id, "")
		_ = os.RemoveAll(root)
		return Workspace{}, err
	}
	s.mu.Lock()
	ws, err := s.openWorkspaceLocked(id, false)
	s.mu.Unlock()
	if err != nil {
		return fail(nil, err)
	}
	// A new workspace starts like the first one: with the Welcome folder, its
	// start page open.
	if err := s.seedFirstPage(ws, "Untitled", true); err != nil {
		return fail(ws, err)
	}
	var pages int
	_ = ws.DB.QueryRow(`SELECT COUNT(*) FROM pages WHERE deleted_at IS NULL`).Scan(&pages)
	s.appMu.Lock()
	_, err = s.appDB.Exec(`INSERT INTO workspaces(id,name,created_at,updated_at,last_opened_at,position,path) VALUES(?,?,?,?,?,(SELECT COALESCE(MAX(position),0)+1 FROM workspaces),?)`, id, name, now, now, now, custom)
	s.appMu.Unlock()
	if err != nil {
		return fail(ws, err)
	}
	return Workspace{ID: id, Name: name, CreatedAt: now, UpdatedAt: now, LastOpenedAt: now, PageCount: pages, Path: custom}, nil
}

// RenameWorkspace updates a workspace name.
func (s *Store) RenameWorkspace(id, name string) (Workspace, error) {
	name = cleanWorkspaceName(name)
	s.appMu.Lock()
	defer s.appMu.Unlock()
	now := nowString()
	res, err := s.appDB.Exec(`UPDATE workspaces SET name=?, updated_at=? WHERE id=?`, name, now, id)
	if err != nil {
		return Workspace{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return Workspace{}, fmt.Errorf("workspace not found")
	}
	var w Workspace
	if err := s.appDB.QueryRow(`SELECT id,name,created_at,updated_at,last_opened_at,path FROM workspaces WHERE id=?`, id).Scan(&w.ID, &w.Name, &w.CreatedAt, &w.UpdatedAt, &w.LastOpenedAt, &w.Path); err != nil {
		return Workspace{}, err
	}
	return w, nil
}

func (s *Store) setLastWorkspace(id string) error {
	s.appMu.Lock()
	defer s.appMu.Unlock()
	return s.setLastWorkspaceLocked(id)
}

func (s *Store) setLastWorkspaceLocked(id string) error {
	_, err := s.appDB.Exec(`INSERT INTO app_settings(key,value) VALUES('last_workspace',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, id)
	return err
}

// LastWorkspaceID returns the last successfully opened workspace, if any.
func (s *Store) LastWorkspaceID() string {
	s.appMu.Lock()
	defer s.appMu.Unlock()
	var id string
	_ = s.appDB.QueryRow(`SELECT value FROM app_settings WHERE key='last_workspace'`).Scan(&id)
	return id
}

func (s *Store) setMeta(key, value string) error {
	s.appMu.Lock()
	defer s.appMu.Unlock()
	return s.setMetaLocked(key, value)
}

func (s *Store) setMetaLocked(key, value string) error {
	_, err := s.appDB.Exec(`INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, key, value)
	return err
}

// GetAppSettings loads global visual settings.
func (s *Store) GetAppSettings() AppSettings {
	out := DefaultAppSettings()
	s.appMu.Lock()
	defer s.appMu.Unlock()
	var raw string
	if err := s.appDB.QueryRow(`SELECT value FROM app_settings WHERE key='app'`).Scan(&raw); err != nil {
		return out
	}
	_ = jsonUnmarshal(raw, &out)
	if out.LeftWidth < 200 || out.LeftWidth > 520 {
		out.LeftWidth = 272
	}
	if out.RightWidth < 220 || out.RightWidth > 520 {
		out.RightWidth = 296
	}
	if out.Theme != "light" && out.Theme != "dark" && out.Theme != "system" {
		out.Theme = "system"
	}
	if out.EditorFont != "serif" && out.EditorFont != "sans" {
		out.EditorFont = "serif"
	}
	if out.FontSize < 15 || out.FontSize > 20 {
		out.FontSize = 17
	}
	if out.LineHeight < 1.45 || out.LineHeight > 1.9 {
		out.LineHeight = 1.68
	}
	if out.PageWidth < 640 || out.PageWidth > 900 {
		out.PageWidth = 780
	}
	if out.AutosaveDelay < 300 || out.AutosaveDelay > 2000 {
		out.AutosaveDelay = 700
	}
	out.Shortcuts = sanitizeShortcuts(out.Shortcuts)
	return out
}

const (
	maxShortcuts         = 200
	maxShortcutIDBytes   = 120
	maxShortcutKeysBytes = 40
)

// sanitizeShortcuts keeps the user's key bindings within bounds: never nil,
// no empty or oversized ids and keys, at most 200 entries (by id order).
func sanitizeShortcuts(in map[string]string) map[string]string {
	out := map[string]string{}
	ids := make([]string, 0, len(in))
	for id, keys := range in {
		if id == "" || keys == "" || len(id) > maxShortcutIDBytes || len(keys) > maxShortcutKeysBytes {
			continue
		}
		ids = append(ids, id)
	}
	sort.Strings(ids)
	for _, id := range ids {
		if len(out) >= maxShortcuts {
			break
		}
		out[id] = in[id]
	}
	return out
}

// SaveAppSettings persists global visual settings.
func (s *Store) SaveAppSettings(settings AppSettings) error {
	settings.Shortcuts = sanitizeShortcuts(settings.Shortcuts)
	raw, err := jsonMarshal(settings)
	if err != nil {
		return err
	}
	s.appMu.Lock()
	defer s.appMu.Unlock()
	_, err = s.appDB.Exec(`INSERT INTO app_settings(key,value) VALUES('app',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, raw)
	return err
}

// SwitchWorkspace opens a workspace, validates it, and records it as last used.
func (s *Store) SwitchWorkspace(id string) (*WorkspaceDB, Workspace, error) {
	s.appMu.Lock()
	var w Workspace
	err := s.appDB.QueryRow(`SELECT id,name,created_at,updated_at,last_opened_at,path FROM workspaces WHERE id=?`, id).Scan(&w.ID, &w.Name, &w.CreatedAt, &w.UpdatedAt, &w.LastOpenedAt, &w.Path)
	if err == nil {
		_, err = s.appDB.Exec(`UPDATE workspaces SET last_opened_at=? WHERE id=?`, nowString(), id)
	}
	s.appMu.Unlock()
	if errors.Is(err, sql.ErrNoRows) {
		return nil, Workspace{}, fmt.Errorf("workspace not found")
	}
	if err != nil {
		return nil, Workspace{}, err
	}
	ws, err := s.workspace(id)
	if err != nil {
		return nil, Workspace{}, err
	}
	_ = s.setLastWorkspace(id)
	return ws, w, nil
}

func (s *Store) workspace(id string) (*WorkspaceDB, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return nil, errors.New("store is closed")
	}
	if ws, ok := s.workspaces[id]; ok {
		return ws, nil
	}
	if s.gone[id] {
		return nil, errors.New("workspace not found")
	}
	return s.openWorkspaceLocked(id, false)
}

func (s *Store) openWorkspaceLocked(id string, seedWelcome bool) (*WorkspaceDB, error) {
	if !idPattern.MatchString(id) {
		return nil, fmt.Errorf("invalid workspace id")
	}
	if dir := s.info.CustomWorkspaceRoot(id); dir != "" {
		// A chosen folder that went away (an unplugged drive, a moved folder)
		// must not quietly become a new, empty workspace.
		if st, err := os.Stat(dir); err != nil || !st.IsDir() {
			return nil, fmt.Errorf("this workspace's folder is missing: %s", dir)
		}
	}
	if err := os.MkdirAll(s.info.AssetsDir(id), 0o755); err != nil {
		return nil, fmt.Errorf("create workspace folder: %w", err)
	}
	db, err := openDB(s.info.WorkspaceDB(id))
	if err != nil {
		return nil, fmt.Errorf("open workspace %s: %w", id, err)
	}
	ws := &WorkspaceDB{DB: db, ID: id}
	if err := migrateWorkspace(db); err != nil {
		_ = db.Close()
		return nil, err
	}
	if err := ensureVersionTables(db); err != nil {
		_ = db.Close()
		return nil, err
	}
	if err := rescanPageLinks(db); err != nil {
		// Backlinks are derived data; a failed rebuild must not lock the
		// workspace. The next open tries again.
		log.Printf("noteral: workspace %s: %v", id, err)
	}
	if err := ensureWorkspaceSeed(ws); err != nil {
		_ = db.Close()
		return nil, err
	}
	if seedWelcome {
		var seeded string
		_ = s.appDB.QueryRow(`SELECT value FROM meta WHERE key='welcome_seeded'`).Scan(&seeded)
		if seeded == "" {
			if err := seedWelcomePage(ws); err != nil {
				_ = db.Close()
				return nil, err
			}
		}
	}
	s.workspaces[id] = ws
	log.Printf("noteral: opened workspace %s", id)
	return ws, nil
}

func (s *Store) seedFirstPage(ws *WorkspaceDB, title string, welcome bool) error {
	var n int
	if err := ws.DB.QueryRow(`SELECT COUNT(*) FROM pages`).Scan(&n); err != nil {
		return err
	}
	if n > 0 {
		return nil
	}
	if welcome {
		return seedWelcomePage(ws)
	}
	doc := emptyDocument()
	now := nowString()
	_, err := ws.DB.Exec(`INSERT INTO pages(id,parent_id,title,icon,position,doc_json,text_content,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)`,
		"pg_"+randomHex(8), "", title, "", 0, doc, "", 1, now, now)
	return err
}

func ensureWorkspaceSeed(ws *WorkspaceDB) error {
	var n int
	if err := ws.DB.QueryRow(`SELECT COUNT(*) FROM pages`).Scan(&n); err != nil {
		return err
	}
	if n == 0 {
		return nil
	}
	return nil
}

func migrateWorkspace(db *sql.DB) error {
	var version int
	if err := db.QueryRow("PRAGMA user_version").Scan(&version); err != nil {
		return err
	}
	if version > workspaceSchemaVersion {
		return fmt.Errorf("workspace was created by a newer version (schema %d, this build supports %d)", version, workspaceSchemaVersion)
	}
	if version == 0 {
		tx, err := db.Begin()
		if err != nil {
			return err
		}
		defer tx.Rollback()
		stmts := []string{
			`CREATE TABLE IF NOT EXISTS pages (
				seq INTEGER PRIMARY KEY AUTOINCREMENT,
				id TEXT NOT NULL UNIQUE,
				parent_id TEXT NOT NULL DEFAULT '',
				title TEXT NOT NULL DEFAULT '',
				icon TEXT NOT NULL DEFAULT '',
				cover TEXT NOT NULL DEFAULT '',
				position REAL NOT NULL DEFAULT 0,
				doc_json TEXT NOT NULL DEFAULT '[]',
				text_content TEXT NOT NULL DEFAULT '',
				revision INTEGER NOT NULL DEFAULT 1,
				created_at TEXT NOT NULL,
				updated_at TEXT NOT NULL,
				deleted_at TEXT,
				kind TEXT NOT NULL DEFAULT 'page',
				data TEXT NOT NULL DEFAULT '',
				props_text TEXT NOT NULL DEFAULT ''
			)`,
			`CREATE INDEX IF NOT EXISTS idx_pages_parent ON pages(parent_id, position)`,
			`CREATE INDEX IF NOT EXISTS idx_pages_updated ON pages(updated_at)`,
			`CREATE TABLE IF NOT EXISTS page_links (
				source_page_id TEXT NOT NULL,
				target_page_id TEXT NOT NULL,
				created_at TEXT NOT NULL,
				PRIMARY KEY(source_page_id,target_page_id)
			)`,
			`CREATE INDEX IF NOT EXISTS idx_links_target ON page_links(target_page_id)`,
			`CREATE TABLE IF NOT EXISTS favorites (
				page_id TEXT PRIMARY KEY,
				created_at TEXT NOT NULL
			)`,
			`CREATE TABLE IF NOT EXISTS recent (
				page_id TEXT PRIMARY KEY,
				opened_at TEXT NOT NULL
			)`,
			`CREATE TABLE IF NOT EXISTS tabs (
				page_id TEXT PRIMARY KEY,
				position INTEGER NOT NULL
			)`,
			`CREATE TABLE IF NOT EXISTS workspace_settings (
				key TEXT PRIMARY KEY,
				value TEXT NOT NULL
			)`,
		}
		stmts = append(stmts, pagesFTSStatements...)
		stmts = append(stmts, `PRAGMA user_version = 4`)
		for _, stmt := range stmts {
			if _, err := tx.Exec(stmt); err != nil {
				return fmt.Errorf("initialize workspace database: %w", err)
			}
		}
		if err := tx.Commit(); err != nil {
			return err
		}
		return nil
	}
	if version == 1 {
		tx, err := db.Begin()
		if err != nil {
			return err
		}
		defer tx.Rollback()
		if _, err := tx.Exec(`ALTER TABLE pages ADD COLUMN cover TEXT NOT NULL DEFAULT ''`); err != nil {
			return fmt.Errorf("add page cover column: %w", err)
		}
		if _, err := tx.Exec(`PRAGMA user_version = 2`); err != nil {
			return fmt.Errorf("upgrade workspace schema: %w", err)
		}
		if err := tx.Commit(); err != nil {
			return err
		}
		version = 2
	}
	if version == 2 {
		tx, err := db.Begin()
		if err != nil {
			return err
		}
		defer tx.Rollback()
		for _, stmt := range []string{
			`ALTER TABLE pages ADD COLUMN kind TEXT NOT NULL DEFAULT 'page'`,
			`ALTER TABLE pages ADD COLUMN data TEXT NOT NULL DEFAULT ''`,
			`PRAGMA user_version = 3`,
		} {
			if _, err := tx.Exec(stmt); err != nil {
				return fmt.Errorf("upgrade workspace schema to 3: %w", err)
			}
		}
		if err := tx.Commit(); err != nil {
			return err
		}
		version = 3
	}
	if version == 3 {
		if err := migrateWorkspaceTo4(db); err != nil {
			return fmt.Errorf("upgrade workspace schema to 4: %w", err)
		}
	}
	return nil
}

// pagesFTSStatements create the full-text index over page titles, body text
// and database property values, with the triggers that keep it in sync.
var pagesFTSStatements = []string{
	`CREATE VIRTUAL TABLE IF NOT EXISTS pages_fts USING fts5(
		title, text_content, props_text, content='pages', content_rowid='seq',
		tokenize='unicode61 remove_diacritics 2'
	)`,
	`CREATE TRIGGER IF NOT EXISTS pages_ai AFTER INSERT ON pages BEGIN
		INSERT INTO pages_fts(rowid,title,text_content,props_text) VALUES(new.seq,new.title,new.text_content,new.props_text);
	END`,
	`CREATE TRIGGER IF NOT EXISTS pages_ad AFTER DELETE ON pages BEGIN
		INSERT INTO pages_fts(pages_fts,rowid,title,text_content,props_text) VALUES('delete',old.seq,old.title,old.text_content,old.props_text);
	END`,
	`CREATE TRIGGER IF NOT EXISTS pages_au AFTER UPDATE OF title,text_content,props_text ON pages BEGIN
		INSERT INTO pages_fts(pages_fts,rowid,title,text_content,props_text) VALUES('delete',old.seq,old.title,old.text_content,old.props_text);
		INSERT INTO pages_fts(rowid,title,text_content,props_text) VALUES(new.seq,new.title,new.text_content,new.props_text);
	END`,
}

// migrateWorkspaceTo4 adds props_text, rebuilds the full-text index with it
// and fills it for every existing database row.
func migrateWorkspaceTo4(db *sql.DB) error {
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	stmts := []string{
		`ALTER TABLE pages ADD COLUMN props_text TEXT NOT NULL DEFAULT ''`,
		`DROP TRIGGER IF EXISTS pages_ai`,
		`DROP TRIGGER IF EXISTS pages_ad`,
		`DROP TRIGGER IF EXISTS pages_au`,
		`DROP TABLE IF EXISTS pages_fts`,
	}
	for _, stmt := range stmts {
		if _, err := tx.Exec(stmt); err != nil {
			return err
		}
	}
	rows, err := tx.Query(`SELECT r.id FROM pages r JOIN pages d ON d.id=r.parent_id WHERE d.kind=?`, KindDatabase)
	if err != nil {
		return err
	}
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return err
		}
		ids = append(ids, id)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	// Filled before the new index and triggers exist; the rebuild reads it all.
	if err := refreshPropsText(tx, ids...); err != nil {
		return err
	}
	stmts = append(append([]string{}, pagesFTSStatements...),
		`INSERT INTO pages_fts(pages_fts) VALUES('rebuild')`,
		`PRAGMA user_version = 4`,
	)
	for _, stmt := range stmts {
		if _, err := tx.Exec(stmt); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func nowString() string { return time.Now().UTC().Format(time.RFC3339Nano) }
