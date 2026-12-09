// Package service exposes the narrow, typed Go API that the React renderer
// consumes through generated Wails bindings.
package service

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"

	"noteral/internal/ai"
	"noteral/internal/assets"
	"noteral/internal/blocknote"
	"noteral/internal/datadir"
	"noteral/internal/plugins"
	"noteral/internal/store"
	"noteral/internal/updates"
	"noteral/internal/web"
)

// Version is the application version displayed in Settings/About.
const Version = "0.1.4"

// AppService is bound to the webview.
type AppService struct {
	store   *store.Store
	assets  *assets.Manager
	plugins *plugins.Manager
	ai      *ai.Manager
	web     *web.Client
	// localWeb may dial loopback and private addresses; only for plugins holding "network.local".
	localWeb     *web.Client
	localWebOnce sync.Once
	info         datadir.Info
	app          *application.App
	// flush carries the renderer's answer to a close request: true when every
	// edit was saved. It holds at most one answer.
	flush     chan bool
	closeMu   sync.Mutex
	closeFunc func()

	updatesMu sync.Mutex
	updates   *updates.Manager
}

func New(st *store.Store, am *assets.Manager, pm *plugins.Manager, info datadir.Info) *AppService {
	pm.SetAppVersion(Version)
	return &AppService{store: st, assets: am, plugins: pm, ai: ai.New(info.Root), web: web.New(), info: info, flush: make(chan bool, 1)}
}

// SetApp is called immediately after application.New so dialogs can be shown.
func (s *AppService) SetApp(app *application.App) {
	s.app = app
	if app != nil {
		s.store.SetOnTrashPurged(func(workspaceID string) { app.Event.Emit("noteral:trash-purged", workspaceID) })
	}
}

// Bootstrap is called once at startup.
type Bootstrap struct {
	AppName       string            `json:"appName"`
	Version       string            `json:"version"`
	DataDir       string            `json:"dataDir"`
	Platform      string            `json:"platform"`
	Workspaces    []store.Workspace `json:"workspaces"`
	LastWorkspace string            `json:"lastWorkspaceId"`
	Settings      store.AppSettings `json:"settings"`
	DataWritable  bool              `json:"dataWritable"`
}

func (s *AppService) Bootstrap() (Bootstrap, error) {
	ws, err := s.store.ListWorkspaces()
	if err != nil {
		return Bootstrap{}, err
	}
	return Bootstrap{
		AppName:       "Noteral",
		Version:       Version,
		DataDir:       s.info.Root,
		Platform:      runtime.GOOS,
		Workspaces:    ws,
		LastWorkspace: s.store.LastWorkspaceID(),
		Settings:      s.store.GetAppSettings(),
		DataWritable:  true,
	}, nil
}

func (s *AppService) ListWorkspaces() ([]store.Workspace, error) {
	return s.store.ListWorkspaces()
}

func (s *AppService) CreateWorkspace(name string) (store.WorkspaceSnapshot, error) {
	w, err := s.store.CreateWorkspace(name)
	if err != nil {
		return store.WorkspaceSnapshot{}, err
	}
	return s.store.Snapshot(w.ID)
}

// CreateWorkspaceIn creates a workspace in a new folder inside parent (named
// after the workspace), or in the app data folder when parent is empty.
func (s *AppService) CreateWorkspaceIn(name, parent string) (store.WorkspaceSnapshot, error) {
	w, err := s.store.CreateWorkspaceIn(name, parent)
	if err != nil {
		return store.WorkspaceSnapshot{}, err
	}
	return s.store.Snapshot(w.ID)
}

// WorkspaceFolder previews the folder CreateWorkspaceIn would use: the new
// folder inside parent, or the app's workspaces folder when parent is empty.
func (s *AppService) WorkspaceFolder(parent, name string) (string, error) {
	return s.store.WorkspaceFolder(parent, name)
}

// ChooseWorkspaceFolder asks where a new workspace should be kept. A
// cancelled dialog returns "" with no error.
func (s *AppService) ChooseWorkspaceFolder() (string, error) {
	if s.app == nil {
		return "", fmt.Errorf("dialogs are unavailable")
	}
	return s.app.Dialog.OpenFile().
		SetTitle("Choose where to keep the workspace").
		SetButtonText("Choose folder").
		CanChooseFiles(false).
		CanChooseDirectories(true).
		CanCreateDirectories(true).
		PromptForSingleSelection()
}

func (s *AppService) RenameWorkspace(id, name string) (store.Workspace, error) {
	return s.store.RenameWorkspace(id, name)
}

// OpenWorkspace switches the active workspace and returns its page tree plus
// per-workspace UI state. Document bodies remain lazy.
func (s *AppService) OpenWorkspace(id string) (store.WorkspaceSnapshot, error) {
	return s.store.Snapshot(id)
}

func (s *AppService) OpenPage(workspaceID, pageID string) (store.PageDocument, error) {
	return s.store.OpenPage(workspaceID, pageID)
}

func (s *AppService) CreatePage(workspaceID, parentID string) (store.PageDocument, error) {
	return s.store.CreatePage(workspaceID, parentID)
}

// CreateItem creates a page, folder or database. Title and data may be empty.
func (s *AppService) CreateItem(workspaceID, parentID, kind, title, data string) (store.PageDocument, error) {
	return s.store.CreateItem(workspaceID, parentID, kind, title, data)
}

// CreateItems creates many items of one kind at once (bulk database rows).
func (s *AppService) CreateItems(workspaceID, parentID, kind string, items []store.NewItem) ([]store.PageMeta, error) {
	return s.store.CreateItems(workspaceID, parentID, kind, items)
}

// SetPageData stores a database schema or a database row's property values.
func (s *AppService) SetPageData(workspaceID, pageID, data string) (store.PageMeta, error) {
	return s.store.SetPageData(workspaceID, pageID, data)
}

func (s *AppService) RenamePage(workspaceID, pageID, title string) (store.PageMeta, error) {
	return s.store.RenamePage(workspaceID, pageID, title)
}

func (s *AppService) SetPageAppearance(workspaceID, pageID, icon, cover string) (store.PageMeta, error) {
	return s.store.SetPageAppearance(workspaceID, pageID, icon, cover)
}

// DuplicateResult is the new page plus the refreshed shell state.
type DuplicateResult struct {
	PageID   string                  `json:"pageId"`
	Snapshot store.WorkspaceSnapshot `json:"snapshot"`
}

// DeletePage is kept for older renderers; it now moves the page to the trash
// rather than removing it permanently.
func (s *AppService) DeletePage(workspaceID, pageID string) (store.WorkspaceSnapshot, error) {
	return s.TrashPage(workspaceID, pageID)
}

func (s *AppService) TrashPage(workspaceID, pageID string) (store.WorkspaceSnapshot, error) {
	if err := s.store.TrashPage(workspaceID, pageID); err != nil {
		return store.WorkspaceSnapshot{}, err
	}
	return s.store.Snapshot(workspaceID)
}

func (s *AppService) RestorePage(workspaceID, pageID string) (store.WorkspaceSnapshot, error) {
	if err := s.store.RestorePage(workspaceID, pageID); err != nil {
		return store.WorkspaceSnapshot{}, err
	}
	return s.store.Snapshot(workspaceID)
}

func (s *AppService) DeletePagePermanently(workspaceID, pageID string) (store.WorkspaceSnapshot, error) {
	if err := s.store.DeletePagePermanently(workspaceID, pageID); err != nil {
		return store.WorkspaceSnapshot{}, err
	}
	return s.store.Snapshot(workspaceID)
}

func (s *AppService) EmptyTrash(workspaceID string) (store.WorkspaceSnapshot, error) {
	if err := s.store.EmptyTrash(workspaceID); err != nil {
		return store.WorkspaceSnapshot{}, err
	}
	return s.store.Snapshot(workspaceID)
}

// GetTrashRetention is how many days pages stay in the trash before they are
// deleted for good. 0, the default, means never.
func (s *AppService) GetTrashRetention() int { return s.store.TrashRetentionDays() }

// SetTrashRetention sets the automatic-emptying policy: 0 (never), 30 or 90
// days. Expired pages are removed by the daily maintenance pass, after that
// day's backup.
func (s *AppService) SetTrashRetention(days int) (int, error) {
	if err := s.store.SetTrashRetentionDays(days); err != nil {
		return 0, err
	}
	return s.store.TrashRetentionDays(), nil
}

// ScanUnusedAssets lists the workspace's attachment files that nothing
// mentions any more. It never deletes anything.
func (s *AppService) ScanUnusedAssets(workspaceID string) (store.UnusedAssetsReport, error) {
	return s.store.UnusedAssets(workspaceID, store.UnusedAssetMinAge)
}

// DeleteUnusedAssets removes attachments the user picked from a scan. Each
// file is checked again first and kept when it is in use by then.
func (s *AppService) DeleteUnusedAssets(workspaceID string, paths []string) (store.DeleteAssetsResult, error) {
	return s.store.DeleteUnusedAssets(workspaceID, paths)
}

func (s *AppService) DuplicatePage(workspaceID, pageID string) (DuplicateResult, error) {
	newID, err := s.store.DuplicatePage(workspaceID, pageID)
	if err != nil {
		return DuplicateResult{}, err
	}
	snapshot, err := s.store.Snapshot(workspaceID)
	if err != nil {
		return DuplicateResult{}, err
	}
	return DuplicateResult{PageID: newID, Snapshot: snapshot}, nil
}

func (s *AppService) MovePage(workspaceID, pageID, newParentID, beforeID string) ([]store.PageMeta, error) {
	return s.store.MovePage(workspaceID, pageID, newParentID, beforeID)
}

// ReorderChildren puts a parent's children ("" for the top level) in the given order.
// Unknown ids are ignored and children left out keep their order after the rest.
func (s *AppService) ReorderChildren(workspaceID, parentID string, orderedIDs []string) ([]store.PageMeta, error) {
	return s.store.ReorderChildren(workspaceID, parentID, orderedIDs)
}

func (s *AppService) SavePage(workspaceID, pageID, docJSON string, expectedRevision int64) (store.SaveResult, error) {
	return s.store.SavePage(workspaceID, pageID, docJSON, expectedRevision)
}

// ResolveConflict settles a save that hit ERR_CONFLICT. seenRevision is the
// stored revision the conflict reported. keepMine writes docJSON over the page;
// otherwise docJSON is only kept in page history. The version not kept stays
// in page history either way.
func (s *AppService) ResolveConflict(workspaceID, pageID, docJSON string, seenRevision int64, keepMine bool) (store.SaveResult, error) {
	return s.store.ResolveConflict(workspaceID, pageID, docJSON, seenRevision, keepMine)
}

// ListPageVersions returns a page's history snapshots, newest first.
func (s *AppService) ListPageVersions(workspaceID, pageID string) ([]store.PageVersion, error) {
	return s.store.ListPageVersions(workspaceID, pageID)
}

// GetPageVersion returns one snapshot with its body and a Markdown preview.
func (s *AppService) GetPageVersion(workspaceID, pageID string, versionID int64) (store.PageVersionDocument, error) {
	return s.store.GetPageVersion(workspaceID, pageID, versionID)
}

// RestorePageVersion replaces the page body with a snapshot (after snapshotting
// the current body) and returns the reloaded page.
func (s *AppService) RestorePageVersion(workspaceID, pageID string, versionID int64) (store.PageDocument, error) {
	return s.store.RestorePageVersion(workspaceID, pageID, versionID)
}

func (s *AppService) SaveUITabs(workspaceID string, tabs []string, activeTab string, homeTabs map[string]store.HomeTabSettings, layout string, homeViews json.RawMessage, homePrefs json.RawMessage) error {
	return s.store.SaveUITabs(workspaceID, tabs, activeTab, homeTabs, layout, homeViews, homePrefs)
}

func (s *AppService) ToggleFavorite(workspaceID, pageID string) (bool, error) {
	return s.store.ToggleFavorite(workspaceID, pageID)
}

func (s *AppService) GetFavorites(workspaceID string) ([]string, error) {
	return s.store.GetFavorites(workspaceID)
}

func (s *AppService) GetRecent(workspaceID string) ([]store.PageMeta, error) {
	return s.store.GetRecent(workspaceID)
}

func (s *AppService) GetBacklinks(workspaceID, pageID string) ([]store.PageMeta, error) {
	return s.store.GetBacklinks(workspaceID, pageID)
}

// GetPageMentions returns the pages that link to pageID, with the sentence
// around each link, and the pages that name it without linking.
func (s *AppService) GetPageMentions(workspaceID, pageID string) (store.PageMentions, error) {
	return s.store.GetPageMentions(workspaceID, pageID)
}

// LinkMention turns an unlinked mention of targetPageID in one block of
// sourcePageID into a page link.
func (s *AppService) LinkMention(workspaceID, sourcePageID, blockID, targetPageID string) (store.SaveResult, error) {
	return s.store.LinkMention(workspaceID, sourcePageID, blockID, targetPageID)
}

// ListTasks returns every page with checklist items, most recently edited
// first, for the Tasks view.
func (s *AppService) ListTasks(workspaceID string) ([]store.PageTasks, error) {
	return s.store.ListTasks(workspaceID)
}

// ListLibrary returns the images, files, links, code, equations and plugin
// blocks written on the workspace's pages.
func (s *AppService) ListLibrary(workspaceID string) (store.LibraryIndex, error) {
	return s.store.ListLibrary(workspaceID)
}

// ListTrashContents returns the trashed pages inside trashed pages.
func (s *AppService) ListTrashContents(workspaceID string) ([]store.PageMeta, error) {
	return s.store.ListTrashContents(workspaceID)
}

// ListTrash returns the workspace's trash (each deleted subtree once).
func (s *AppService) ListTrash(workspaceID string) ([]store.PageMeta, error) {
	return s.store.ListTrash(workspaceID)
}

// SetTaskChecked ticks or unticks one checklist block on a page.
func (s *AppService) SetTaskChecked(workspaceID, pageID, blockID string, checked bool) (store.SaveResult, error) {
	return s.store.SetTaskChecked(workspaceID, pageID, blockID, checked)
}

// ListTags returns every #tag in the workspace with the pages that carry it,
// for the Tags view.
func (s *AppService) ListTags(workspaceID string) ([]store.TagInfo, error) {
	return s.store.ListTags(workspaceID)
}

// RenameTag renames a #tag (and its sub-tags) on every page, merging it into
// the new name when that tag already exists. Each changed page gets a version.
func (s *AppService) RenameTag(workspaceID, from, to string) (store.TagRenameResult, error) {
	return s.store.RenameTag(workspaceID, from, to)
}

// PreviewReplace lists the pages where find occurs, with counts and snippets,
// for the find and replace dialog.
func (s *AppService) PreviewReplace(workspaceID, find string, matchCase bool) ([]store.ReplacePreview, error) {
	return s.store.PreviewReplace(workspaceID, find, matchCase)
}

// ReplaceInPages replaces find with replacement on the listed pages, in one
// transaction. Each changed page gets a version first.
func (s *AppService) ReplaceInPages(workspaceID, find, replacement string, matchCase bool, pageIDs []string) (store.ReplaceResult, error) {
	return s.store.ReplaceInPages(workspaceID, find, replacement, matchCase, pageIDs)
}

// GetLinkGraph returns every page-to-page link in the workspace, for the
// graph view.
func (s *AppService) GetLinkGraph(workspaceID string) (store.LinkGraph, error) {
	return s.store.GetLinkGraph(workspaceID)
}

func (s *AppService) Search(workspaceID, query string, limit int) ([]store.SearchHit, error) {
	return s.store.Search(workspaceID, query, limit)
}

func (s *AppService) GetPageTitles(workspaceID string) (map[string]string, error) {
	return s.store.PageTitles(workspaceID)
}

// SaveAsset accepts a base64 payload from BlockNote's uploadFile callback. The
// browser passes the original filename; Go validates imagery and copies it into
// the workspace before returning a stable relative URL.
func (s *AppService) SaveAsset(workspaceID, pageID, filename, base64Data string) (assets.Asset, error) {
	if _, err := s.store.PageMetaByID(workspaceID, pageID); err != nil {
		return assets.Asset{}, fmt.Errorf("cannot attach a file to a missing page")
	}
	if idx := strings.Index(base64Data, ","); idx >= 0 && strings.Contains(base64Data[:idx], "base64") {
		base64Data = base64Data[idx+1:]
	}
	data, err := base64.StdEncoding.DecodeString(base64Data)
	if err != nil {
		return assets.Asset{}, fmt.Errorf("invalid attachment data")
	}
	return s.assets.Save(workspaceID, filename, data)
}

// ImportAsset opens a picker for an image/file and copies the selection into the
// active workspace. Cancelled dialogs return an empty asset with no error.
func (s *AppService) ImportAsset(workspaceID, pageID string, imagesOnly bool) (assets.Asset, error) {
	if s.app == nil {
		return assets.Asset{}, fmt.Errorf("dialogs are unavailable")
	}
	if _, err := s.store.PageMetaByID(workspaceID, pageID); err != nil {
		return assets.Asset{}, fmt.Errorf("cannot attach a file to a missing page")
	}
	d := s.app.Dialog.OpenFile().SetTitle("Attach a file")
	if imagesOnly {
		d = d.AddFilter("Images", "*.png;*.jpg;*.jpeg;*.gif;*.webp;*.avif;*.bmp")
	} else {
		d = d.AddFilter("All files", "*")
	}
	name, err := d.PromptForSingleSelection()
	if err != nil {
		return assets.Asset{}, err
	}
	if name == "" {
		return assets.Asset{}, nil
	}
	st, err := os.Stat(name)
	if err != nil {
		return assets.Asset{}, err
	}
	if st.Size() > assets.MaxBytes {
		return assets.Asset{}, fmt.Errorf("file is larger than %d MB", assets.MaxBytes>>20)
	}
	data, err := os.ReadFile(name)
	if err != nil {
		return assets.Asset{}, err
	}
	return s.assets.Save(workspaceID, filepath.Base(name), data)
}

type ExportResult struct {
	Path string `json:"path"`
}

func (s *AppService) ExportPageJSON(workspaceID, pageID string) (ExportResult, error) {
	doc, err := s.store.LoadPageForExport(workspaceID, pageID)
	if err != nil {
		return ExportResult{}, err
	}
	path, err := s.saveDialog("Export page as JSON", doc.Title+".json", "JSON document", "*.json")
	if err != nil || path == "" {
		return ExportResult{Path: path}, err
	}
	if !strings.HasSuffix(strings.ToLower(path), ".json") {
		path += ".json"
	}
	var raw json.RawMessage = json.RawMessage(doc.DocJSON)
	if !json.Valid(raw) {
		return ExportResult{}, fmt.Errorf("stored document is not valid JSON")
	}
	assetList, err := blocknote.AssetsFromDocument(doc.DocJSON)
	if err != nil {
		return ExportResult{}, err
	}
	payload := struct {
		Format     string          `json:"format"`
		Version    int             `json:"version"`
		ExportedAt string          `json:"exportedAt"`
		Page       store.PageMeta  `json:"page"`
		Document   json.RawMessage `json:"document"`
		Assets     []string        `json:"assets"`
	}{"noteral-page", 1, time.Now().UTC().Format(time.RFC3339), doc.PageMeta, raw, assetList}
	data, err := json.MarshalIndent(payload, "", "  ")
	if err != nil {
		return ExportResult{}, err
	}
	if err := os.WriteFile(path, data, 0o644); err != nil {
		return ExportResult{}, err
	}
	return ExportResult{Path: path}, nil
}

func (s *AppService) ExportPageMarkdown(workspaceID, pageID string) (ExportResult, error) {
	doc, err := s.store.LoadPageForExport(workspaceID, pageID)
	if err != nil {
		return ExportResult{}, err
	}
	path, err := s.saveDialog("Export page as Markdown", doc.Title+".md", "Markdown", "*.md")
	if err != nil || path == "" {
		return ExportResult{Path: path}, err
	}
	if !strings.HasSuffix(strings.ToLower(path), ".md") {
		path += ".md"
	}
	base := strings.TrimSuffix(filepath.Base(path), filepath.Ext(path))
	folder := base + ".assets"
	assetMap := map[string]string{}
	refs, refErr := blocknote.AssetsFromDocument(doc.DocJSON)
	if refErr != nil {
		return ExportResult{}, refErr
	}
	for _, rel := range refs {
		clean := filepath.ToSlash(strings.TrimPrefix(rel, "./"))
		if clean == "" || strings.HasPrefix(clean, "../") {
			continue
		}
		dest := filepath.Join(filepath.Dir(path), folder, filepath.FromSlash(clean))
		if err := s.assets.CopyTo(workspaceID, clean, dest); err != nil {
			// Missing assets should not make the text unexportable.
			continue
		}
		assetMap[rel] = folder + "/" + clean
	}
	md, _, err := s.store.BuildMarkdown(workspaceID, pageID, func(rel string) string {
		if repl, ok := assetMap[rel]; ok {
			return repl
		}
		return rel
	})
	if err != nil {
		return ExportResult{}, err
	}
	if err := os.WriteFile(path, []byte(md), 0o644); err != nil {
		return ExportResult{}, err
	}
	return ExportResult{Path: path}, nil
}

// SaveTextFile asks where to save `content` (UTF-8 text the renderer built,
// such as a CSV export) and writes it. `pattern` is a filter like "*.csv"; its
// extension is added when the chosen name lacks it. A cancelled dialog returns
// an empty path.
func (s *AppService) SaveTextFile(title, filename, filterName, pattern, content string) (ExportResult, error) {
	path, err := s.saveDialog(title, filename, filterName, pattern)
	if err != nil || path == "" {
		return ExportResult{Path: path}, err
	}
	path = withPatternExt(path, pattern)
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		return ExportResult{}, err
	}
	return ExportResult{Path: path}, nil
}

// SaveBinaryFile is SaveTextFile for bytes: `base64Data` is decoded and
// written to the chosen path. A cancelled dialog returns an empty path.
func (s *AppService) SaveBinaryFile(title, filename, filterName, pattern, base64Data string) (ExportResult, error) {
	data, err := base64.StdEncoding.DecodeString(strings.TrimSpace(base64Data))
	if err != nil {
		return ExportResult{}, fmt.Errorf("invalid file data: %w", err)
	}
	path, err := s.saveDialog(title, filename, filterName, pattern)
	if err != nil || path == "" {
		return ExportResult{Path: path}, err
	}
	path = withPatternExt(path, pattern)
	if err := os.WriteFile(path, data, 0o644); err != nil {
		return ExportResult{}, err
	}
	return ExportResult{Path: path}, nil
}

// withPatternExt adds the extension of a "*.ext" filter pattern to path when
// path does not already end with it (case-insensitively).
func withPatternExt(path, pattern string) string {
	ext := strings.TrimPrefix(strings.TrimSpace(pattern), "*")
	if !strings.HasPrefix(ext, ".") || strings.ContainsAny(ext, "*?;/\\ ") {
		return path
	}
	if strings.HasSuffix(strings.ToLower(path), strings.ToLower(ext)) {
		return path
	}
	return path + ext
}

func (s *AppService) saveDialog(title, filename, filterName, pattern string) (string, error) {
	if s.app == nil {
		return "", fmt.Errorf("dialogs are unavailable")
	}
	d := s.app.Dialog.SaveFile()
	d.SetOptions(&application.SaveFileDialogOptions{Title: title, Filename: filename})
	return d.AddFilter(filterName, pattern).PromptForSingleSelection()
}

func (s *AppService) GetSettings() store.AppSettings { return s.store.GetAppSettings() }

func (s *AppService) SaveSettings(settings store.AppSettings) (store.AppSettings, error) {
	if err := s.store.SaveAppSettings(settings); err != nil {
		return store.AppSettings{}, err
	}
	return s.store.GetAppSettings(), nil
}

// ListBackups returns the backup snapshots on disk, newest first.
func (s *AppService) ListBackups() ([]store.BackupInfo, error) {
	return s.store.ListBackups()
}

// BackupNow writes a manual backup of every workspace immediately.
func (s *AppService) BackupNow() (store.BackupInfo, error) {
	return s.store.BackupNow()
}

// RestoreWorkspaceBackup imports a workspace from a backup as a new workspace;
// the live workspaces are never overwritten.
func (s *AppService) RestoreWorkspaceBackup(backupID, workspaceID string) (store.Workspace, error) {
	return s.store.RestoreWorkspaceBackup(backupID, workspaceID)
}

// ListBackupPages lists the pages of one workspace inside a backup, each
// marked with how it compares with the live page.
func (s *AppService) ListBackupPages(backupID, workspaceID string) ([]store.BackupPage, error) {
	return s.store.ListBackupPages(backupID, workspaceID)
}

// GetBackupPage renders one backup page, and the live page when it exists, for a preview.
func (s *AppService) GetBackupPage(backupID, workspaceID, pageID string) (store.BackupPageDocument, error) {
	return s.store.GetBackupPage(backupID, workspaceID, pageID)
}

// RestoredBackupPage is a page copied out of a backup plus the refreshed shell state.
type RestoredBackupPage struct {
	Restore  store.BackupPageRestore `json:"restore"`
	Snapshot store.WorkspaceSnapshot `json:"snapshot"`
}

// RestoreBackupPage copies a page and its sub-pages out of a backup into a
// live workspace without changing any live page.
func (s *AppService) RestoreBackupPage(backupID, sourceWorkspaceID, pageID, targetWorkspaceID string) (RestoredBackupPage, error) {
	restored, err := s.store.RestoreBackupPage(backupID, sourceWorkspaceID, pageID, targetWorkspaceID)
	if err != nil {
		return RestoredBackupPage{}, err
	}
	snapshot, err := s.store.Snapshot(targetWorkspaceID)
	if err != nil {
		return RestoredBackupPage{}, err
	}
	return RestoredBackupPage{Restore: restored, Snapshot: snapshot}, nil
}

// ChooseBackupFolder asks for a folder to save a library copy into (a USB
// drive or a synced folder). A cancelled dialog returns "" with no error.
func (s *AppService) ChooseBackupFolder() (string, error) {
	if s.app == nil {
		return "", fmt.Errorf("dialogs are unavailable")
	}
	return s.app.Dialog.OpenFile().
		SetTitle("Choose where to save a backup").
		SetButtonText("Save backup here").
		CanChooseFiles(false).
		CanChooseDirectories(true).
		CanCreateDirectories(true).
		PromptForSingleSelection()
}

// SaveBackupCopy writes a complete, verified copy of the library (every
// workspace and attachment) into a new folder inside parent.
func (s *AppService) SaveBackupCopy(parent string) (store.ExternalBackup, error) {
	return s.store.SaveBackupCopy(parent)
}

// RevealBackupCopy shows a folder written by SaveBackupCopy in the file manager.
func (s *AppService) RevealBackupCopy(path string) error {
	if s.app == nil {
		return fmt.Errorf("file manager is unavailable")
	}
	st, err := os.Stat(path)
	if err != nil || !st.IsDir() || !filepath.IsAbs(path) || !strings.HasPrefix(filepath.Base(path), store.ExternalBackupPrefix) {
		return fmt.Errorf("that backup folder is not available")
	}
	return s.app.Env.OpenFileManager(path, false)
}

// ChooseExportFolder asks where a Markdown export should be written.
func (s *AppService) ChooseExportFolder() (string, error) {
	if s.app == nil {
		return "", fmt.Errorf("dialogs are unavailable")
	}
	return s.app.Dialog.OpenFile().
		SetTitle("Choose where to export").
		SetButtonText("Export here").
		CanChooseFiles(false).
		CanChooseDirectories(true).
		CanCreateDirectories(true).
		PromptForSingleSelection()
}

// ExportWorkspaceMarkdown writes every page of a workspace as Markdown files
// (folders, links, attachments, properties as front matter) into a new
// folder inside parent.
func (s *AppService) ExportWorkspaceMarkdown(workspaceID, parent string) (store.MarkdownExport, error) {
	return s.store.ExportWorkspaceMarkdown(workspaceID, parent)
}

// RevealMarkdownExport shows a folder written by ExportWorkspaceMarkdown in
// the file manager.
func (s *AppService) RevealMarkdownExport(path string) error {
	if s.app == nil {
		return fmt.Errorf("file manager is unavailable")
	}
	st, err := os.Stat(path)
	if err != nil || !st.IsDir() || !filepath.IsAbs(path) || !strings.HasPrefix(filepath.Base(path), store.MarkdownExportPrefix) {
		return fmt.Errorf("that export folder is not available")
	}
	return s.app.Env.OpenFileManager(path, false)
}

// DeleteWorkspace moves a workspace (database and attachments) into Deleted
// workspaces. Nothing is erased until PurgeDeletedWorkspace is called.
func (s *AppService) DeleteWorkspace(id string) (store.DeletedWorkspace, error) {
	return s.store.DeleteWorkspace(id)
}

// ListDeletedWorkspaces returns workspaces that can still be restored.
func (s *AppService) ListDeletedWorkspaces() ([]store.DeletedWorkspace, error) {
	return s.store.ListDeletedWorkspaces()
}

// RestoreDeletedWorkspace puts a deleted workspace back in the workspace list.
func (s *AppService) RestoreDeletedWorkspace(entryID string) (store.Workspace, error) {
	return s.store.RestoreDeletedWorkspace(entryID)
}

// PurgeDeletedWorkspace erases a deleted workspace's files for good.
func (s *AppService) PurgeDeletedWorkspace(entryID string) error {
	return s.store.PurgeDeletedWorkspace(entryID)
}

func (s *AppService) GetDataDir() string { return s.info.Root }

func (s *AppService) RevealDataDir() error {
	if s.app == nil {
		return fmt.Errorf("file manager is unavailable")
	}
	return s.app.Env.OpenFileManager(s.info.Root, false)
}

// FlushDone is called by the renderer after it tried to commit every dirty
// editor. saved is false when some edit could not be saved, which cancels the
// close so the user can decide what to do.
func (s *AppService) FlushDone(saved bool) {
	select {
	case s.flush <- saved:
	default:
	}
}

// WaitForFlush is used by the native close hook, not the renderer: it is a
// function rather than a method so it is not bound to the webview. It drops
// any answer left over from an earlier close, calls request to ask the renderer
// to flush, and returns the renderer's answer. A renderer that does not answer
// within timeout is treated as saved, so a hung page can never keep the window
// open.
func WaitForFlush(s *AppService, timeout time.Duration, request func()) bool {
	for drained := false; !drained; {
		select {
		case <-s.flush:
		default:
			drained = true
		}
	}
	if request != nil {
		request()
	}
	select {
	case saved := <-s.flush:
		return saved
	case <-time.After(timeout):
		return true
	}
}

// SetCloseFunc registers how CloseAnyway closes the window without another
// flush. The native close hook sets it; like WaitForFlush it is not bound.
func SetCloseFunc(s *AppService, fn func()) {
	s.closeMu.Lock()
	defer s.closeMu.Unlock()
	s.closeFunc = fn
}

// CloseAnyway closes the window even though some edits were not saved. The
// renderer calls it after the user confirms.
func (s *AppService) CloseAnyway() {
	s.closeMu.Lock()
	fn := s.closeFunc
	s.closeMu.Unlock()
	if fn != nil {
		go fn()
	}
}
