package plugins

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
)

// Categories is the closed set a manifest's "categories" may use. Keep it in
// sync with CATEGORIES in frontend/src/lib/pluginCategories.ts and
// registry/validate.mjs (docs: docs/plugins/manifest.md).
var Categories = []string{
	"appearance",    // Themes & appearance
	"templates",     // Templates
	"editor",        // Blocks & editor
	"views",         // Pages & views
	"databases",     // Databases
	"home",          // Widgets & Home
	"panels",        // Sidebar & panels
	"navigation",    // Navigation & search
	"productivity",  // Productivity
	"ai",            // AI
	"integrations",  // Integrations & sync
	"import-export", // Import & export
	"developer",     // Developer tools
}

const (
	maxCategories  = 3
	maxKeywords    = 12
	maxKeywordLen  = 32
	maxScreenshots = 8
	maxWorksWith   = 8
	// maxImageBytes caps one icon, banner or screenshot.
	maxImageBytes = 3 << 20
	// maxIconUpload caps an icon the user uploads for a plugin they made.
	maxIconUpload = 1 << 20
	// maxReleaseImages caps every image fetched with a GitHub install.
	maxReleaseImages = 12 << 20
)

var (
	categorySet = func() map[string]bool {
		out := map[string]bool{}
		for _, c := range Categories {
			out[c] = true
		}
		return out
	}()
	lucideNameRe = regexp.MustCompile(`^[a-z][a-z0-9]*(-[a-z0-9]+)*$`)
	colorRe      = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)
	imageTypes   = map[string]string{
		".png":  "image/png",
		".jpg":  "image/jpeg",
		".jpeg": "image/jpeg",
		".webp": "image/webp",
		".gif":  "image/gif",
		".svg":  "image/svg+xml",
	}
)

// IsImagePath reports whether rel is a safe bundle-relative image path.
func IsImagePath(rel string) bool {
	if rel == "" || len(rel) > 200 || strings.ContainsAny(rel, "\\:?#") || strings.HasPrefix(rel, "/") {
		return false
	}
	clean := path.Clean(rel)
	if clean != rel || clean == "." || strings.HasPrefix(clean, "../") || strings.HasPrefix(clean, ".") || strings.Contains(clean, "/.") {
		return false
	}
	_, ok := imageTypes[strings.ToLower(path.Ext(clean))]
	return ok
}

// validIcon accepts a lucide icon name ("palette"), an emoji ("emoji:🎨") or
// an image file in the bundle ("icon.png").
func validIcon(icon string) bool {
	switch {
	case icon == "":
		return true
	case strings.HasPrefix(icon, "emoji:"):
		rest := strings.TrimPrefix(icon, "emoji:")
		return rest != "" && len(rest) <= 32 && !strings.ContainsAny(rest, " \t\n/\\:")
	case strings.Contains(icon, "."):
		return IsImagePath(icon)
	default:
		return len(icon) <= 64 && lucideNameRe.MatchString(icon)
	}
}

// IconIsFile reports whether a manifest icon names a bundle image.
func IconIsFile(icon string) bool {
	return icon != "" && !strings.HasPrefix(icon, "emoji:") && strings.Contains(icon, ".")
}

func normalizeCategories(in []string) ([]string, error) {
	if len(in) == 0 {
		return nil, nil
	}
	if len(in) > maxCategories {
		return nil, fmt.Errorf("a plugin can have at most %d categories", maxCategories)
	}
	out := make([]string, 0, len(in))
	seen := map[string]bool{}
	for _, raw := range in {
		c := strings.ToLower(strings.TrimSpace(raw))
		if !categorySet[c] {
			return nil, fmt.Errorf("unknown category %q (use one of %s)", raw, strings.Join(Categories, ", "))
		}
		if seen[c] {
			return nil, fmt.Errorf("duplicate category %q", c)
		}
		seen[c] = true
		out = append(out, c)
	}
	return out, nil
}

func normalizeKeywords(in []string) ([]string, error) {
	if len(in) == 0 {
		return nil, nil
	}
	out := make([]string, 0, len(in))
	seen := map[string]bool{}
	for _, raw := range in {
		k := strings.ToLower(strings.Join(strings.Fields(raw), " "))
		if k == "" {
			continue
		}
		if len([]rune(k)) > maxKeywordLen {
			return nil, fmt.Errorf("keyword %q is longer than %d characters", raw, maxKeywordLen)
		}
		if seen[k] {
			continue
		}
		seen[k] = true
		out = append(out, k)
	}
	if len(out) > maxKeywords {
		return nil, fmt.Errorf("a plugin can have at most %d keywords", maxKeywords)
	}
	if len(out) == 0 {
		return nil, nil
	}
	return out, nil
}

// validateListing checks the store fields: categories, keywords, icon, color,
// banner, screenshots and worksWith.
func validateListing(m *Manifest) error {
	var err error
	if m.Categories, err = normalizeCategories(m.Categories); err != nil {
		return err
	}
	if m.Keywords, err = normalizeKeywords(m.Keywords); err != nil {
		return err
	}
	m.Icon = strings.TrimSpace(m.Icon)
	if !validIcon(m.Icon) {
		return fmt.Errorf(`icon must be a lucide icon name (e.g. "palette"), "emoji:🎨" or an image in the bundle (png, jpg, webp, gif or svg)`)
	}
	m.Color = strings.TrimSpace(m.Color)
	if m.Color != "" {
		if !colorRe.MatchString(m.Color) {
			return fmt.Errorf(`color must be a hex colour such as "#7c5cff"`)
		}
		m.Color = strings.ToLower(m.Color)
	}
	m.Banner = strings.TrimSpace(m.Banner)
	if m.Banner != "" && !IsImagePath(m.Banner) {
		return fmt.Errorf("banner must be an image in the bundle (png, jpg, webp, gif or svg)")
	}
	if len(m.Screenshots) > maxScreenshots {
		return fmt.Errorf("a plugin can show at most %d screenshots", maxScreenshots)
	}
	shots := map[string]bool{}
	for i, s := range m.Screenshots {
		s = strings.TrimSpace(s)
		if !IsImagePath(s) {
			return fmt.Errorf("screenshot %q must be an image in the bundle (png, jpg, webp, gif or svg)", s)
		}
		if shots[s] {
			return fmt.Errorf("duplicate screenshot %q", s)
		}
		shots[s] = true
		m.Screenshots[i] = s
	}
	if len(m.Screenshots) == 0 {
		m.Screenshots = nil
	}
	if len(m.WorksWith) > maxWorksWith {
		return fmt.Errorf("worksWith can list at most %d plugins", maxWorksWith)
	}
	friends := map[string]bool{}
	for i, id := range m.WorksWith {
		id = strings.TrimSpace(id)
		if !idRe.MatchString(id) || id == m.ID {
			return fmt.Errorf("worksWith entry %q must be another plugin's id", id)
		}
		if friends[id] {
			return fmt.Errorf("duplicate worksWith entry %q", id)
		}
		friends[id] = true
		m.WorksWith[i] = id
	}
	if len(m.WorksWith) == 0 {
		m.WorksWith = nil
	}
	return nil
}

// cleanRegistryListing keeps a registry entry's store fields only when they
// are valid: one bad field must not hide the plugin from the store.
func cleanRegistryListing(e *RegistryEntry) {
	if cats, err := normalizeCategories(e.Categories); err == nil {
		e.Categories = cats
	} else {
		var kept []string
		seen := map[string]bool{}
		for _, raw := range e.Categories {
			c := strings.ToLower(strings.TrimSpace(raw))
			if categorySet[c] && !seen[c] && len(kept) < maxCategories {
				seen[c] = true
				kept = append(kept, c)
			}
		}
		e.Categories = kept
	}
	if kw, err := normalizeKeywords(e.Keywords); err == nil {
		e.Keywords = kw
	} else {
		e.Keywords = nil
	}
	e.Icon = strings.TrimSpace(e.Icon)
	if !validIcon(e.Icon) {
		e.Icon = ""
	}
	e.Color = strings.TrimSpace(e.Color)
	if !colorRe.MatchString(e.Color) {
		e.Color = ""
	} else {
		e.Color = strings.ToLower(e.Color)
	}
}

// imageDataURL checks that data really is the image its name says and returns
// it as a data: URL the store can show without loading anything remote.
func imageDataURL(name string, data []byte) (string, error) {
	mime, ok := imageTypes[strings.ToLower(path.Ext(name))]
	if !ok {
		return "", fmt.Errorf("%s is not a png, jpg, webp, gif or svg image", name)
	}
	if len(data) == 0 || len(data) > maxImageBytes {
		return "", fmt.Errorf("%s must be between 1 byte and %d MB", name, maxImageBytes>>20)
	}
	if mime == "image/svg+xml" {
		head := bytes.ToLower(data[:min(len(data), 1024)])
		if !bytes.Contains(head, []byte("<svg")) && !bytes.HasPrefix(bytes.TrimSpace(head), []byte("<?xml")) {
			return "", fmt.Errorf("%s is not an SVG image", name)
		}
	} else {
		sniffed := http.DetectContentType(data)
		if sniffed != mime && !(mime == "image/webp" && sniffed == "image/webp") {
			return "", fmt.Errorf("%s is not a %s image", name, strings.TrimPrefix(mime, "image/"))
		}
	}
	return "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(data), nil
}

// Image returns an image from an installed plugin's bundle as a data: URL.
func (m *Manager) Image(id, rel string) (string, error) {
	rel = strings.TrimSpace(rel)
	if !IsImagePath(rel) {
		return "", fmt.Errorf("invalid image path")
	}
	base, err := m.installedBase(id)
	if err != nil {
		return "", err
	}
	file := filepath.Join(base, filepath.FromSlash(rel))
	info, err := os.Lstat(file)
	if err != nil || !info.Mode().IsRegular() {
		return "", fmt.Errorf("%s is not in the plugin bundle", rel)
	}
	if info.Size() > maxImageBytes {
		return "", fmt.Errorf("%s is larger than %d MB", rel, maxImageBytes>>20)
	}
	data, err := os.ReadFile(file)
	if err != nil {
		return "", err
	}
	return imageDataURL(rel, data)
}

type cachedImage struct {
	url string
	err string
	at  time.Time
}

var communityImages = struct {
	sync.Mutex
	entries map[string]cachedImage
}{entries: map[string]cachedImage{}}

const (
	imageCacheEntries = 120
	imageCacheOK      = 6 * time.Hour
	imageCacheFailed  = 10 * time.Minute
)

// fetchRepoImage downloads an image a release plugin names in its manifest
// or registry entry. A top-level name is read from the latest release's
// assets first, then from the repository's default branch.
func (m *Manager) fetchRepoImage(ctx context.Context, repo, rel string) ([]byte, error) {
	if !repoRe.MatchString(repo) || !IsImagePath(rel) {
		return nil, fmt.Errorf("invalid image")
	}
	if !strings.Contains(rel, "/") {
		data, status, err := m.get(ctx, m.releaseAssetURL(repo, rel), maxImageBytes, "application/octet-stream")
		if err == nil {
			return data, nil
		}
		if status != http.StatusNotFound {
			return nil, err
		}
	}
	data, _, err := m.get(ctx, fmt.Sprintf("%s/%s/raw/HEAD/%s", strings.TrimRight(m.githubBase, "/"), repo, rel), maxImageBytes, "")
	return data, err
}

// CommunityImage returns an image of a community plugin that may not be
// installed (icon, banner, screenshot) as a data: URL. Results are cached in
// memory so scrolling the store does not refetch.
func (m *Manager) CommunityImage(repo, rel string) (string, error) {
	repo, rel = strings.TrimSpace(repo), strings.TrimSpace(rel)
	if !repoRe.MatchString(repo) || !IsImagePath(rel) {
		return "", fmt.Errorf("invalid image")
	}
	key := strings.ToLower(repo) + "|" + rel
	communityImages.Lock()
	if hit, ok := communityImages.entries[key]; ok {
		fresh := time.Since(hit.at) < imageCacheOK
		if hit.err != "" {
			fresh = time.Since(hit.at) < imageCacheFailed
		}
		if fresh {
			communityImages.Unlock()
			if hit.err != "" {
				return "", fmt.Errorf("%s", hit.err)
			}
			return hit.url, nil
		}
	}
	communityImages.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	data, err := m.fetchRepoImage(ctx, repo, rel)
	url := ""
	if err == nil {
		url, err = imageDataURL(rel, data)
	}
	entry := cachedImage{url: url, at: time.Now()}
	if err != nil {
		entry.err = err.Error()
	}
	communityImages.Lock()
	if len(communityImages.entries) >= imageCacheEntries {
		oldestKey, oldest := "", time.Now()
		for k, v := range communityImages.entries {
			if v.at.Before(oldest) {
				oldestKey, oldest = k, v.at
			}
		}
		delete(communityImages.entries, oldestKey)
	}
	communityImages.entries[key] = entry
	communityImages.Unlock()
	return url, err
}

// listingImages are the bundle images a manifest names.
func listingImages(man Manifest) []string {
	var out []string
	if IconIsFile(man.Icon) {
		out = append(out, man.Icon)
	}
	if man.Banner != "" {
		out = append(out, man.Banner)
	}
	out = append(out, man.Screenshots...)
	return out
}

// releaseImages fetches the icon, banner and screenshots of a release so an
// installed community plugin shows them offline. Missing images are skipped.
func (m *Manager) releaseImages(ctx context.Context, repo string, man Manifest) map[string][]byte {
	out := map[string][]byte{}
	total := 0
	for _, rel := range listingImages(man) {
		if _, ok := out[rel]; ok {
			continue
		}
		data, err := m.fetchRepoImage(ctx, repo, rel)
		if err != nil || total+len(data) > maxReleaseImages {
			continue
		}
		if _, err := imageDataURL(rel, data); err != nil {
			continue
		}
		total += len(data)
		out[rel] = data
	}
	return out
}

// Details are the store fields of a plugin made in Noteral. Nil leaves a
// field unchanged.
type Details struct {
	Name       *string   `json:"name,omitempty"`
	Categories *[]string `json:"categories,omitempty"`
	Keywords   *[]string `json:"keywords,omitempty"`
	Icon       *string   `json:"icon,omitempty"`
	Color      *string   `json:"color,omitempty"`
	// IconData is a base64 image the user uploaded; it is saved as icon.<IconType>.
	IconData string `json:"iconData,omitempty"`
	// IconType is the uploaded image's type: png, jpg, webp, gif or svg.
	IconType string `json:"iconType,omitempty"`
}

// editable reports whether the user owns the plugin's listing: plugins made by
// the assistant or installed from a file. Registry and catalog plugins keep
// the author's, since their next update would bring it back anyway.
func (m *Manager) editable(id string) (map[string]pluginState, error) {
	states, err := m.states()
	if err != nil {
		return nil, err
	}
	if st, ok := states[id]; ok && st.source != "assistant" && !strings.HasPrefix(st.source, "local") {
		return nil, fmt.Errorf("plugin %s was installed from %s, so its name and icon come from its author", id, st.source)
	}
	return states, nil
}

// UpdateDetails changes the name, categories, keywords, icon or colour of a
// plugin made in Noteral without reinstalling it.
func (m *Manager) UpdateDetails(id string, d Details) (Info, error) {
	base, err := m.installedBase(id)
	if err != nil {
		return Info{}, err
	}
	states, err := m.editable(id)
	if err != nil {
		return Info{}, err
	}
	file := filepath.Join(base, LegacyManifestFile)
	data, err := os.ReadFile(file)
	if err != nil {
		return Info{}, err
	}
	man, err := parseManifest(data)
	if err != nil {
		return Info{}, err
	}
	prevIcon := man.Icon
	if d.Name != nil {
		man.Name = *d.Name
	}
	if d.Categories != nil {
		man.Categories = append([]string(nil), (*d.Categories)...)
	}
	if d.Keywords != nil {
		man.Keywords = append([]string(nil), (*d.Keywords)...)
	}
	if d.Icon != nil {
		man.Icon = strings.TrimSpace(*d.Icon)
		if IconIsFile(man.Icon) {
			if info, err := os.Stat(filepath.Join(base, filepath.FromSlash(man.Icon))); err != nil || !info.Mode().IsRegular() {
				return Info{}, fmt.Errorf("%s is not in the plugin bundle", man.Icon)
			}
		}
	}
	if d.Color != nil {
		man.Color = *d.Color
	}
	var upload []byte
	uploadName := ""
	if d.IconData != "" {
		ext := strings.ToLower(strings.TrimPrefix(strings.TrimSpace(d.IconType), "."))
		if ext == "jpeg" {
			ext = "jpg"
		}
		uploadName = "icon." + ext
		if _, ok := imageTypes["."+ext]; !ok {
			return Info{}, fmt.Errorf("the icon must be a png, jpg, webp, gif or svg image")
		}
		upload, err = base64.StdEncoding.DecodeString(d.IconData)
		if err != nil {
			return Info{}, fmt.Errorf("the icon image is not valid base64")
		}
		if len(upload) > maxIconUpload {
			return Info{}, fmt.Errorf("the icon image is larger than %d MB", maxIconUpload>>20)
		}
		if _, err := imageDataURL(uploadName, upload); err != nil {
			return Info{}, err
		}
		man.Icon = uploadName
	}
	if man, err = validateManifest(man); err != nil {
		return Info{}, err
	}
	if upload != nil {
		if err := writeAtomic(filepath.Join(base, uploadName), upload); err != nil {
			return Info{}, err
		}
	}
	// Drop the previous icon.<ext> file once nothing in the manifest uses it.
	if prevIcon != man.Icon && strings.HasPrefix(prevIcon, "icon.") && !strings.Contains(prevIcon, "/") {
		used := false
		for _, rel := range listingImages(man) {
			used = used || rel == prevIcon
		}
		if !used {
			_ = os.Remove(filepath.Join(base, prevIcon))
		}
	}
	normalized, err := json.MarshalIndent(man, "", "  ")
	if err != nil {
		return Info{}, err
	}
	if err := writeAtomic(file, normalized); err != nil {
		return Info{}, err
	}
	return m.readInstalled(id, states)
}

func writeAtomic(file string, data []byte) error {
	tmp := file + ".tmp"
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return err
	}
	if err := os.Rename(tmp, file); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return nil
}
