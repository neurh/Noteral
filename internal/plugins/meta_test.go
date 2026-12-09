package plugins

import (
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// A 1×1 transparent PNG.
var tinyPNG, _ = base64.StdEncoding.DecodeString("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=")

func listingManifest() Manifest {
	return Manifest{ID: "com.example.listing", Name: "Listing", Version: "1.0.0", SDKVersion: SDKVersion, Entry: "main.js"}
}

func TestValidateListingFields(t *testing.T) {
	m := listingManifest()
	m.Categories = []string{" Appearance ", "editor"}
	m.Keywords = []string{"  Dark   Mode ", "dark mode", "Focus"}
	m.Icon = " palette "
	m.Color = "#7C5CFF"
	m.Banner = "media/banner.png"
	m.Screenshots = []string{"shot-1.webp", "media/shot-2.jpg"}
	m.WorksWith = []string{"com.example.other"}
	got, err := validateManifest(m)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Join(got.Categories, ",") != "appearance,editor" {
		t.Fatalf("categories = %v", got.Categories)
	}
	if strings.Join(got.Keywords, ",") != "dark mode,focus" {
		t.Fatalf("keywords = %v", got.Keywords)
	}
	if got.Icon != "palette" || got.Color != "#7c5cff" {
		t.Fatalf("icon/color = %q %q", got.Icon, got.Color)
	}

	for _, icon := range []string{"emoji:🎨", "icon.svg", "assets/icon.png", "book-open"} {
		m := listingManifest()
		m.Icon = icon
		if _, err := validateManifest(m); err != nil {
			t.Errorf("icon %q rejected: %v", icon, err)
		}
	}

	bad := map[string]func(*Manifest){
		"unknown category":   func(m *Manifest) { m.Categories = []string{"games"} },
		"too many":           func(m *Manifest) { m.Categories = []string{"ai", "editor", "views", "home"} },
		"duplicate category": func(m *Manifest) { m.Categories = []string{"ai", "AI"} },
		"long keyword":       func(m *Manifest) { m.Keywords = []string{strings.Repeat("k", 33)} },
		"many keywords": func(m *Manifest) {
			for i := 0; i < 13; i++ {
				m.Keywords = append(m.Keywords, string(rune('a'+i)))
			}
		},
		"icon with spaces":  func(m *Manifest) { m.Icon = "two words" },
		"icon traversal":    func(m *Manifest) { m.Icon = "../icon.png" },
		"icon remote":       func(m *Manifest) { m.Icon = "https://x.y/icon.png" },
		"icon not an image": func(m *Manifest) { m.Icon = "main.js" },
		"bad color":         func(m *Manifest) { m.Color = "red" },
		"banner not image":  func(m *Manifest) { m.Banner = "banner.txt" },
		"hidden screenshot": func(m *Manifest) { m.Screenshots = []string{".hidden/shot.png"} },
		"duplicate shot":    func(m *Manifest) { m.Screenshots = []string{"a.png", "a.png"} },
		"too many shots": func(m *Manifest) {
			m.Screenshots = []string{"1.png", "2.png", "3.png", "4.png", "5.png", "6.png", "7.png", "8.png", "9.png"}
		},
		"worksWith itself":    func(m *Manifest) { m.WorksWith = []string{m.ID} },
		"worksWith not an id": func(m *Manifest) { m.WorksWith = []string{"Other Plugin"} },
	}
	for name, change := range bad {
		m := listingManifest()
		change(&m)
		if _, err := validateManifest(m); err == nil {
			t.Errorf("%s: expected an error", name)
		}
	}
}

func TestValidateNewSettingTypes(t *testing.T) {
	ok := []SettingContribution{
		{Key: "token", Type: "secret"},
		{Key: "langs", Type: "multiselect", Options: []SettingOption{{Value: "en"}, {Value: "de"}}, Default: json.RawMessage(`["en"]`)},
		{Key: "folders", Type: "list", Default: json.RawMessage(`["Inbox","Archive"]`), MaxItems: 20},
		{Key: "shortcut", Type: "keybinding", Default: json.RawMessage(`"Mod+Shift+K"`)},
		{Key: "since", Type: "date", Default: json.RawMessage(`"2026-01-31"`)},
	}
	m := listingManifest()
	m.Contributes.Settings = ok
	if _, err := validateManifest(m); err != nil {
		t.Fatal(err)
	}
	bad := []SettingContribution{
		{Key: "token", Type: "secret", Default: json.RawMessage(`"hunter2"`)},
		{Key: "langs", Type: "multiselect"},
		{Key: "langs", Type: "multiselect", Options: []SettingOption{{Value: "en"}}, Default: json.RawMessage(`["fr"]`)},
		{Key: "folders", Type: "list", Default: json.RawMessage(`"Inbox"`)},
		{Key: "folders", Type: "list", MaxItems: 501},
		{Key: "since", Type: "date", Default: json.RawMessage(`"31/01/2026"`)},
		{Key: "shortcut", Type: "keybinding", Default: json.RawMessage(`42`)},
		{Key: "what", Type: "file"},
	}
	for _, field := range bad {
		m := listingManifest()
		m.Contributes.Settings = []SettingContribution{field}
		if _, err := validateManifest(m); err == nil {
			t.Errorf("setting %+v: expected an error", field)
		}
	}
}

func TestParseRegistryKeepsValidListingFields(t *testing.T) {
	entries, skipped, err := ParseRegistry([]byte(`[
		{"id":"com.a.one","name":"One","repo":"a/one","categories":["appearance","games","Appearance","ai"],"keywords":["Dark"],"icon":"palette","color":"#ABCDEF","featured":true},
		{"id":"com.a.two","name":"Two","repo":"a/two","icon":"../../etc/passwd","color":"blue"}
	]`))
	if err != nil || skipped != 0 || len(entries) != 2 {
		t.Fatalf("entries=%v skipped=%d err=%v", entries, skipped, err)
	}
	one := entries[0]
	if strings.Join(one.Categories, ",") != "appearance,ai" || one.Icon != "palette" || one.Color != "#abcdef" || !one.Featured || one.Keywords[0] != "dark" {
		t.Fatalf("one = %+v", one)
	}
	if entries[1].Icon != "" || entries[1].Color != "" {
		t.Fatalf("two kept invalid fields: %+v", entries[1])
	}
}

func TestImageDataURLChecksContent(t *testing.T) {
	if url, err := imageDataURL("icon.png", tinyPNG); err != nil || !strings.HasPrefix(url, "data:image/png;base64,") {
		t.Fatalf("png = %q %v", url, err)
	}
	if _, err := imageDataURL("icon.png", []byte("<script>alert(1)</script>")); err == nil {
		t.Fatal("expected a fake png to be rejected")
	}
	if _, err := imageDataURL("icon.svg", []byte(`<svg xmlns="http://www.w3.org/2000/svg"/>`)); err != nil {
		t.Fatal(err)
	}
	if _, err := imageDataURL("icon.svg", []byte("hello")); err == nil {
		t.Fatal("expected a non-svg to be rejected")
	}
}

func TestUpdateDetailsAndImages(t *testing.T) {
	manager, _ := testManager(t)
	man := listingManifest()
	if _, err := manager.InstallGenerated(man, "Noteral.register(class extends Noteral.Plugin {})", "", []string{}, "assistant"); err != nil {
		t.Fatal(err)
	}
	cats := []string{"productivity"}
	icon := "timer"
	color := "#FF8800"
	info, err := manager.UpdateDetails(man.ID, Details{Categories: &cats, Icon: &icon, Color: &color})
	if err != nil {
		t.Fatal(err)
	}
	if info.Manifest.Icon != "timer" || info.Manifest.Color != "#ff8800" || info.Manifest.Categories[0] != "productivity" || info.Manifest.Version != "1.0.0" {
		t.Fatalf("details = %+v", info.Manifest)
	}
	if info.UpdatedAt == "" {
		t.Fatal("expected updatedAt")
	}
	bogus := []string{"games"}
	if _, err := manager.UpdateDetails(man.ID, Details{Categories: &bogus}); err == nil {
		t.Fatal("expected an unknown category to be rejected")
	}

	// Upload an image icon; it becomes icon.png in the bundle.
	info, err = manager.UpdateDetails(man.ID, Details{IconData: base64.StdEncoding.EncodeToString(tinyPNG), IconType: "png"})
	if err != nil {
		t.Fatal(err)
	}
	if info.Manifest.Icon != "icon.png" {
		t.Fatalf("icon = %q", info.Manifest.Icon)
	}
	url, err := manager.Image(man.ID, "icon.png")
	if err != nil || !strings.HasPrefix(url, "data:image/png;base64,") {
		t.Fatalf("image = %q %v", url, err)
	}
	if _, err := manager.Image(man.ID, "../plugin.json"); err == nil {
		t.Fatal("expected traversal to be rejected")
	}
	if _, err := manager.UpdateDetails(man.ID, Details{IconData: base64.StdEncoding.EncodeToString([]byte("not an image")), IconType: "png"}); err == nil {
		t.Fatal("expected a fake image to be rejected")
	}

	// A code edit (reinstall) keeps the uploaded icon.
	man.Version = "1.0.1"
	man.Icon = "icon.png"
	if _, err := manager.InstallGenerated(man, "Noteral.register(class extends Noteral.Plugin { async onload() {} })", "", []string{}, "assistant"); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.Image(man.ID, "icon.png"); err != nil {
		t.Fatalf("icon lost on reinstall: %v", err)
	}

	// Switching back to a lucide icon removes the uploaded file.
	if _, err := manager.UpdateDetails(man.ID, Details{Icon: &icon}); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(manager.info.PluginsDir, man.ID, "icon.png")); !os.IsNotExist(err) {
		t.Fatalf("icon.png left behind: %v", err)
	}
}

func TestUpdateDetailsRefusesRegistryPlugins(t *testing.T) {
	manager, _ := testManager(t)
	man := listingManifest()
	if _, err := manager.InstallGenerated(man, "Noteral.register(class extends Noteral.Plugin {})", "", []string{}, "assistant"); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.store.AppDB().Exec(`UPDATE plugin_state SET source=? WHERE id=?`, GitHubSource("someone/listing"), man.ID); err != nil {
		t.Fatal(err)
	}
	name := "Mine now"
	if _, err := manager.UpdateDetails(man.ID, Details{Name: &name}); err == nil {
		t.Fatal("expected a registry plugin's details to stay the author's")
	}
}

func TestCommunityImageFetchesReleaseAssetThenRepo(t *testing.T) {
	hits := map[string]int{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits[r.URL.Path]++
		switch r.URL.Path {
		case "/owner/repo/releases/latest/download/icon.png":
			_, _ = w.Write(tinyPNG)
		case "/owner/repo/raw/HEAD/media/shot.png":
			_, _ = w.Write(tinyPNG)
		case "/owner/repo/releases/latest/download/evil.png":
			_, _ = w.Write([]byte("<html>nope</html>"))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()
	manager, _ := testManager(t)
	manager.githubBase = srv.URL
	communityImages.Lock()
	communityImages.entries = map[string]cachedImage{}
	communityImages.Unlock()

	for _, rel := range []string{"icon.png", "media/shot.png"} {
		url, err := manager.CommunityImage("owner/repo", rel)
		if err != nil || !strings.HasPrefix(url, "data:image/png;base64,") {
			t.Fatalf("%s = %q %v", rel, url, err)
		}
	}
	if _, err := manager.CommunityImage("owner/repo", "icon.png"); err != nil {
		t.Fatal(err)
	}
	if hits["/owner/repo/releases/latest/download/icon.png"] != 1 {
		t.Fatalf("expected the cache to serve the second call, hits = %v", hits)
	}
	if _, err := manager.CommunityImage("owner/repo", "evil.png"); err == nil {
		t.Fatal("expected a non-image to be rejected")
	}
	if _, err := manager.CommunityImage("owner/repo", "../secret.png"); err == nil {
		t.Fatal("expected traversal to be rejected")
	}
}
