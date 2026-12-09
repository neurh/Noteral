package sandbox

import (
	"os"
	"path/filepath"
	"testing"
)

func TestDownloadsDir(t *testing.T) {
	home := t.TempDir()
	cfg := filepath.Join(home, ".config")
	os.MkdirAll(cfg, 0o700)
	if got := downloadsDirFor("linux", home, "", ""); got != home {
		t.Errorf("no Downloads: got %q, want home", got)
	}
	os.Mkdir(filepath.Join(home, "Downloads"), 0o700)
	if got := downloadsDirFor("linux", home, "", ""); got != filepath.Join(home, "Downloads") {
		t.Errorf("~/Downloads: got %q", got)
	}
	os.Mkdir(filepath.Join(home, "Téléchargements"), 0o700)
	os.WriteFile(filepath.Join(cfg, "user-dirs.dirs"), []byte("# comment\nXDG_DESKTOP_DIR=\"$HOME/Desktop\"\nXDG_DOWNLOAD_DIR=\"$HOME/Téléchargements\"\n"), 0o600)
	if got := downloadsDirFor("linux", home, "", ""); got != filepath.Join(home, "Téléchargements") {
		t.Errorf("user-dirs: got %q", got)
	}
	if got := downloadsDirFor("darwin", home, "", ""); got != filepath.Join(home, "Downloads") {
		t.Errorf("darwin: got %q", got)
	}
	os.WriteFile(filepath.Join(cfg, "user-dirs.dirs"), []byte("XDG_DOWNLOAD_DIR=\"$HOME/\"\n"), 0o600)
	if got := downloadsDirFor("linux", home, "", ""); got != filepath.Join(home, "Downloads") {
		t.Errorf("disabled entry: got %q", got)
	}
	if got := downloadsDirFor("linux", "", "", ""); got != "" {
		t.Errorf("no home: got %q", got)
	}
}
