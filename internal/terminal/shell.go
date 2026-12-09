package terminal

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
)

// Shell describes how a session's shell is started.
type Shell struct {
	Path  string   `json:"path"`
	Args  []string `json:"args,omitempty"`
	Argv0 string   `json:"-"`
	Name  string   `json:"name"`
}

// ResolveShell picks the shell for a new session. An explicit path wins when
// it exists; otherwise the user's login shell is used.
func ResolveShell(explicit string) Shell {
	if explicit = strings.TrimSpace(explicit); explicit != "" {
		if p, ok := lookShell(explicit); ok {
			return makeShell(p)
		}
	}
	return makeShell(defaultShell())
}

func makeShell(path string) Shell {
	name := strings.TrimSuffix(filepath.Base(path), filepath.Ext(path))
	sh := Shell{Path: path, Name: name}
	if runtime.GOOS == "darwin" {
		// Terminal.app and iTerm start login shells, so ~/.zprofile and
		// path_helper run; match that.
		sh.Argv0 = "-" + filepath.Base(path)
	}
	if runtime.GOOS == "windows" && (strings.EqualFold(name, "pwsh") || strings.EqualFold(name, "powershell")) {
		sh.Args = []string{"-NoLogo"}
	}
	return sh
}

// HomeDir is the folder sessions start in by default.
func HomeDir() string {
	if h, err := os.UserHomeDir(); err == nil && h != "" {
		return h
	}
	if wd, err := os.Getwd(); err == nil {
		return wd
	}
	return string(filepath.Separator)
}

// StartDir returns dir when it is an existing folder (with a leading ~
// expanded), and the home folder otherwise.
func StartDir(dir string) string {
	dir = strings.TrimSpace(dir)
	if dir == "~" || strings.HasPrefix(dir, "~/") || strings.HasPrefix(dir, `~\`) {
		dir = filepath.Join(HomeDir(), dir[1:])
	}
	if dir != "" {
		if st, err := os.Stat(dir); err == nil && st.IsDir() {
			return dir
		}
	}
	return HomeDir()
}

// Environ is the environment a session's shell gets: the app's own, with the
// terminal's identity and a UTF-8 locale when none is set.
func Environ(base []string) []string {
	drop := map[string]bool{"TERM": true, "COLORTERM": true, "TERM_PROGRAM": true, "TERM_PROGRAM_VERSION": true}
	env := make([]string, 0, len(base)+5)
	hasLocale := false
	for _, kv := range base {
		k, _, _ := strings.Cut(kv, "=")
		if drop[k] {
			continue
		}
		if (k == "LANG" || k == "LC_ALL" || k == "LC_CTYPE") && !strings.HasSuffix(kv, "=") {
			hasLocale = true
		}
		env = append(env, kv)
	}
	env = append(env, "TERM=xterm-256color", "COLORTERM=truecolor", "TERM_PROGRAM=Noteral")
	if !hasLocale && runtime.GOOS != "windows" {
		if runtime.GOOS == "darwin" {
			env = append(env, "LANG=en_US.UTF-8")
		} else {
			env = append(env, "LANG=C.UTF-8")
		}
	}
	return env
}
