package sandbox

import (
	"bufio"
	"os"
	"path/filepath"
	"runtime"
	"strings"
)

// DownloadsDir is the user's Downloads folder: XDG_DOWNLOAD_DIR from
// user-dirs.dirs on Linux and the BSDs, else ~/Downloads (also on macOS and
// Windows), else the home folder. It returns "" when none exists.
func DownloadsDir() string {
	home, _ := os.UserHomeDir()
	return downloadsDirFor(runtime.GOOS, home, os.Getenv("XDG_CONFIG_HOME"), os.Getenv("XDG_DOWNLOAD_DIR"))
}

func downloadsDirFor(goos, home, configHome, envDir string) string {
	isDir := func(p string) bool {
		st, err := os.Stat(p)
		return err == nil && st.IsDir()
	}
	if goos != "windows" && goos != "darwin" {
		if envDir != "" && isDir(envDir) {
			return envDir
		}
		if configHome == "" && home != "" {
			configHome = filepath.Join(home, ".config")
		}
		if p := xdgDownload(filepath.Join(configHome, "user-dirs.dirs"), home); p != "" && isDir(p) {
			return p
		}
	}
	if home == "" {
		return ""
	}
	if p := filepath.Join(home, "Downloads"); isDir(p) {
		return p
	}
	if isDir(home) {
		return home
	}
	return ""
}

// xdgDownload reads XDG_DOWNLOAD_DIR="$HOME/…" from a user-dirs.dirs file.
func xdgDownload(file, home string) string {
	f, err := os.Open(file)
	if err != nil {
		return ""
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		value, ok := strings.CutPrefix(line, "XDG_DOWNLOAD_DIR=")
		if !ok {
			continue
		}
		value = strings.Trim(value, `"`)
		if rest, ok := strings.CutPrefix(value, "$HOME"); ok {
			if home == "" {
				return ""
			}
			value = home + rest
		}
		if !filepath.IsAbs(value) {
			return ""
		}
		// "$HOME/" alone means the home folder, which the spec uses to turn the folder off.
		if filepath.Clean(value) == filepath.Clean(home) {
			return ""
		}
		return filepath.Clean(value)
	}
	return ""
}
