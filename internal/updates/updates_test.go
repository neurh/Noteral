package updates

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/wailsapp/wails/v3/pkg/updater"

	"noteral/internal/store"
)

func TestCompareVersions(t *testing.T) {
	cases := []struct {
		a, b string
		want int
	}{
		{"0.1.2", "0.1.2", 0},
		{"v0.1.3", "0.1.2", 1},
		{"0.1.2", "0.2.0", -1},
		{"1.0.0", "0.99.99", 1},
		{"0.1.10", "0.1.9", 1},
		{"1.0.0-beta.1", "1.0.0", -1},
		{"1.0.0-beta.2", "1.0.0-beta.10", -1},
		{"1.0.0-rc.1", "1.0.0-beta.9", 1},
		{"1.0", "1.0.0", 0},
		{"1.0.0+build5", "1.0.0", 0},
		{"garbage", "0.0.1", -1},
		{"0.0.1", "", 1},
		{"1.0.0-", "0.1.0", -1},
	}
	for _, c := range cases {
		if got := CompareVersions(c.a, c.b); got != c.want {
			t.Errorf("CompareVersions(%q, %q) = %d, want %d", c.a, c.b, got, c.want)
		}
	}
}

func TestUpdateAsset(t *testing.T) {
	for _, c := range []struct{ goos, arch, want string }{
		{"linux", "amd64", "noteral-linux-amd64-update.tar.gz"},
		{"linux", "arm64", "noteral-linux-arm64-update.tar.gz"},
		{"darwin", "arm64", "noteral-macos-universal-update.tar.gz"},
		{"darwin", "amd64", "noteral-macos-universal-update.tar.gz"},
		{"windows", "amd64", "noteral-windows-amd64-update.zip"},
		{"freebsd", "amd64", ""},
	} {
		if got := UpdateAsset(c.goos, c.arch); got != c.want {
			t.Errorf("UpdateAsset(%s, %s) = %q, want %q", c.goos, c.arch, got, c.want)
		}
	}
}

func TestReleaseNotesDropsInstallSection(t *testing.T) {
	body := "## Install\r\n\r\n**macOS**\r\n```sh\r\ncurl ...\r\n```\r\nOr download a file below.\r\n\r\n## What's new\r\n- Faster search\r\n"
	if got := releaseNotes(body); got != "## What's new\n- Faster search" {
		t.Fatalf("releaseNotes = %q", got)
	}
	if got := releaseNotes("## Install\nonly install text"); got != "" {
		t.Fatalf("install-only notes = %q, want empty", got)
	}
}

func TestParseChecksums(t *testing.T) {
	sum := sha256.Sum256([]byte("x"))
	list := "deadbeef  other.zip\n" + hex.EncodeToString(sum[:]) + " *noteral-linux-amd64-update.tar.gz\n"
	got, err := parseChecksums(strings.NewReader(list), "noteral-linux-amd64-update.tar.gz")
	if err != nil || !bytes.Equal(got, sum[:]) {
		t.Fatalf("parseChecksums = %x, %v", got, err)
	}
	if got, err := parseChecksums(strings.NewReader(list), "missing"); got != nil || err != nil {
		t.Fatalf("missing entry = %x, %v", got, err)
	}
	if _, err := parseChecksums(strings.NewReader("zz  missing\n"), "missing"); err == nil {
		t.Fatal("malformed checksum accepted")
	}
}

// fakeRelease serves a GitHub-shaped API with one release.
type fakeRelease struct {
	tag        string
	prerelease bool
	assets     map[string][]byte
	sums       string // overrides the computed SHA256SUMS.txt when set
	status     int
}

func (f *fakeRelease) server(t *testing.T) *httptest.Server {
	t.Helper()
	var srv *httptest.Server
	srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("User-Agent") == "" {
			t.Errorf("request without a User-Agent: %s", r.URL)
		}
		switch {
		case r.URL.Path == "/repos/"+Repository+"/releases/latest":
			if f.status != 0 {
				w.WriteHeader(f.status)
				return
			}
			type asset struct {
				Name string `json:"name"`
				Size int    `json:"size"`
				URL  string `json:"browser_download_url"`
			}
			var assets []asset
			for name, data := range f.assets {
				assets = append(assets, asset{name, len(data), srv.URL + "/dl/" + name})
			}
			assets = append(assets, asset{ChecksumAsset, 0, srv.URL + "/dl/" + ChecksumAsset})
			_ = json.NewEncoder(w).Encode(map[string]any{
				"tag_name": f.tag, "name": "Noteral " + strings.TrimPrefix(f.tag, "v"),
				"body":       "## Install\nrun the script\n\n## Changes\n- Better tables",
				"html_url":   "https://github.com/" + Repository + "/releases/tag/" + f.tag,
				"prerelease": f.prerelease, "published_at": "2026-12-01T10:00:00Z", "assets": assets,
			})
		case r.URL.Path == "/dl/"+ChecksumAsset:
			if f.sums != "" {
				fmt.Fprint(w, f.sums)
				return
			}
			for name, data := range f.assets {
				sum := sha256.Sum256(data)
				fmt.Fprintf(w, "%s  %s\n", hex.EncodeToString(sum[:]), name)
			}
		case strings.HasPrefix(r.URL.Path, "/dl/"):
			data, ok := f.assets[strings.TrimPrefix(r.URL.Path, "/dl/")]
			if !ok {
				http.NotFound(w, r)
				return
			}
			_, _ = w.Write(data)
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(srv.Close)
	return srv
}

func check(t *testing.T, g *GitHub, current string) *updater.Release {
	t.Helper()
	rel, err := g.Check(context.Background(), updater.CheckRequest{CurrentVersion: current, Platform: "linux", Arch: "amd64"})
	if err != nil {
		t.Fatalf("Check: %v", err)
	}
	return rel
}

func TestGitHubCheck(t *testing.T) {
	f := &fakeRelease{tag: "v0.2.0", assets: map[string][]byte{"noteral-linux-amd64-update.tar.gz": []byte("payload")}}
	srv := f.server(t)
	g := &GitHub{Repository: Repository, BaseURL: srv.URL}

	if rel := check(t, g, "0.2.0"); rel != nil {
		t.Fatalf("same version reported as update: %+v", rel)
	}
	if rel := check(t, g, "0.3.0"); rel != nil {
		t.Fatalf("older release reported as update: %+v", rel)
	}
	rel := check(t, g, "0.1.2")
	if rel == nil || rel.Version != "0.2.0" || rel.Notes != "## Changes\n- Better tables" {
		t.Fatalf("release = %+v", rel)
	}
	if rel.Metadata[metaInstallable] != true || rel.Verification == nil || rel.Artifact.Filename != "noteral-linux-amd64-update.tar.gz" {
		t.Fatalf("release not installable: %+v", rel)
	}
	want := sha256.Sum256([]byte("payload"))
	if !bytes.Equal(rel.Verification.Digest, want[:]) {
		t.Fatal("digest not taken from SHA256SUMS.txt")
	}

	var buf bytes.Buffer
	var last int64
	if err := g.Download(context.Background(), rel, &buf, func(w, _ int64) { last = w }); err != nil {
		t.Fatalf("Download: %v", err)
	}
	if buf.String() != "payload" || last != int64(len("payload")) {
		t.Fatalf("downloaded %q, progress %d", buf.String(), last)
	}
}

func TestGitHubCheckWithoutUpdateAsset(t *testing.T) {
	// Releases made before update files existed still show up, but only as
	// a download link.
	f := &fakeRelease{tag: "v0.2.0", assets: map[string][]byte{"noteral-linux-amd64.tar.gz": []byte("old")}}
	g := &GitHub{Repository: Repository, BaseURL: f.server(t).URL}
	rel := check(t, g, "0.1.2")
	if rel == nil || rel.Metadata[metaInstallable] != false || rel.Verification != nil {
		t.Fatalf("release = %+v", rel)
	}
	if err := g.Download(context.Background(), rel, &bytes.Buffer{}, nil); err == nil {
		t.Fatal("Download of a release without an update file succeeded")
	}
}

func TestGitHubCheckWithoutChecksumLine(t *testing.T) {
	f := &fakeRelease{tag: "v0.2.0", assets: map[string][]byte{"noteral-linux-amd64-update.tar.gz": []byte("x")}, sums: "abc  other\n"}
	rel := check(t, &GitHub{Repository: Repository, BaseURL: f.server(t).URL}, "0.1.2")
	if rel == nil || rel.Metadata[metaInstallable] != false {
		t.Fatalf("unverifiable release marked installable: %+v", rel)
	}
}

func TestGitHubCheckSkipsPrerelease(t *testing.T) {
	f := &fakeRelease{tag: "v0.3.0-beta.1", prerelease: true}
	if rel := check(t, &GitHub{Repository: Repository, BaseURL: f.server(t).URL}, "0.1.2"); rel != nil {
		t.Fatalf("prerelease offered: %+v", rel)
	}
}

func TestGitHubCheckErrors(t *testing.T) {
	f := &fakeRelease{status: http.StatusNotFound}
	if rel := check(t, &GitHub{Repository: Repository, BaseURL: f.server(t).URL}, "0.1.2"); rel != nil {
		t.Fatal("repository with no release reported an update")
	}
	f = &fakeRelease{status: http.StatusForbidden}
	_, err := (&GitHub{Repository: Repository, BaseURL: f.server(t).URL}).Check(context.Background(), updater.CheckRequest{CurrentVersion: "0.1.2", Platform: "linux", Arch: "amd64"})
	if err == nil || !strings.Contains(err.Error(), "limiting") {
		t.Fatalf("rate limit error = %v", err)
	}
}

func TestDetectInstall(t *testing.T) {
	env := func(vars map[string]string) func(string) string {
		return func(k string) string { return vars[k] }
	}
	none := env(nil)
	dir := t.TempDir()
	exe := filepath.Join(dir, "noteral")
	if err := os.WriteFile(exe, []byte("bin"), 0o755); err != nil {
		t.Fatal(err)
	}

	if got := DetectInstall(exe, "linux", true, none); got.Kind != KindSelf || got.Target != exe {
		t.Errorf("writable folder = %+v", got)
	}
	if got := DetectInstall(exe, "linux", false, none); got.Kind != KindDev {
		t.Errorf("dev build = %+v", got)
	}
	if got := DetectInstall("/usr/bin/noteral", "linux", true, none); got.Kind != KindPackage {
		t.Errorf("/usr/bin = %+v", got)
	}
	if got := DetectInstall(exe, "linux", true, env(map[string]string{"FLATPAK_ID": "x"})); got.Kind != KindPackage {
		t.Errorf("flatpak = %+v", got)
	}
	npm := "/home/u/.cache/noteral/npm/0.1.2/noteral/noteral"
	if got := DetectInstall(npm, "linux", true, none); got.Kind != KindNPM || got.Command == "" {
		t.Errorf("npm = %+v", got)
	}
	mac := "/Users/u/Library/Caches/Noteral/npm/0.1.2/Noteral.app/Contents/MacOS/noteral"
	if got := DetectInstall(mac, "darwin", true, none); got.Kind != KindNPM {
		t.Errorf("npm on macOS = %+v", got)
	}
	trans := "/private/var/folders/x/AppTranslocation/ABC/d/Noteral.app/Contents/MacOS/noteral"
	if got := DetectInstall(trans, "darwin", true, none); got.Kind != KindReadOnly || got.Target != "/private/var/folders/x/AppTranslocation/ABC/d/Noteral.app" {
		t.Errorf("translocated = %+v", got)
	}

	app := filepath.Join(dir, "Noteral.app", "Contents", "MacOS")
	if err := os.MkdirAll(app, 0o755); err != nil {
		t.Fatal(err)
	}
	if got := DetectInstall(filepath.Join(app, "noteral"), "darwin", true, none); got.Kind != KindSelf || got.Target != filepath.Join(dir, "Noteral.app") {
		t.Errorf("app bundle = %+v", got)
	}

	if os.Geteuid() != 0 {
		ro := filepath.Join(dir, "ro")
		if err := os.Mkdir(ro, 0o555); err != nil {
			t.Fatal(err)
		}
		if got := DetectInstall(filepath.Join(ro, "noteral"), "linux", true, none); got.Kind != KindReadOnly || got.Hint == "" {
			t.Errorf("read-only folder = %+v", got)
		}
	}
}

func TestCleanStaging(t *testing.T) {
	dir := t.TempDir()
	target := filepath.Join(dir, "noteral")
	old := filepath.Join(dir, "wails-update-old")
	fresh := filepath.Join(dir, "wails-update-new")
	keep := filepath.Join(dir, "plugins")
	for _, d := range []string{old, fresh, keep} {
		if err := os.Mkdir(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	past := time.Now().Add(-time.Hour)
	if err := os.Chtimes(old, past, past); err != nil {
		t.Fatal(err)
	}
	CleanStaging(target, time.Now())
	if _, err := os.Stat(old); !os.IsNotExist(err) {
		t.Error("stale staging folder kept")
	}
	for _, d := range []string{fresh, keep} {
		if _, err := os.Stat(d); err != nil {
			t.Errorf("%s removed", d)
		}
	}
}

// memPrefs is an in-memory PrefStore.
type memPrefs struct {
	mu sync.Mutex
	p  store.UpdatePrefs
}

func (m *memPrefs) UpdatePrefs() store.UpdatePrefs {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.p
}

func (m *memPrefs) SetUpdatePrefs(p store.UpdatePrefs) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.p = p
	return nil
}

// fakeEngine stands in for the Wails updater.
type fakeEngine struct {
	mu        sync.Mutex
	rel       *updater.Release
	checkErr  error
	dlErr     error
	dlBlock   chan struct{}
	restarted int
}

func (f *fakeEngine) Check(context.Context) (*updater.Release, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.rel, f.checkErr
}

func (f *fakeEngine) DownloadAndInstall(ctx context.Context) error {
	if f.dlBlock != nil {
		select {
		case <-f.dlBlock:
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	return f.dlErr
}

func (f *fakeEngine) Restart(context.Context) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.restarted++
	return nil
}

func installable(version string) *updater.Release {
	return &updater.Release{
		Version:  version,
		Artifact: updater.Artifact{Filename: "x.tar.gz", Size: 100},
		Metadata: map[string]any{metaInstallable: true, metaPageURL: "https://example.test/r"},
	}
}

// recorder signals done each time a download ends: ready, error, or back to
// available after a cancel.
type recorder struct {
	mu          sync.Mutex
	states      []string
	downloading bool
	done        chan Status
}

func (r *recorder) emit(s Status) {
	r.mu.Lock()
	r.states = append(r.states, s.State)
	if s.State == StateDownloading {
		r.downloading = true
	}
	ended := r.downloading && (s.State == StateReady || s.State == StateError || s.State == StateAvailable)
	if ended {
		r.downloading = false
	}
	r.mu.Unlock()
	if r.done != nil && ended {
		select {
		case r.done <- s:
		default:
		}
	}
}

func newTestManager(engine Engine, kind string) (*Manager, *memPrefs, *recorder) {
	prefs := &memPrefs{}
	rec := &recorder{done: make(chan Status, 4)}
	m := NewManager(Config{
		CurrentVersion: "0.1.2", Engine: engine, Install: InstallInfo{Kind: kind, Hint: "use apt"},
		Prefs: prefs, Emit: rec.emit, AutoCheckDefault: true,
	})
	return m, prefs, rec
}

func TestManagerCheckDownloadRestart(t *testing.T) {
	engine := &fakeEngine{rel: installable("0.2.0"), dlBlock: make(chan struct{})}
	m, prefs, rec := newTestManager(engine, KindSelf)

	s := m.Check(context.Background(), true)
	if s.State != StateAvailable || !s.CanInstall || s.Latest.Version != "0.2.0" || s.Latest.URL != "https://example.test/r" {
		t.Fatalf("after check: %+v", s)
	}
	if prefs.p.LastChecked.IsZero() || s.LastChecked == "" {
		t.Fatal("last check time not saved")
	}

	if err := m.Restart(context.Background()); err == nil {
		t.Fatal("restart allowed before the update was downloaded")
	}

	s, err := m.Download(context.Background())
	if err != nil || s.State != StateDownloading {
		t.Fatalf("Download = %+v, %v", s, err)
	}
	m.OnProgress(50, 100)
	if got := m.Status(); got.Progress == nil || got.Progress.Written != 50 {
		t.Fatalf("progress = %+v", got.Progress)
	}
	if again := m.Check(context.Background(), true); again.State != StateDownloading {
		t.Fatalf("check during download changed state to %s", again.State)
	}
	close(engine.dlBlock)
	select {
	case s = <-rec.done:
	case <-time.After(2 * time.Second):
		t.Fatal("download never finished")
	}
	if s.State != StateReady {
		t.Fatalf("after download: %s", s.State)
	}

	saved := false
	m.cfg.BeforeRestart = func() error { saved = true; return nil }
	if err := m.Restart(context.Background()); err != nil {
		t.Fatalf("Restart: %v", err)
	}
	if !saved || engine.restarted != 1 {
		t.Fatalf("saved=%v restarted=%d", saved, engine.restarted)
	}
}

func TestManagerRestartBlockedByUnsavedWork(t *testing.T) {
	engine := &fakeEngine{rel: installable("0.2.0")}
	m, _, rec := newTestManager(engine, KindSelf)
	m.Check(context.Background(), true)
	if _, err := m.Download(context.Background()); err != nil {
		t.Fatal(err)
	}
	<-rec.done
	m.cfg.BeforeRestart = func() error { return errors.New("Some changes could not be saved") }
	if err := m.Restart(context.Background()); err == nil {
		t.Fatal("restart went ahead with unsaved work")
	}
	if s := m.Status(); s.State != StateReady || s.ErrorStage != StageRestart || engine.restarted != 0 {
		t.Fatalf("after blocked restart: %+v restarted=%d", s, engine.restarted)
	}
}

func TestManagerCancelDownload(t *testing.T) {
	engine := &fakeEngine{rel: installable("0.2.0"), dlBlock: make(chan struct{})}
	m, _, rec := newTestManager(engine, KindSelf)
	m.Check(context.Background(), true)
	if _, err := m.Download(context.Background()); err != nil {
		t.Fatal(err)
	}
	m.CancelDownload()
	select {
	case s := <-rec.done:
		if s.State != StateAvailable || s.Error != "" {
			t.Fatalf("after cancel: %+v", s)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("cancel did not stop the download")
	}
}

func TestManagerDownloadErrorCanRetry(t *testing.T) {
	engine := &fakeEngine{rel: installable("0.2.0"), dlErr: errors.New("updater: digest mismatch")}
	m, _, rec := newTestManager(engine, KindSelf)
	m.Check(context.Background(), true)
	if _, err := m.Download(context.Background()); err != nil {
		t.Fatal(err)
	}
	s := <-rec.done
	if s.State != StateError || s.ErrorStage != StageDownload || !strings.Contains(s.Error, "checksum") {
		t.Fatalf("after failed download: %+v", s)
	}
	engine.dlErr = nil
	if _, err := m.Download(context.Background()); err != nil {
		t.Fatalf("retry refused: %v", err)
	}
	if s := <-rec.done; s.State != StateReady {
		t.Fatalf("retry ended in %s", s.State)
	}
}

func TestManagerPackageInstallCannotDownload(t *testing.T) {
	m, _, _ := newTestManager(&fakeEngine{rel: installable("0.2.0")}, KindPackage)
	s := m.Check(context.Background(), true)
	if s.State != StateAvailable || s.CanInstall {
		t.Fatalf("package install: %+v", s)
	}
	if _, err := m.Download(context.Background()); err == nil || err.Error() != "use apt" {
		t.Fatalf("Download = %v, want the install hint", err)
	}
}

func TestManagerBackgroundCheckFailsQuietly(t *testing.T) {
	engine := &fakeEngine{checkErr: errors.New("dial tcp: lookup api.github.com: no such host")}
	m, prefs, _ := newTestManager(engine, KindSelf)
	if s := m.Check(context.Background(), false); s.State != StateIdle || s.Error != "" {
		t.Fatalf("background failure shown: %+v", s)
	}
	if !prefs.p.LastChecked.IsZero() {
		t.Fatal("failed check recorded as a check")
	}
	s := m.Check(context.Background(), true)
	if s.State != StateError || !strings.Contains(s.Error, "could not reach GitHub") {
		t.Fatalf("manual failure: %+v", s)
	}
}

func TestManagerUpToDateClearsLatest(t *testing.T) {
	engine := &fakeEngine{rel: installable("0.2.0")}
	m, _, _ := newTestManager(engine, KindSelf)
	m.Check(context.Background(), true)
	engine.rel = nil
	if s := m.Check(context.Background(), true); s.State != StateUpToDate || s.Latest != nil {
		t.Fatalf("after up-to-date check: %+v", s)
	}
}

func TestManagerPrefs(t *testing.T) {
	m, prefs, _ := newTestManager(&fakeEngine{}, KindSelf)
	if !m.Status().AutoCheck {
		t.Fatal("auto check default not applied")
	}
	m.SetAutoCheck(false)
	if prefs.p.AutoCheck == nil || *prefs.p.AutoCheck || m.Status().AutoCheck || m.dueForCheck() {
		t.Fatal("turning auto check off did not stick")
	}
	m.SetAutoCheck(true)
	if !m.dueForCheck() {
		t.Fatal("never-checked app not due for a check")
	}
	m.Skip("v0.2.0")
	if prefs.p.Skipped != "0.2.0" || m.Status().SkippedVersion != "0.2.0" {
		t.Fatal("skip not saved")
	}

	prefs.p.LastChecked = time.Now().Add(-time.Hour)
	if m.dueForCheck() {
		t.Fatal("due an hour after the last check")
	}
	prefs.p.LastChecked = time.Now().Add(-AutoCheckEvery - time.Minute)
	if !m.dueForCheck() {
		t.Fatal("not due after the check interval")
	}
	prefs.p.LastChecked = time.Now().Add(48 * time.Hour) // clock moved back
	if !m.dueForCheck() {
		t.Fatal("a last check in the future blocks checks forever")
	}
}

// TestRealUpdaterStagesRelease runs the Wails updater end to end against the
// fake release server, short of the restart: the update file is downloaded,
// checked against SHA256SUMS.txt and unpacked beside this test binary.
func TestRealUpdaterStagesRelease(t *testing.T) {
	payload := tarGz(t, "noteral", []byte("#!/bin/sh\necho new\n"))
	f := &fakeRelease{tag: "v0.2.0", assets: map[string][]byte{UpdateAsset("linux", "amd64"): payload}}
	srv := f.server(t)

	u := updater.New(nopHost{})
	if err := u.Init(updater.Config{
		CurrentVersion: "0.1.2", Platform: "linux", Arch: "amd64", Window: updater.WindowNone,
		Providers: []updater.Provider{&GitHub{Repository: Repository, BaseURL: srv.URL}},
	}); err != nil {
		t.Fatal(err)
	}
	rel, err := u.Check(context.Background())
	if err != nil || rel == nil {
		t.Fatalf("Check = %v, %v", rel, err)
	}
	if err := u.DownloadAndInstall(context.Background()); err != nil {
		t.Fatalf("DownloadAndInstall: %v", err)
	}
	staged := u.DownloadedPath()
	t.Cleanup(func() { _ = os.RemoveAll(filepath.Dir(staged)) })
	got, err := os.ReadFile(staged)
	if err != nil || !strings.Contains(string(got), "echo new") || filepath.Base(staged) != "noteral" {
		t.Fatalf("staged %s: %q, %v", staged, got, err)
	}

	// A tampered file is refused.
	f.sums = strings.Repeat("0", 64) + "  " + UpdateAsset("linux", "amd64") + "\n"
	u2 := updater.New(nopHost{})
	_ = u2.Init(updater.Config{CurrentVersion: "0.1.2", Platform: "linux", Arch: "amd64", Window: updater.WindowNone,
		Providers: []updater.Provider{&GitHub{Repository: Repository, BaseURL: srv.URL}}})
	if _, err := u2.Check(context.Background()); err != nil {
		t.Fatal(err)
	}
	if err := u2.DownloadAndInstall(context.Background()); err == nil || !strings.Contains(err.Error(), "digest mismatch") {
		t.Fatalf("tampered download = %v", err)
	}
}

func tarGz(t *testing.T, name string, data []byte) []byte {
	t.Helper()
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	if err := tw.WriteHeader(&tar.Header{Name: name, Mode: 0o755, Size: int64(len(data)), Typeflag: tar.TypeReg}); err != nil {
		t.Fatal(err)
	}
	_, _ = tw.Write(data)
	_ = tw.Close()
	_ = gz.Close()
	return buf.Bytes()
}

type nopHost struct{}

func (nopHost) Emit(string, ...any) bool                              { return true }
func (nopHost) OnEvent(string, func(any)) func()                      { return func() {} }
func (nopHost) OpenWindow(updater.WindowOptions) updater.WindowHandle { return nil }
func (nopHost) Quit()                                                 {}
