package service

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"noteral/internal/plugins"
)

// pendingZips holds plugin bundles the user picked but has not approved yet.
// The renderer only ever sees an opaque token, never a filesystem path it could
// swap for another one.
var pendingZips = struct {
	sync.Mutex
	paths map[string]string
}{paths: map[string]string{}}

// PickedPlugin describes a local bundle awaiting permission approval.
type PickedPlugin struct {
	Token    string           `json:"token"`
	Manifest plugins.Manifest `json:"manifest"`
	// InstalledVersion is set when the bundle would update an installed plugin.
	InstalledVersion string `json:"installedVersion"`
	Problem          string `json:"problem"`
	// Customization holds the text of a picked customization file (.json, as
	// the plugin manager exports a customization layer). Token and Manifest
	// are empty then; the renderer validates and adds the layer itself.
	Customization string `json:"customization,omitempty"`
}

// PluginEnvironment tells the store which host it is talking to.
type PluginEnvironment struct {
	AppVersion         string   `json:"appVersion"`
	SDKVersion         string   `json:"sdkVersion"`
	DefaultRegistryURL string   `json:"defaultRegistryUrl"`
	AllowedPermissions []string `json:"allowedPermissions"`
	PluginsDirectory   string   `json:"pluginsDirectory"`
}

func (s *AppService) GetPluginEnvironment() PluginEnvironment {
	return PluginEnvironment{
		AppVersion:         Version,
		SDKVersion:         plugins.SDKVersion,
		DefaultRegistryURL: plugins.DefaultRegistryURL,
		AllowedPermissions: plugins.AllowedPermissions(),
		PluginsDirectory:   s.info.PluginsDir,
	}
}

// GetPluginSettings returns an enabled plugin's own settings object.
func (s *AppService) GetPluginSettings(id string) (map[string]any, error) {
	return s.plugins.GetSettings(id)
}

// SavePluginSettings merges a plugin's own settings object.
func (s *AppService) SavePluginSettings(id string, patch map[string]any) (map[string]any, error) {
	return s.plugins.SaveSettings(id, patch)
}

func (s *AppService) ListPlugins() ([]plugins.Info, error) { return s.plugins.List() }

func (s *AppService) TogglePlugin(id string, enabled bool) (plugins.Info, error) {
	return s.plugins.Toggle(id, enabled)
}

func (s *AppService) UninstallPlugin(id string) error { return s.plugins.Uninstall(id) }

// PickPluginBundle opens a file dialog and inspects the chosen zip without
// installing it. Returns an empty token when the user cancels.
func (s *AppService) PickPluginBundle() (PickedPlugin, error) {
	if s.app == nil {
		return PickedPlugin{}, fmt.Errorf("dialogs are unavailable")
	}
	path, err := s.app.Dialog.OpenFile().
		SetTitle("Install a plugin bundle").
		AddFilter("Noteral plugin or customization", "*.zip;*.json").
		AddFilter("Noteral plugin", "*.zip").
		AddFilter("Noteral customization", "*.json").
		PromptForSingleSelection()
	if err != nil || path == "" {
		return PickedPlugin{}, err
	}
	if strings.EqualFold(filepath.Ext(path), ".json") {
		text, err := readCustomizationFile(path)
		if err != nil {
			return PickedPlugin{}, err
		}
		return PickedPlugin{Customization: text}, nil
	}
	man, err := s.plugins.InspectZip(path)
	if err != nil {
		return PickedPlugin{}, err
	}
	buf := make([]byte, 12)
	_, _ = rand.Read(buf)
	token := hex.EncodeToString(buf)
	pendingZips.Lock()
	pendingZips.paths[token] = path
	pendingZips.Unlock()
	picked := PickedPlugin{Token: token, Manifest: man}
	if list, err := s.plugins.List(); err == nil {
		for _, p := range list {
			if p.Manifest.ID == man.ID {
				picked.InstalledVersion = p.Manifest.Version
			}
		}
	}
	if man.MinAppVersion != "" && plugins.CompareVersions(Version, man.MinAppVersion) < 0 {
		picked.Problem = fmt.Sprintf("requires Noteral %s or newer (this is %s)", man.MinAppVersion, Version)
	}
	return picked, nil
}

// maxCustomizationFile caps an imported customization (.json) file.
const maxCustomizationFile = 4 << 20

func readCustomizationFile(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, maxCustomizationFile+1))
	if err != nil {
		return "", err
	}
	if len(data) > maxCustomizationFile {
		return "", fmt.Errorf("customization file is too large")
	}
	if !json.Valid(data) {
		return "", fmt.Errorf("customization file is not valid JSON")
	}
	return string(data), nil
}

// ExportPluginBundle packs an installed plugin into a zip that "Install from
// file" accepts and asks where to save it (default name <id>-<version>.zip).
// Returns the saved path, or "" when the user cancels.
func (s *AppService) ExportPluginBundle(id string) (string, error) {
	man, data, err := s.plugins.ExportZip(strings.TrimSpace(id))
	if err != nil {
		return "", err
	}
	path, err := s.saveDialog("Export plugin", man.ID+"-"+man.Version+".zip", "Noteral plugin", "*.zip")
	if err != nil || path == "" {
		return "", err
	}
	path = withPatternExt(path, "*.zip")
	if err := os.WriteFile(path, data, 0o644); err != nil {
		return "", err
	}
	return path, nil
}

// RenamePlugin changes the display name of a plugin made in Noteral (by the
// assistant or installed from a file). The id and version do not change.
func (s *AppService) RenamePlugin(id, name string) (plugins.Info, error) {
	return s.plugins.Rename(strings.TrimSpace(id), name)
}

// UpdatePluginDetails changes the name, categories, keywords, icon or colour of
// a plugin made in Noteral (by the assistant or installed from a file) without
// reinstalling it. Nil fields stay as they are; iconData uploads an image.
func (s *AppService) UpdatePluginDetails(id string, details plugins.Details) (plugins.Info, error) {
	return s.plugins.UpdateDetails(strings.TrimSpace(id), details)
}

// PluginImage returns an icon, banner or screenshot from an installed
// plugin's bundle as a data: URL.
func (s *AppService) PluginImage(id, path string) (string, error) {
	return s.plugins.Image(strings.TrimSpace(id), path)
}

// CommunityPluginImage returns an image of a community plugin from its latest
// GitHub release (or its repository) as a data: URL, cached in memory.
func (s *AppService) CommunityPluginImage(repo, path string) (string, error) {
	return s.plugins.CommunityImage(repo, path)
}

// InstallPluginBundle installs a previously picked bundle after the user
// approved exactly the listed permissions.
func (s *AppService) InstallPluginBundle(token string, approved []string) (plugins.Info, error) {
	pendingZips.Lock()
	path, ok := pendingZips.paths[token]
	delete(pendingZips.paths, token)
	pendingZips.Unlock()
	if !ok {
		return plugins.Info{}, fmt.Errorf("that bundle is no longer pending; pick it again")
	}
	return s.plugins.InstallFromZip(path, approved)
}

func (s *AppService) ListPluginCatalog() ([]plugins.CatalogEntry, error) {
	return s.plugins.Catalog()
}

func (s *AppService) InstallCatalogPlugin(id string, approved []string) (plugins.Info, error) {
	return s.plugins.InstallCatalog(id, approved)
}

// FetchCommunityRegistry downloads community-plugins.json. An empty URL uses
// the default GitHub-hosted registry.
func (s *AppService) FetchCommunityRegistry(rawURL string) (plugins.RegistryResult, error) {
	rawURL = strings.TrimSpace(rawURL)
	if rawURL == "" {
		rawURL = plugins.DefaultRegistryURL
	}
	return s.plugins.FetchRegistry(rawURL)
}

// GetCommunityRelease reads the latest GitHub Release of a plugin repository.
func (s *AppService) GetCommunityRelease(repo, expectedID string) (plugins.Release, error) {
	return s.plugins.FetchRelease(repo, expectedID)
}

// GetCommunityReadme reads a plugin repository's README for the store's
// details page. Markdown is empty when the repository has none.
func (s *AppService) GetCommunityReadme(repo string) (plugins.Readme, error) {
	return s.plugins.FetchReadme(repo)
}

// InstallCommunityPlugin installs or updates a plugin from its latest release.
func (s *AppService) InstallCommunityPlugin(repo, expectedID string, approved []string) (plugins.Info, error) {
	return s.plugins.InstallFromGitHub(repo, expectedID, approved)
}

// CheckPluginUpdates compares GitHub-installed plugins to their latest release.
func (s *AppService) CheckPluginUpdates() ([]plugins.Update, error) {
	return s.plugins.CheckUpdates()
}

// GetPluginSource returns an installed plugin's manifest, code and styles —
// used by the assistant to read and revise plugins it created.
type PluginSource struct {
	Manifest plugins.Manifest `json:"manifest"`
	Code     string           `json:"code"`
	Styles   string           `json:"styles"`
}

func (s *AppService) GetPluginSource(id string) (PluginSource, error) {
	man, code, css, err := s.plugins.Source(id)
	if err != nil {
		return PluginSource{}, err
	}
	return PluginSource{Manifest: man, Code: code, Styles: css}, nil
}

// InstallGeneratedPlugin installs a single-file plugin written in-app (by the
// assistant or the developer console). The user approved `approved` in the UI.
func (s *AppService) InstallGeneratedPlugin(manifest plugins.Manifest, code, styles string, approved []string) (plugins.Info, error) {
	return s.plugins.InstallGenerated(manifest, code, styles, approved, "assistant")
}

func (s *AppService) GetPluginRuntime(id string) (plugins.Runtime, error) {
	return s.plugins.Runtime(id)
}

// GetPluginStorage returns the raw JSON a plugin stored under key ("" if none).
// scope is "" for global storage or a workspace id.
func (s *AppService) GetPluginStorage(id, scope, key string) (string, error) {
	return s.plugins.StorageGet(id, scope, key)
}

// SetPluginStorage stores raw JSON under key; "" or null deletes it.
func (s *AppService) SetPluginStorage(id, scope, key, value string) error {
	return s.plugins.StorageSet(id, scope, key, value)
}

// DeletePluginStorage removes one key.
func (s *AppService) DeletePluginStorage(id, scope, key string) error {
	return s.plugins.StorageDelete(id, scope, key)
}

// ListPluginStorage lists a plugin's keys in a scope that start with prefix.
func (s *AppService) ListPluginStorage(id, scope, prefix string) ([]plugins.StorageEntry, error) {
	return s.plugins.StorageList(id, scope, prefix)
}

// ClearPluginStorage removes the keys in a scope that start with prefix.
func (s *AppService) ClearPluginStorage(id, scope, prefix string) (int, error) {
	return s.plugins.StorageClear(id, scope, prefix)
}

// GetPluginStorageUsage totals a plugin's storage across scopes.
func (s *AppService) GetPluginStorageUsage(id string) (plugins.StorageUsage, error) {
	return s.plugins.StorageUsage(id)
}

// ReadPluginFile returns a file from a plugin's installed bundle as text or base64.
func (s *AppService) ReadPluginFile(id, path, encoding string) (string, error) {
	return s.plugins.ReadBundledFile(id, path, encoding)
}
