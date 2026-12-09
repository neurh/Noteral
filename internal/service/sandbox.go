package service

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/wailsapp/wails/v3/pkg/application"

	"noteral/internal/sandbox"
)

// Each assistant chat has a sandbox folder under <data>/ai/sandboxes/<chatId>.
// The assistant and the user run built-in commands on it; nothing reaches
// outside it. These methods are the renderer's way in.

const (
	sandboxRunTimeout = 2 * time.Minute
	// sandboxReadLimit caps one read sent to the renderer (base64 grows it by a third).
	sandboxReadLimit = 48 << 20
)

var (
	runsMu sync.Mutex
	runs   = map[string]context.CancelFunc{}

	// savedMu guards saved: the files this run of the app wrote to the user's
	// disk, the only outside paths RevealSavedFile will show.
	savedMu sync.Mutex
	saved   = map[string]bool{}
)

// maxDownloadZipBytes caps "Download all": the zip is built in memory.
const maxDownloadZipBytes int64 = 2 << 30

func (s *AppService) sandboxes() *sandbox.Manager {
	return sandbox.New(filepath.Join(s.info.Root, "ai", "sandboxes"))
}

func (s *AppService) box(chatID string, create bool) (*sandbox.Box, error) {
	return s.sandboxes().Box(chatID, create)
}

// SandboxListing is every entry in a chat's sandbox and its usage.
type SandboxListing struct {
	Entries  []sandbox.Entry `json:"entries"`
	Usage    sandbox.Usage   `json:"usage"`
	Commands []string        `json:"commands"`
}

// SandboxFile is (the start of) one file's contents, base64-encoded.
type SandboxFile struct {
	Path      string `json:"path"`
	Size      int64  `json:"size"`
	Data      string `json:"data"`
	Truncated bool   `json:"truncated"`
	Mime      string `json:"mime"`
}

// SandboxList lists the chat's sandbox. A chat without one lists as empty.
func (s *AppService) SandboxList(chatID string) (SandboxListing, error) {
	b, err := s.box(chatID, false)
	if err != nil {
		return SandboxListing{}, err
	}
	entries, usage, err := b.List()
	return SandboxListing{Entries: entries, Usage: usage, Commands: sandbox.CommandNames()}, err
}

func clampRead(maxBytes int) int64 {
	if maxBytes <= 0 || maxBytes > sandboxReadLimit {
		return sandboxReadLimit
	}
	return int64(maxBytes)
}

func sniff(name string, data []byte) string {
	mime := http.DetectContentType(data)
	if i := strings.IndexByte(mime, ';'); i >= 0 {
		mime = mime[:i]
	}
	if mime == "application/octet-stream" || mime == "text/plain" {
		if kind := sandbox.ArchiveKind(name, data); kind != "" {
			return map[string]string{"zip": "application/zip", "tar": "application/x-tar", "tgz": "application/gzip", "gz": "application/gzip"}[kind]
		}
	}
	return mime
}

// SandboxRead returns up to maxBytes of a sandbox file (0 for the most allowed).
func (s *AppService) SandboxRead(chatID, p string, maxBytes int) (SandboxFile, error) {
	b, err := s.box(chatID, false)
	if err != nil {
		return SandboxFile{}, err
	}
	data, size, err := b.ReadFile(p, clampRead(maxBytes))
	if err != nil {
		return SandboxFile{}, err
	}
	rel, _ := sandbox.Clean("", p)
	return SandboxFile{Path: rel, Size: size, Data: base64.StdEncoding.EncodeToString(data), Truncated: int64(len(data)) < size, Mime: sniff(rel, data)}, nil
}

// SandboxWrite stores base64 data at p. With unique, a taken name gets a
// " (2)" suffix instead of being replaced. It returns the entry written.
func (s *AppService) SandboxWrite(chatID, p, base64Data string, unique bool) (sandbox.Entry, error) {
	data, err := base64.StdEncoding.DecodeString(strings.TrimSpace(base64Data))
	if err != nil {
		return sandbox.Entry{}, fmt.Errorf("invalid file data: %w", err)
	}
	b, err := s.box(chatID, true)
	if err != nil {
		return sandbox.Entry{}, err
	}
	rel, err := sandbox.Clean("", p)
	if err != nil {
		return sandbox.Entry{}, err
	}
	if unique {
		rel = b.UniqueName(rel)
	}
	if _, err := b.WriteFile(rel, data); err != nil {
		return sandbox.Entry{}, err
	}
	return b.Stat(rel)
}

// SandboxRemove deletes a file or folder from the sandbox.
func (s *AppService) SandboxRemove(chatID, p string) error {
	b, err := s.box(chatID, false)
	if err != nil {
		return err
	}
	return b.Remove(p)
}

// SandboxClear deletes everything in the chat's sandbox.
func (s *AppService) SandboxClear(chatID string) error {
	return s.sandboxes().Delete(chatID)
}

// SandboxRun runs a command line on the chat's sandbox. stdin feeds the first
// command. runID lets SandboxCancel stop it.
func (s *AppService) SandboxRun(chatID, runID, command, stdin string) (sandbox.Result, error) {
	b, err := s.box(chatID, true)
	if err != nil {
		return sandbox.Result{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), sandboxRunTimeout)
	defer cancel()
	if runID != "" {
		runsMu.Lock()
		runs[runID] = cancel
		runsMu.Unlock()
		defer func() {
			runsMu.Lock()
			delete(runs, runID)
			runsMu.Unlock()
		}()
	}
	return b.Exec(ctx, command, stdin), nil
}

// System-shell runs may take longer: installs and builds.
const (
	sandboxSystemTimeout    = 10 * time.Minute
	sandboxSystemMaxTimeout = 60 * time.Minute
	// sandboxLiveLimit caps the output streamed live for one run; the
	// result still carries its head and tail.
	sandboxLiveLimit = 512 << 10
)

// SandboxOutput is one "sandbox:output" event: output a system run printed
// since the last event.
type SandboxOutput struct {
	RunID string `json:"runId"`
	Data  string `json:"data"`
	// Clipped is true on the last live event of a run that printed more
	// than the live limit; the rest arrives with the result.
	Clipped bool `json:"clipped,omitempty"`
}

// SandboxShellInfo is the system shell SandboxRunSystem uses here, whether it
// is confined, and the chat's folder it runs in.
type SandboxShellInfo struct {
	sandbox.SystemShell
	// Folder is the chat's sandbox folder on disk.
	Folder string `json:"folder"`
}

// SandboxShell describes the system shell SandboxRunSystem uses for a chat.
func (s *AppService) SandboxShell(chatID string) (SandboxShellInfo, error) {
	info := SandboxShellInfo{SystemShell: sandbox.System()}
	b, err := s.box(chatID, false)
	if err != nil {
		return info, err
	}
	info.Folder = b.Dir()
	return info, nil
}

// SandboxRunSystem runs a command line in the user's real shell with the
// chat's sandbox as its working directory. Output streams as
// "sandbox:output" events keyed by runID while it runs. timeoutSeconds 0
// means ten minutes (at most an hour). The renderer asks the user first.
func (s *AppService) SandboxRunSystem(chatID, runID, command, stdin string, timeoutSeconds int) (sandbox.Result, error) {
	b, err := s.box(chatID, true)
	if err != nil {
		return sandbox.Result{}, err
	}
	timeout := sandboxSystemTimeout
	if timeoutSeconds > 0 {
		timeout = min(time.Duration(timeoutSeconds)*time.Second, sandboxSystemMaxTimeout)
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	if runID != "" {
		runsMu.Lock()
		runs[runID] = cancel
		runsMu.Unlock()
		defer func() {
			runsMu.Lock()
			delete(runs, runID)
			runsMu.Unlock()
		}()
	}
	opt := sandbox.SystemOptions{Hide: s.privateFolders()}
	if s.ai != nil {
		opt.Secrets = s.ai.Secrets()
	}
	var live *liveOutput
	if runID != "" && s.app != nil {
		live = newLiveOutput(runID, s.emit)
		opt.OnOutput = live.write
		defer live.close()
	}
	return b.ExecSystem(ctx, command, stdin, opt), nil
}

// privateFolders are the app's folders a system command must not see: the
// data folder (the sandbox itself is shown again) and workspaces kept
// elsewhere.
func (s *AppService) privateFolders() []string {
	out := []string{s.info.Root}
	return append(out, s.info.CustomWorkspaceRoots()...)
}

// liveOutput batches a run's output into an event every 100 ms.
type liveOutput struct {
	mu       sync.Mutex
	runID    string
	emit     func(string, any)
	buf      []byte
	sent     int
	clipped  bool
	clipSent bool
	done     chan struct{}
	once     sync.Once
}

func newLiveOutput(runID string, emit func(string, any)) *liveOutput {
	l := &liveOutput{runID: runID, emit: emit, done: make(chan struct{})}
	go func() {
		t := time.NewTicker(100 * time.Millisecond)
		defer t.Stop()
		for {
			select {
			case <-l.done:
				return
			case <-t.C:
				l.flush()
			}
		}
	}()
	return l
}

func (l *liveOutput) write(chunk []byte) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.clipped {
		return
	}
	room := sandboxLiveLimit - l.sent - len(l.buf)
	if len(chunk) > room {
		chunk = chunk[:max(room, 0)]
		l.clipped = true
	}
	l.buf = append(l.buf, chunk...)
}

func (l *liveOutput) flush() {
	l.mu.Lock()
	if len(l.buf) == 0 && (!l.clipped || l.clipSent) {
		l.mu.Unlock()
		return
	}
	// Hold back a rune cut in half until the rest of it arrives.
	n := len(l.buf)
	if !l.clipped {
		for i := 1; i <= 3 && i <= n; i++ {
			if utf8.RuneStart(l.buf[n-i]) {
				if !utf8.FullRune(l.buf[n-i:]) {
					n -= i
				}
				break
			}
		}
	}
	if n == 0 && (!l.clipped || l.clipSent) {
		l.mu.Unlock()
		return
	}
	ev := SandboxOutput{RunID: l.runID, Data: strings.ToValidUTF8(string(l.buf[:n]), "\uFFFD"), Clipped: l.clipped}
	l.sent += n
	l.buf = append(l.buf[:0], l.buf[n:]...)
	l.clipSent = l.clipped
	l.mu.Unlock()
	l.emit("sandbox:output", ev)
}

func (l *liveOutput) close() {
	l.once.Do(func() {
		close(l.done)
		l.flush()
	})
}

// SandboxCancel stops a running SandboxRun or SandboxRunSystem.
func (s *AppService) SandboxCancel(runID string) {
	runsMu.Lock()
	cancel := runs[runID]
	runsMu.Unlock()
	if cancel != nil {
		cancel()
	}
}

// SandboxArchive lists the members of a zip or tar in the sandbox.
func (s *AppService) SandboxArchive(chatID, p string) ([]sandbox.ArchiveEntry, error) {
	b, err := s.box(chatID, false)
	if err != nil {
		return nil, err
	}
	data, _, err := b.ReadFile(p, 0)
	if err != nil {
		return nil, err
	}
	return sandbox.ListArchive(p, data)
}

// SandboxArchiveRead returns up to maxBytes of one archive member.
func (s *AppService) SandboxArchiveRead(chatID, p, member string, maxBytes int) (SandboxFile, error) {
	b, err := s.box(chatID, false)
	if err != nil {
		return SandboxFile{}, err
	}
	data, _, err := b.ReadFile(p, 0)
	if err != nil {
		return SandboxFile{}, err
	}
	body, size, err := sandbox.ReadArchiveEntry(p, data, member, clampRead(maxBytes))
	if err != nil {
		return SandboxFile{}, err
	}
	return SandboxFile{Path: member, Size: size, Data: base64.StdEncoding.EncodeToString(body), Truncated: int64(len(body)) < size, Mime: sniff(member, body)}, nil
}

// RevealSandbox opens the chat's sandbox folder in the file manager.
func (s *AppService) RevealSandbox(chatID string) error {
	if s.app == nil {
		return fmt.Errorf("file manager is unavailable")
	}
	b, err := s.box(chatID, true)
	if err != nil {
		return err
	}
	return s.app.Env.OpenFileManager(b.Dir(), false)
}

// GetDownloadsDir is the folder save dialogs for assistant files open in.
func (s *AppService) GetDownloadsDir() string { return sandbox.DownloadsDir() }

// saveToDownloads asks where to save filename, starting in Downloads.
func (s *AppService) saveToDownloads(title, filename string) (string, error) {
	if s.app == nil {
		return "", fmt.Errorf("dialogs are unavailable")
	}
	d := s.app.Dialog.SaveFile()
	d.SetOptions(&application.SaveFileDialogOptions{
		Title:                title,
		Filename:             filename,
		Directory:            sandbox.DownloadsDir(),
		CanCreateDirectories: true,
		AllowOtherFileTypes:  true,
	})
	if ext := strings.ToLower(path.Ext(filename)); ext != "" && !strings.ContainsAny(ext, "*?;/\\ ") {
		d.AddFilter(strings.ToUpper(strings.TrimPrefix(ext, "."))+" file", "*"+ext)
	}
	d.AddFilter("All files", "*")
	return d.PromptForSingleSelection()
}

func (s *AppService) writeSaved(target string, data []byte) (ExportResult, error) {
	if err := os.WriteFile(target, data, 0o644); err != nil {
		return ExportResult{}, err
	}
	savedMu.Lock()
	saved[filepath.Clean(target)] = true
	savedMu.Unlock()
	return ExportResult{Path: target}, nil
}

// SaveDownload asks where to save a file the assistant made (base64 data),
// starting in the Downloads folder. A cancelled dialog returns an empty path.
func (s *AppService) SaveDownload(filename, base64Data string) (ExportResult, error) {
	data, err := base64.StdEncoding.DecodeString(strings.TrimSpace(base64Data))
	if err != nil {
		return ExportResult{}, fmt.Errorf("invalid file data: %w", err)
	}
	target, err := s.saveToDownloads("Save file", safeBase(filename))
	if err != nil || target == "" {
		return ExportResult{Path: target}, err
	}
	return s.writeSaved(target, data)
}

// DownloadFile is one file of SaveDownloadsZip: inline base64 data, or a
// path in the chat's sandbox (a folder brings everything in it).
type DownloadFile struct {
	Name string `json:"name"`
	Data string `json:"data,omitempty"`
	Path string `json:"path,omitempty"`
}

// SaveDownloadsZip packs files into one zip and asks where to save it,
// starting in the Downloads folder.
func (s *AppService) SaveDownloadsZip(chatID, zipName string, files []DownloadFile) (ExportResult, error) {
	if len(files) == 0 {
		return ExportResult{}, errors.New("no files")
	}
	var box *sandbox.Box
	var entries []sandbox.Entry
	named := make([]sandbox.NamedFile, 0, len(files))
	taken := map[string]int{}
	add := func(name string, data []byte) {
		if n := taken[name]; n > 0 {
			ext := path.Ext(name)
			taken[name] = n + 1
			name = fmt.Sprintf("%s (%d)%s", strings.TrimSuffix(name, ext), n+1, ext)
		} else {
			taken[name] = 1
		}
		named = append(named, sandbox.NamedFile{Name: name, Data: data})
	}
	var total int64
	for _, f := range files {
		if f.Path == "" {
			data, err := base64.StdEncoding.DecodeString(strings.TrimSpace(f.Data))
			if err != nil {
				return ExportResult{}, fmt.Errorf("%s: invalid file data", f.Name)
			}
			add(safeBase(f.Name), data)
			continue
		}
		if box == nil {
			b, err := s.box(chatID, false)
			if err != nil {
				return ExportResult{}, err
			}
			box = b
			if entries, _, err = b.List(); err != nil {
				return ExportResult{}, err
			}
		}
		entry, err := box.Stat(f.Path)
		if err != nil {
			return ExportResult{}, err
		}
		base := safeBase(f.Name)
		if !entry.Dir {
			data, _, err := box.ReadFile(entry.Path, 0)
			if err != nil {
				return ExportResult{}, err
			}
			total += int64(len(data))
			add(base, data)
			continue
		}
		prefix := entry.Path + "/"
		if entry.Path == "" {
			prefix = ""
		}
		for _, e := range entries {
			if e.Dir || !strings.HasPrefix(e.Path, prefix) {
				continue
			}
			if total += e.Size; total > maxDownloadZipBytes {
				return ExportResult{}, errors.New("these files are too big to zip together; download them one by one")
			}
			data, _, err := box.ReadFile(e.Path, 0)
			if err != nil {
				return ExportResult{}, err
			}
			named = append(named, sandbox.NamedFile{Name: base + "/" + strings.TrimPrefix(e.Path, prefix), Data: data})
		}
	}
	data, err := sandbox.ZipBytes(named)
	if err != nil {
		return ExportResult{}, err
	}
	name := safeBase(zipName)
	if !strings.HasSuffix(strings.ToLower(name), ".zip") {
		name += ".zip"
	}
	target, err := s.saveToDownloads("Save files", name)
	if err != nil || target == "" {
		return ExportResult{Path: target}, err
	}
	return s.writeSaved(target, data)
}

// SaveSandboxFile asks where to save a sandbox file, starting in Downloads.
// A folder is saved as a zip of its contents.
func (s *AppService) SaveSandboxFile(chatID, p string) (ExportResult, error) {
	b, err := s.box(chatID, false)
	if err != nil {
		return ExportResult{}, err
	}
	entry, err := b.Stat(p)
	if err != nil {
		return ExportResult{}, err
	}
	name := entry.Name
	var data []byte
	if entry.Dir || entry.Path == "" {
		if name == "" || name == "." {
			name = "sandbox"
		}
		name += ".zip"
		data, err = b.ZipFolder(entry.Path)
	} else {
		data, _, err = b.ReadFile(entry.Path, 0)
	}
	if err != nil {
		return ExportResult{}, err
	}
	target, err := s.saveToDownloads("Save file", name)
	if err != nil || target == "" {
		return ExportResult{Path: target}, err
	}
	return s.writeSaved(target, data)
}

// RevealSavedFile shows a file this app saved (via the methods above) in the
// file manager, selected.
func (s *AppService) RevealSavedFile(p string) error {
	clean := filepath.Clean(p)
	savedMu.Lock()
	ok := saved[clean]
	savedMu.Unlock()
	if !ok {
		return errors.New("only files saved from the assistant can be shown")
	}
	if _, err := os.Stat(clean); err != nil {
		return fmt.Errorf("the saved file is gone: %w", err)
	}
	if s.app == nil {
		return fmt.Errorf("file manager is unavailable")
	}
	return s.app.Env.OpenFileManager(clean, true)
}

// safeBase keeps only the last path element of a name and drops characters
// that file systems refuse.
func safeBase(name string) string {
	name = strings.ReplaceAll(name, "\\", "/")
	name = path.Base(strings.TrimSpace(name))
	name = strings.Map(func(r rune) rune {
		if r < 32 || strings.ContainsRune(`<>:"/\|?*`, r) {
			return '_'
		}
		return r
	}, name)
	name = strings.Trim(name, ". ")
	if name == "" {
		return "file"
	}
	return name
}

// ArchiveList lists the members of a zip or tar given as base64 data (a file
// the assistant handed over inline).
func (s *AppService) ArchiveList(name, base64Data string) ([]sandbox.ArchiveEntry, error) {
	data, err := base64.StdEncoding.DecodeString(strings.TrimSpace(base64Data))
	if err != nil {
		return nil, fmt.Errorf("invalid file data: %w", err)
	}
	return sandbox.ListArchive(name, data)
}

// ArchiveRead returns up to maxBytes of one member of a base64 archive.
func (s *AppService) ArchiveRead(name, base64Data, member string, maxBytes int) (SandboxFile, error) {
	data, err := base64.StdEncoding.DecodeString(strings.TrimSpace(base64Data))
	if err != nil {
		return SandboxFile{}, fmt.Errorf("invalid file data: %w", err)
	}
	body, size, err := sandbox.ReadArchiveEntry(name, data, member, clampRead(maxBytes))
	if err != nil {
		return SandboxFile{}, err
	}
	return SandboxFile{Path: member, Size: size, Data: base64.StdEncoding.EncodeToString(body), Truncated: int64(len(body)) < size, Mime: sniff(member, body)}, nil
}
