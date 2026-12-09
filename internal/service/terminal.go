package service

import (
	"encoding/json"
	"errors"
	"net/netip"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"

	"github.com/wailsapp/wails/v3/pkg/application"

	"noteral/internal/terminal"
)

// TerminalStreamName is the Wails stream terminal views connect to.
const TerminalStreamName = "noteral.terminal"

// terminalOptIn lets a server build offer the terminal. Even then it is only
// offered on a loopback-bound server: the server has no login, so a terminal
// on a reachable address would hand a shell to anyone who can load the page.
const terminalOptIn = "NOTERAL_SERVER_TERMINAL"

var (
	terminals      = terminal.NewManager()
	terminalsReady sync.Once
)

// TerminalStatus says whether this build offers the terminal and what a new
// session starts with.
type TerminalStatus struct {
	Enabled bool   `json:"enabled"`
	Reason  string `json:"reason,omitempty"`
	Shell   string `json:"shell"`
	Path    string `json:"path"`
	Home    string `json:"home"`
	OS      string `json:"os"`
	Stream  string `json:"stream"`
	// Settings is the frontend-owned terminal preferences object.
	Settings json.RawMessage `json:"settings,omitempty"`
}

// terminalAvailability is (true, "") on the desktop. A server build needs the
// opt-in and a loopback bind address.
func terminalAvailability() (bool, string) {
	if !serverBuild {
		return true, ""
	}
	if os.Getenv(terminalOptIn) != "1" {
		return false, "The terminal is off when Noteral runs as a web server. Start the server with " + terminalOptIn + "=1 on a localhost address to turn it on."
	}
	if !loopbackHost(serverBindHost()) {
		return false, "The terminal is off because this server listens on " + serverBindHost() + ", which other machines can reach. It only runs on a localhost address."
	}
	return true, ""
}

// serverBindHost mirrors how the Wails server picks its address.
func serverBindHost() string {
	if h := os.Getenv("WAILS_SERVER_HOST"); h != "" {
		return h
	}
	return "localhost"
}

func loopbackHost(host string) bool {
	host = strings.Trim(host, "[]")
	if strings.EqualFold(host, "localhost") {
		return true
	}
	addr, err := netip.ParseAddr(host)
	return err == nil && addr.IsLoopback()
}

// StartTerminals connects the terminal stream and ends every shell on quit.
// It is not a bound method.
func StartTerminals(app *application.App) {
	terminalsReady.Do(func() {
		app.OnShutdown(terminals.CloseAll)
		if ok, _ := terminalAvailability(); !ok {
			terminals.CloseAll() // refuses every session
			return
		}
		app.HandleStream(TerminalStreamName, func(c *application.StreamConn) {
			terminals.Serve(c)
		})
	})
}

// TerminalStatus reports whether the terminal is available, the shell new
// sessions use and the saved terminal preferences.
func (s *AppService) TerminalStatus() TerminalStatus {
	ok, reason := terminalAvailability()
	sh := terminal.ResolveShell("")
	st := TerminalStatus{
		Enabled: ok, Reason: reason, Shell: sh.Name, Path: sh.Path,
		Home: terminal.HomeDir(), OS: runtime.GOOS, Stream: TerminalStreamName,
	}
	if raw, err := os.ReadFile(s.terminalSettingsPath()); err == nil && json.Valid(raw) {
		st.Settings = raw
	}
	return st
}

// TerminalList describes the running terminal sessions.
func (s *AppService) TerminalList() []terminal.Info {
	return terminals.List()
}

// TerminalClose ends a terminal session and everything started in it.
func (s *AppService) TerminalClose(id string) error {
	if err := terminals.Close(id); err != nil && !errors.Is(err, terminal.ErrNotFound) {
		return err
	}
	return nil
}

// SaveTerminalSettings stores the frontend-owned terminal preferences.
func (s *AppService) SaveTerminalSettings(settings json.RawMessage) error {
	if !json.Valid(settings) || len(settings) > 64<<10 {
		return errors.New("terminal settings are not valid JSON")
	}
	path := s.terminalSettingsPath()
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, settings, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func (s *AppService) terminalSettingsPath() string {
	return filepath.Join(s.info.Root, "terminal.json")
}
