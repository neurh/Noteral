package updates

import (
	"context"
	"errors"
	"log"
	"strings"
	"sync"
	"time"

	"github.com/wailsapp/wails/v3/pkg/updater"

	"noteral/internal/store"
)

// States the app shows. They follow the Wails updater's, folded into what a
// person needs to see.
const (
	StateIdle        = "idle"
	StateChecking    = "checking"
	StateUpToDate    = "up-to-date"
	StateAvailable   = "available"
	StateDownloading = "downloading"
	StateVerifying   = "verifying" // checking the file and unpacking it
	StateReady       = "ready"     // downloaded; a restart installs it
	StateRestarting  = "restarting"
	StateError       = "error"
)

// Error stages.
const (
	StageCheck    = "check"
	StageDownload = "download"
	StageRestart  = "restart"
)

const (
	// AutoCheckEvery is how often a running app looks for a new version.
	AutoCheckEvery = 12 * time.Hour
	firstCheckWait = 8 * time.Second
	tickEvery      = time.Hour
)

// Engine is the part of the Wails updater the manager drives.
type Engine interface {
	Check(ctx context.Context) (*updater.Release, error)
	DownloadAndInstall(ctx context.Context) error
	Restart(ctx context.Context) error
}

// PrefStore keeps the update preferences between launches.
type PrefStore interface {
	UpdatePrefs() store.UpdatePrefs
	SetUpdatePrefs(store.UpdatePrefs) error
}

// Release is a newer version the app found.
type Release struct {
	Version     string `json:"version"`
	Name        string `json:"name"`
	Notes       string `json:"notes"`
	PublishedAt string `json:"publishedAt,omitempty"`
	URL         string `json:"url"`
	Size        int64  `json:"size"`
	// Installable is true when the release has an update file and checksum
	// for this platform.
	Installable bool `json:"installable"`
}

// Progress is how much of the update has been downloaded.
type Progress struct {
	Written int64 `json:"written"`
	Total   int64 `json:"total"`
}

// Status is everything the app shows about updates.
type Status struct {
	// Supported is false where updates do not apply at all (the browser
	// build).
	Supported      bool        `json:"supported"`
	State          string      `json:"state"`
	CurrentVersion string      `json:"currentVersion"`
	Latest         *Release    `json:"latest,omitempty"`
	Install        InstallInfo `json:"install"`
	// CanInstall is true when this copy can download and install Latest.
	CanInstall     bool      `json:"canInstall"`
	Progress       *Progress `json:"progress,omitempty"`
	Error          string    `json:"error,omitempty"`
	ErrorStage     string    `json:"errorStage,omitempty"`
	LastChecked    string    `json:"lastChecked,omitempty"`
	AutoCheck      bool      `json:"autoCheck"`
	SkippedVersion string    `json:"skippedVersion,omitempty"`
	// ReleasesURL lists every release, for a manual download.
	ReleasesURL string `json:"releasesUrl"`
}

// Config sets up a Manager.
type Config struct {
	CurrentVersion string
	Engine         Engine
	Install        InstallInfo
	Prefs          PrefStore
	// Emit receives every status change.
	Emit func(Status)
	// BeforeRestart saves open work and readies the app to quit. An error
	// stops the restart.
	BeforeRestart func() error
	// RestartFailed undoes BeforeRestart when the update could not restart.
	RestartFailed func()
	// AutoCheckDefault applies until the user turns automatic checks on or off.
	AutoCheckDefault bool
	Now              func() time.Time
}

// Manager runs update checks, downloads and the restart that installs them.
type Manager struct {
	cfg Config

	mu       sync.Mutex
	status   Status
	cancel   context.CancelFunc
	lastEmit time.Time
	busy     bool // a check is running
}

// NewManager returns a manager in the idle state.
func NewManager(cfg Config) *Manager {
	if cfg.Now == nil {
		cfg.Now = time.Now
	}
	m := &Manager{cfg: cfg}
	prefs := m.prefs()
	m.status = Status{
		Supported:      true,
		State:          StateIdle,
		CurrentVersion: cfg.CurrentVersion,
		Install:        cfg.Install,
		AutoCheck:      autoCheck(prefs, cfg.AutoCheckDefault),
		SkippedVersion: prefs.Skipped,
		ReleasesURL:    "https://github.com/" + Repository + "/releases",
	}
	if !prefs.LastChecked.IsZero() {
		m.status.LastChecked = prefs.LastChecked.UTC().Format(time.RFC3339)
	}
	return m
}

// Unsupported is the status of a build that never updates itself.
func Unsupported(current string) Status {
	return Status{
		Supported:      false,
		State:          StateIdle,
		CurrentVersion: current,
		ReleasesURL:    "https://github.com/" + Repository + "/releases",
	}
}

func autoCheck(p store.UpdatePrefs, def bool) bool {
	if p.AutoCheck != nil {
		return *p.AutoCheck
	}
	return def
}

func (m *Manager) prefs() store.UpdatePrefs {
	if m.cfg.Prefs == nil {
		return store.UpdatePrefs{}
	}
	return m.cfg.Prefs.UpdatePrefs()
}

func (m *Manager) savePrefs(edit func(*store.UpdatePrefs)) {
	if m.cfg.Prefs == nil {
		return
	}
	p := m.cfg.Prefs.UpdatePrefs()
	edit(&p)
	if err := m.cfg.Prefs.SetUpdatePrefs(p); err != nil {
		log.Printf("Noteral updates: could not save preferences: %v", err)
	}
}

// Status returns the current status.
func (m *Manager) Status() Status {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.snapshot()
}

func (m *Manager) snapshot() Status {
	s := m.status
	if s.Latest != nil {
		l := *s.Latest
		s.Latest = &l
	}
	if s.Progress != nil {
		p := *s.Progress
		s.Progress = &p
	}
	s.CanInstall = s.Latest != nil && s.Latest.Installable && s.Install.CanSelfUpdate()
	return s
}

// update changes the status under the lock and emits it.
func (m *Manager) update(edit func(*Status)) Status {
	m.mu.Lock()
	edit(&m.status)
	s := m.snapshot()
	m.lastEmit = m.cfg.Now()
	m.mu.Unlock()
	if m.cfg.Emit != nil {
		m.cfg.Emit(s)
	}
	return s
}

// Start looks for updates shortly after launch and then every
// AutoCheckEvery while automatic checks are on. It returns when ctx ends.
func (m *Manager) Start(ctx context.Context) {
	timer := time.NewTimer(firstCheckWait)
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
		}
		if m.dueForCheck() {
			m.Check(ctx, false)
		}
		timer.Reset(tickEvery)
	}
}

func (m *Manager) dueForCheck() bool {
	m.mu.Lock()
	on := m.status.AutoCheck
	state := m.status.State
	m.mu.Unlock()
	if !on {
		return false
	}
	switch state {
	case StateChecking, StateDownloading, StateVerifying, StateReady, StateRestarting:
		return false
	}
	last := m.prefs().LastChecked
	return last.IsZero() || m.cfg.Now().Sub(last) >= AutoCheckEvery || m.cfg.Now().Before(last)
}

// Check asks the release server for a newer version. A check the user asked
// for reports failures; a background one fails quietly and keeps what the
// app last showed.
func (m *Manager) Check(ctx context.Context, manual bool) Status {
	m.mu.Lock()
	switch m.status.State {
	case StateDownloading, StateVerifying, StateReady, StateRestarting:
		s := m.snapshot()
		m.mu.Unlock()
		return s
	}
	if m.busy {
		s := m.snapshot()
		m.mu.Unlock()
		return s
	}
	m.busy = true
	previous := m.status
	m.mu.Unlock()
	defer func() {
		m.mu.Lock()
		m.busy = false
		m.mu.Unlock()
	}()

	if manual {
		m.update(func(s *Status) { s.State = StateChecking; s.Error = ""; s.ErrorStage = "" })
	}
	cctx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	rel, err := m.cfg.Engine.Check(cctx)
	if err != nil {
		log.Printf("Noteral updates: check failed: %v", err)
		if !manual {
			return m.update(func(s *Status) {
				s.State, s.Error, s.ErrorStage = previous.State, previous.Error, previous.ErrorStage
			})
		}
		return m.update(func(s *Status) {
			s.State = StateError
			s.Error = friendlyError(err)
			s.ErrorStage = StageCheck
		})
	}
	now := m.cfg.Now()
	m.savePrefs(func(p *store.UpdatePrefs) { p.LastChecked = now })
	return m.update(func(s *Status) {
		s.LastChecked = now.UTC().Format(time.RFC3339)
		s.Error, s.ErrorStage = "", ""
		s.Progress = nil
		if rel == nil {
			s.State = StateUpToDate
			s.Latest = nil
			return
		}
		s.State = StateAvailable
		s.Latest = releaseInfo(rel)
	})
}

func releaseInfo(rel *updater.Release) *Release {
	out := &Release{Version: rel.Version, Name: rel.Name, Notes: rel.Notes, Size: rel.Artifact.Size}
	if !rel.PublishedAt.IsZero() {
		out.PublishedAt = rel.PublishedAt.UTC().Format(time.RFC3339)
	}
	if rel.Metadata != nil {
		out.URL, _ = rel.Metadata[metaPageURL].(string)
		out.Installable, _ = rel.Metadata[metaInstallable].(bool)
	}
	if out.URL == "" {
		out.URL = "https://github.com/" + Repository + "/releases/tag/v" + rel.Version
	}
	return out
}

// ErrNothingToInstall is returned when there is no update to download.
var ErrNothingToInstall = errors.New("there is no update to install")

// Download fetches the newer version and prepares it for the restart. It
// returns at once; progress and the result arrive as status changes.
func (m *Manager) Download(ctx context.Context) (Status, error) {
	m.mu.Lock()
	s := m.snapshot()
	retry := m.status.State == StateError && m.status.ErrorStage == StageDownload
	if !s.CanInstall || (m.status.State != StateAvailable && !retry) {
		m.mu.Unlock()
		if !s.Install.CanSelfUpdate() && s.Install.Hint != "" {
			return s, errors.New(s.Install.Hint)
		}
		return s, ErrNothingToInstall
	}
	dctx, cancel := context.WithCancel(ctx)
	m.cancel = cancel
	m.status.State = StateDownloading
	m.status.Error, m.status.ErrorStage = "", ""
	m.status.Progress = &Progress{Total: m.status.Latest.Size}
	m.mu.Unlock()
	s = m.update(func(*Status) {})

	go func() {
		defer cancel()
		err := m.cfg.Engine.DownloadAndInstall(dctx)
		m.mu.Lock()
		m.cancel = nil
		m.mu.Unlock()
		switch {
		case errors.Is(err, context.Canceled) || (err != nil && dctx.Err() != nil):
			m.update(func(s *Status) { s.State = StateAvailable; s.Progress = nil })
		case err != nil:
			log.Printf("Noteral updates: download failed: %v", err)
			m.update(func(s *Status) {
				s.State = StateError
				s.Error = friendlyError(err)
				s.ErrorStage = StageDownload
				s.Progress = nil
			})
		default:
			m.update(func(s *Status) { s.State = StateReady; s.Progress = nil })
		}
	}()
	return s, nil
}

// OnProgress records download progress. Status events are limited to a few
// a second.
func (m *Manager) OnProgress(written, total int64) {
	m.mu.Lock()
	if m.status.State != StateDownloading && m.status.State != StateVerifying {
		m.mu.Unlock()
		return
	}
	if m.status.Progress == nil {
		m.status.Progress = &Progress{}
	}
	m.status.Progress.Written, m.status.Progress.Total = written, total
	done := total > 0 && written >= total
	if done {
		m.status.State = StateVerifying
	}
	quiet := !done && m.cfg.Now().Sub(m.lastEmit) < 150*time.Millisecond
	m.mu.Unlock()
	if !quiet {
		m.update(func(*Status) {})
	}
}

// CancelDownload stops a download in progress.
func (m *Manager) CancelDownload() Status {
	m.mu.Lock()
	cancel := m.cancel
	m.mu.Unlock()
	if cancel != nil {
		cancel()
	}
	return m.Status()
}

// Restart saves open work, quits and installs the downloaded update; the new
// version opens by itself.
func (m *Manager) Restart(ctx context.Context) error {
	m.mu.Lock()
	if m.status.State != StateReady {
		m.mu.Unlock()
		return errors.New("the update is not ready yet")
	}
	m.status.State = StateRestarting
	m.status.Error, m.status.ErrorStage = "", ""
	m.mu.Unlock()
	m.update(func(*Status) {})
	if m.cfg.BeforeRestart != nil {
		if err := m.cfg.BeforeRestart(); err != nil {
			m.update(func(s *Status) { s.State = StateReady; s.Error = err.Error(); s.ErrorStage = StageRestart })
			return err
		}
	}
	if err := m.cfg.Engine.Restart(ctx); err != nil {
		log.Printf("Noteral updates: restart failed: %v", err)
		if m.cfg.RestartFailed != nil {
			m.cfg.RestartFailed()
		}
		state := StateReady
		if errors.Is(err, updater.ErrNotReady) {
			state = StateAvailable
		}
		m.update(func(s *Status) { s.State = state; s.Error = friendlyError(err); s.ErrorStage = StageRestart })
		return err
	}
	return nil
}

// Skip stops reminders about version until a newer one comes out.
func (m *Manager) Skip(version string) Status {
	version = NormalizeVersion(version)
	m.savePrefs(func(p *store.UpdatePrefs) { p.Skipped = version })
	return m.update(func(s *Status) { s.SkippedVersion = version })
}

// SetAutoCheck turns background checks on or off.
func (m *Manager) SetAutoCheck(on bool) Status {
	m.savePrefs(func(p *store.UpdatePrefs) { p.AutoCheck = &on })
	return m.update(func(s *Status) { s.AutoCheck = on })
}

// friendlyError turns updater errors into a sentence for the app.
func friendlyError(err error) string {
	msg := err.Error()
	switch {
	case errors.Is(err, context.DeadlineExceeded):
		return "The update server took too long to answer. Check your connection and try again."
	case strings.Contains(msg, "digest mismatch") || strings.Contains(msg, "checksum") && strings.Contains(msg, "mismatch"):
		return "The downloaded file did not match its checksum, so it was thrown away. Try again."
	case strings.Contains(msg, "no such host") || strings.Contains(msg, "could not reach") || strings.Contains(msg, "connection refused") || strings.Contains(msg, "network is unreachable"):
		return "Noteral could not reach GitHub. Check your connection and try again."
	case strings.Contains(msg, "permission denied") || strings.Contains(msg, "Access is denied"):
		return "Noteral does not have permission to replace its own files. Download the new version from the releases page instead."
	case strings.Contains(msg, "no space left"):
		return "There is not enough disk space to download the update."
	}
	msg = strings.TrimPrefix(msg, "all providers failed: ")
	msg = strings.TrimPrefix(msg, "github: ")
	msg = strings.TrimPrefix(msg, "updater: ")
	if msg != "" {
		msg = strings.ToUpper(msg[:1]) + msg[1:]
	}
	return msg
}
