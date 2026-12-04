// Package gstcodecs fills gaps in Linux media playback.
//
// On Linux the desktop app renders with WebKitGTK, which plays media through
// the system's GStreamer. Two pieces are often missing there:
//
//   - "opusparse" (gstreamer1.0-plugins-bad): Media Source playback of Opus
//     audio, the audio YouTube streams, needs it. Without it YouTube's player
//     stays black.
//   - "alsasink" (gstreamer1.0-alsa): on systems with no PulseAudio or
//     PipeWire server, it is the only way audio reaches the sound card.
//     Without it videos play silently.
//
// The app carries both plugins (built for GStreamer 1.20, so any newer 1.x
// loads them) and, before the web view starts, adds the ones the system lacks
// to GST_PLUGIN_PATH.
//
// The plugins need only libraries every WebKitGTK install already has
// (GStreamer core/base, GLib, libopus, libasound). If one is missing GStreamer
// skips that plugin, and playback is no worse than without it.
package gstcodecs

import (
	"crypto/sha256"
	"encoding/hex"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
)

// DisableEnv turns the bundled plugins off when set to any value.
const DisableEnv = "NOTERAL_NO_BUNDLED_GSTREAMER"

// systemDirs are where distributions put GStreamer 1.0 plugins.
var systemDirs = []string{
	"/usr/lib/x86_64-linux-gnu/gstreamer-1.0",
	"/usr/lib/aarch64-linux-gnu/gstreamer-1.0",
	"/usr/lib64/gstreamer-1.0",
	"/usr/lib/gstreamer-1.0",
	"/usr/local/lib/gstreamer-1.0",
	"/usr/local/lib64/gstreamer-1.0",
	"/app/lib/gstreamer-1.0",
}

// Setup makes the bundled plugins the system lacks visible to GStreamer. It
// returns the directory it added to GST_PLUGIN_PATH, or "" when it changed
// nothing. Call it before the web view starts; WebKit's processes inherit the
// environment.
func Setup() (string, error) {
	if os.Getenv(DisableEnv) != "" {
		return "", nil
	}
	files, err := bundledPlugins()
	if err != nil {
		return "", err
	}
	missing := map[string][]byte{}
	for name, data := range files {
		if !hasSystemPlugin(os.Getenv, name) {
			missing[name] = data
		}
	}
	if len(missing) == 0 {
		return "", nil
	}
	base, err := os.UserCacheDir()
	if err != nil || base == "" {
		base = os.TempDir()
	}
	dir, err := install(filepath.Join(base, "noteral", "gstreamer-1.0"), missing)
	if err != nil {
		return "", err
	}
	return dir, os.Setenv("GST_PLUGIN_PATH", prependPath(dir, os.Getenv("GST_PLUGIN_PATH")))
}

// bundledPlugins returns this build's plugins by file name.
func bundledPlugins() (map[string][]byte, error) {
	files := map[string][]byte{}
	if bundledDir == "" {
		return files, nil
	}
	entries, err := fs.ReadDir(bundled, bundledDir)
	if err != nil {
		return nil, err
	}
	for _, entry := range entries {
		data, err := fs.ReadFile(bundled, path.Join(bundledDir, entry.Name()))
		if err != nil {
			return nil, err
		}
		files[entry.Name()] = data
	}
	return files, nil
}

// hasSystemPlugin reports whether GStreamer can already find plugin file name.
func hasSystemPlugin(getenv func(string) string, name string) bool {
	dirs := append([]string{}, systemDirs...)
	for _, key := range []string{"GST_PLUGIN_PATH_1_0", "GST_PLUGIN_PATH", "GST_PLUGIN_SYSTEM_PATH_1_0", "GST_PLUGIN_SYSTEM_PATH"} {
		dirs = append(dirs, filepath.SplitList(getenv(key))...)
	}
	for _, dir := range dirs {
		if dir == "" {
			continue
		}
		if _, err := os.Stat(filepath.Join(dir, name)); err == nil {
			return true
		}
	}
	return false
}

// install writes files into root/<hash>/ (once) and returns that dir. The hash
// covers names and contents, so a different set never shares a directory and
// a newer build never loads a stale copy.
func install(root string, files map[string][]byte) (string, error) {
	names := make([]string, 0, len(files))
	for name := range files {
		names = append(names, name)
	}
	sort.Strings(names)
	h := sha256.New()
	for _, name := range names {
		sum := sha256.Sum256(files[name])
		h.Write([]byte(name))
		h.Write(sum[:])
	}
	dir := filepath.Join(root, hex.EncodeToString(h.Sum(nil)[:6]))
	for _, name := range names {
		if err := writeFile(dir, name, files[name]); err != nil {
			return "", err
		}
	}
	return dir, nil
}

// writeFile puts data at dir/name atomically unless an identical copy is there.
func writeFile(dir, name string, data []byte) error {
	target := filepath.Join(dir, name)
	if existing, err := os.ReadFile(target); err == nil && sha256.Sum256(existing) == sha256.Sum256(data) {
		return nil
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".plugin-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Chmod(0o644); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), target)
}

// prependPath puts dir first in a colon-separated path list, once.
func prependPath(dir, list string) string {
	parts := []string{dir}
	for _, p := range filepath.SplitList(list) {
		if p != "" && p != dir {
			parts = append(parts, p)
		}
	}
	return strings.Join(parts, string(os.PathListSeparator))
}
