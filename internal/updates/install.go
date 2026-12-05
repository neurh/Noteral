package updates

import (
	"os"
	"path/filepath"
	"strings"
	"time"
)

// Install kinds: how this copy of Noteral was installed, which decides
// whether it can replace itself.
const (
	KindSelf     = "self"     // a folder Noteral can write: install script, setup.exe, zip, Homebrew, a copied app
	KindPackage  = "package"  // a system package (.deb, .rpm) or another package manager
	KindNPM      = "npm"      // the npm launcher's cache
	KindReadOnly = "readonly" // a folder this user cannot write
	KindDev      = "dev"      // a development build
)

// InstallInfo describes how this copy can be updated.
type InstallInfo struct {
	Kind string `json:"kind"`
	// Target is the file or app bundle an update replaces.
	Target string `json:"target"`
	// Hint tells the user how to update when the app cannot do it.
	Hint string `json:"hint,omitempty"`
	// Command is a command that updates this copy, when there is one.
	Command string `json:"command,omitempty"`
}

// CanSelfUpdate reports whether the app can download and swap in a release.
func (i InstallInfo) CanSelfUpdate() bool { return i.Kind == KindSelf }

// DetectInstall works out how the executable at exe was installed. release
// is false for development builds.
func DetectInstall(exe, goos string, release bool, getenv func(string) string) InstallInfo {
	if resolved, err := filepath.EvalSymlinks(exe); err == nil {
		exe = resolved
	}
	target := exe
	if goos == "darwin" {
		target = appBundle(exe)
	}
	info := InstallInfo{Target: target}
	slash := filepath.ToSlash(exe)
	lower := strings.ToLower(slash)

	switch {
	case !release:
		info.Kind = KindDev
		info.Hint = "This is a development build, so it does not update itself."
		return info
	case strings.Contains(lower, "/noteral/npm/"):
		info.Kind = KindNPM
		info.Hint = "Noteral was installed with npm. Update it from a terminal."
		info.Command = "npm install -g noteral-app@latest"
		return info
	case goos == "linux" && (getenv("FLATPAK_ID") != "" || getenv("SNAP") != ""):
		info.Kind = KindPackage
		info.Hint = "Noteral was installed as a Flatpak or Snap. Update it from your software center."
		return info
	case goos == "linux" && getenv("APPIMAGE") != "":
		info.Kind = KindPackage
		info.Hint = "You are running an AppImage. Download the new version to replace it."
		return info
	case goos == "linux" && (strings.HasPrefix(slash, "/usr/") || strings.HasPrefix(slash, "/opt/")):
		info.Kind = KindPackage
		info.Hint = "Noteral was installed as a system package (.deb or .rpm). Download the new package, or update with your package manager."
		return info
	case goos == "darwin" && strings.Contains(slash, "/AppTranslocation/"):
		info.Kind = KindReadOnly
		info.Hint = "macOS is running Noteral from a temporary location. Move Noteral.app into Applications, open it again, and it can update itself."
		return info
	case goos == "darwin" && strings.HasPrefix(slash, "/Volumes/"):
		info.Kind = KindReadOnly
		info.Hint = "Noteral is running from a disk image. Copy it into Applications so it can update itself."
		return info
	}
	if !dirWritable(filepath.Dir(target)) {
		info.Kind = KindReadOnly
		info.Hint = "Noteral can't write to " + filepath.Dir(target) + ". Download the new version and install it over this one."
		return info
	}
	info.Kind = KindSelf
	return info
}

// appBundle returns the .app bundle that holds exe, or exe itself.
func appBundle(exe string) string {
	clean := filepath.Clean(exe)
	if i := strings.Index(clean, ".app"+string(os.PathSeparator)); i >= 0 {
		return clean[:i+len(".app")]
	}
	return clean
}

func dirWritable(dir string) bool {
	f, err := os.CreateTemp(dir, ".noteral-write-test-*")
	if err != nil {
		return false
	}
	name := f.Name()
	_ = f.Close()
	_ = os.Remove(name)
	return true
}

// CleanStaging removes update downloads left beside target by an update that
// was downloaded but never installed. Folders younger than a few minutes are
// kept: a helper that just installed an update may still be tidying them.
func CleanStaging(target string, now time.Time) {
	dir := filepath.Dir(target)
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	for _, e := range entries {
		if !e.IsDir() || !strings.HasPrefix(e.Name(), "wails-update-") {
			continue
		}
		fi, err := e.Info()
		if err != nil || now.Sub(fi.ModTime()) < 5*time.Minute {
			continue
		}
		_ = os.RemoveAll(filepath.Join(dir, e.Name()))
	}
}
