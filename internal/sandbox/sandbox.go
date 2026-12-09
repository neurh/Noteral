// Package sandbox keeps one scratch folder per assistant chat and the file
// commands the assistant runs on it.
//
// Nothing here starts an operating-system process: a real shell cannot be held
// inside a folder without containers, so every command is implemented in Go
// and every path goes through an os.Root opened on the chat's folder. os.Root
// refuses absolute paths, ".." escapes and symlinks that lead outside, so the
// confinement holds on Linux, macOS and Windows alike.
package sandbox

import (
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

// Limits for one chat's folder. They are variables so tests can lower them.
// MaxTotalBytes 0 means the folder has no size limit (only the disk's).
// MaxFileBytes stays because a file is read into memory in one piece.
var (
	MaxFileBytes  int64 = 100 << 20
	MaxTotalBytes int64 = 0
	MaxEntries          = 10000
)

var chatIDRe = regexp.MustCompile(`^[A-Za-z0-9_-]{6,64}$`)

// Manager owns the folder that holds every chat's sandbox.
type Manager struct {
	dir string
}

// New returns a manager for sandboxes under dir (created on first use).
func New(dir string) *Manager { return &Manager{dir: dir} }

// Dir is the folder holding every chat's sandbox.
func (m *Manager) Dir() string { return m.dir }

var (
	locksMu sync.Mutex
	locks   = map[string]*sync.Mutex{}
)

func lockFor(dir string) *sync.Mutex {
	locksMu.Lock()
	defer locksMu.Unlock()
	l := locks[dir]
	if l == nil {
		l = &sync.Mutex{}
		locks[dir] = l
	}
	return l
}

// Box is one chat's folder.
type Box struct {
	dir string
}

// Path returns the chat's folder without creating it.
func (m *Manager) Path(chatID string) (string, error) {
	if !chatIDRe.MatchString(chatID) {
		return "", errors.New("invalid chat id")
	}
	return filepath.Join(m.dir, chatID), nil
}

// Box returns the chat's folder, creating it when create is true.
func (m *Manager) Box(chatID string, create bool) (*Box, error) {
	dir, err := m.Path(chatID)
	if err != nil {
		return nil, err
	}
	if create {
		if err := os.MkdirAll(dir, 0o700); err != nil {
			return nil, err
		}
	}
	return &Box{dir: dir}, nil
}

// Delete removes the chat's folder and everything in it.
func (m *Manager) Delete(chatID string) error {
	dir, err := m.Path(chatID)
	if err != nil {
		return err
	}
	l := lockFor(dir)
	l.Lock()
	defer l.Unlock()
	return os.RemoveAll(dir)
}

// Dir is the box's folder on disk.
func (b *Box) Dir() string { return b.dir }

func (b *Box) exists() bool {
	st, err := os.Stat(b.dir)
	return err == nil && st.IsDir()
}

func (b *Box) open() (*os.Root, error) {
	if err := os.MkdirAll(b.dir, 0o700); err != nil {
		return nil, err
	}
	return os.OpenRoot(b.dir)
}

// Clean turns a path the model or the user wrote into a slash path relative to
// the box ("" is the box itself). cwd is the box-relative folder it is
// relative to.
func Clean(cwd, p string) (string, error) {
	if strings.ContainsRune(p, 0) {
		return "", errors.New("path contains a NUL byte")
	}
	p = strings.ReplaceAll(p, "\\", "/")
	if strings.HasPrefix(p, "/") || filepath.VolumeName(p) != "" || (len(p) > 1 && p[1] == ':') {
		return "", fmt.Errorf("%q is an absolute path; paths are relative to the sandbox folder (for example \"data/report.csv\")", p)
	}
	if p == "~" || strings.HasPrefix(p, "~/") {
		p = strings.TrimPrefix(strings.TrimPrefix(p, "~"), "/")
		cwd = ""
	}
	full := path.Clean(path.Join(cwd, p))
	if full == ".." || strings.HasPrefix(full, "../") {
		return "", fmt.Errorf("%q is outside the sandbox folder", p)
	}
	if full == "." {
		return "", nil
	}
	return full, nil
}

func osName(rel string) string {
	if rel == "" {
		return "."
	}
	return filepath.FromSlash(rel)
}

// Entry describes one file or folder in a box.
type Entry struct {
	Path    string `json:"path"`
	Name    string `json:"name"`
	Size    int64  `json:"size"`
	Dir     bool   `json:"dir"`
	ModTime int64  `json:"modTime"`
}

// Usage is how much of the quota a box uses.
type Usage struct {
	Files      int   `json:"files"`
	Bytes      int64 `json:"bytes"`
	LimitBytes int64 `json:"limitBytes"`
	LimitFiles int   `json:"limitFiles"`
	FileLimit  int64 `json:"fileLimit"`
}

func entryOf(rel string, info fs.FileInfo) Entry {
	e := Entry{Path: rel, Name: path.Base(rel), Dir: info.IsDir(), ModTime: info.ModTime().UnixMilli()}
	if !e.Dir {
		e.Size = info.Size()
	}
	return e
}

// walk lists everything under rel (not following symlinks), sorted by path.
func walk(root *os.Root, rel string, limit int) ([]Entry, error) {
	var out []Entry
	err := fs.WalkDir(root.FS(), osSlash(rel), func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			if p == osSlash(rel) {
				return err
			}
			return nil
		}
		if p == osSlash(rel) && d.IsDir() {
			return nil
		}
		if d.Type()&fs.ModeSymlink != 0 {
			return nil
		}
		if d.IsDir() && isShellDir(p) {
			return fs.SkipDir
		}
		info, err := d.Info()
		if err != nil {
			return nil
		}
		out = append(out, entryOf(p, info))
		if limit > 0 && len(out) >= limit {
			return fs.SkipAll
		}
		return nil
	})
	sort.Slice(out, func(i, j int) bool { return out[i].Path < out[j].Path })
	return out, err
}

// isShellDir reports whether p (relative to the box) is the system shell's
// home or temp folder, which listings, usage and zips leave out.
func isShellDir(p string) bool { return p == HomeDirName || p == TmpDirName }

func osSlash(rel string) string {
	if rel == "" {
		return "."
	}
	return rel
}

func usageOf(root *os.Root) (Usage, error) {
	u := Usage{LimitBytes: MaxTotalBytes, LimitFiles: MaxEntries, FileLimit: MaxFileBytes}
	err := fs.WalkDir(root.FS(), ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil || p == "." {
			return nil
		}
		if d.IsDir() && isShellDir(p) {
			return fs.SkipDir
		}
		u.Files++
		if d.Type().IsRegular() {
			if info, err := d.Info(); err == nil {
				u.Bytes += info.Size()
			}
		}
		return nil
	})
	return u, err
}

// List returns every entry in the box (up to MaxEntries) and its usage.
func (b *Box) List() ([]Entry, Usage, error) {
	u := Usage{LimitBytes: MaxTotalBytes, LimitFiles: MaxEntries, FileLimit: MaxFileBytes}
	if !b.exists() {
		return []Entry{}, u, nil
	}
	l := lockFor(b.dir)
	l.Lock()
	defer l.Unlock()
	root, err := b.open()
	if err != nil {
		return nil, u, err
	}
	defer root.Close()
	entries, err := walk(root, "", MaxEntries)
	if err != nil {
		return nil, u, err
	}
	u, _ = usageOf(root)
	if entries == nil {
		entries = []Entry{}
	}
	return entries, u, nil
}

// Stat describes one path in the box.
func (b *Box) Stat(p string) (Entry, error) {
	rel, err := Clean("", p)
	if err != nil {
		return Entry{}, err
	}
	if !b.exists() {
		return Entry{}, fmt.Errorf("%s: no such file in the sandbox", p)
	}
	root, err := b.open()
	if err != nil {
		return Entry{}, err
	}
	defer root.Close()
	info, err := root.Stat(osName(rel))
	if err != nil {
		return Entry{}, friendly(p, err)
	}
	return entryOf(rel, info), nil
}

// ReadFile returns up to max bytes of a file and its full size.
func (b *Box) ReadFile(p string, max int64) ([]byte, int64, error) {
	rel, err := Clean("", p)
	if err != nil {
		return nil, 0, err
	}
	if !b.exists() {
		return nil, 0, fmt.Errorf("%s: no such file in the sandbox", p)
	}
	root, err := b.open()
	if err != nil {
		return nil, 0, err
	}
	defer root.Close()
	f, err := root.Open(osName(rel))
	if err != nil {
		return nil, 0, friendly(p, err)
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return nil, 0, err
	}
	if info.IsDir() {
		return nil, 0, fmt.Errorf("%s is a folder", p)
	}
	if max <= 0 || max > info.Size() {
		max = info.Size()
	}
	buf := make([]byte, max)
	n, err := io.ReadFull(f, buf)
	if err != nil && !errors.Is(err, io.ErrUnexpectedEOF) && !errors.Is(err, io.EOF) {
		return nil, 0, err
	}
	return buf[:n], info.Size(), nil
}

// WriteFile stores data at p, creating parent folders, within the quotas.
func (b *Box) WriteFile(p string, data []byte) (string, error) {
	rel, err := Clean("", p)
	if err != nil {
		return "", err
	}
	if rel == "" {
		return "", errors.New("a file name is required")
	}
	l := lockFor(b.dir)
	l.Lock()
	defer l.Unlock()
	root, err := b.open()
	if err != nil {
		return "", err
	}
	defer root.Close()
	q, err := newQuota(root)
	if err != nil {
		return "", err
	}
	if err := q.write(root, rel, data); err != nil {
		return "", err
	}
	return rel, nil
}

// UniqueName returns rel, or rel with " (2)", " (3)" … before the extension
// when it is taken.
func (b *Box) UniqueName(rel string) string {
	root, err := b.open()
	if err != nil {
		return rel
	}
	defer root.Close()
	return uniqueIn(root, rel)
}

func uniqueIn(root *os.Root, rel string) string {
	if _, err := root.Lstat(osName(rel)); err != nil {
		return rel
	}
	dir, base := path.Split(rel)
	ext := path.Ext(base)
	stem := strings.TrimSuffix(base, ext)
	for i := 2; i < 1000; i++ {
		cand := fmt.Sprintf("%s%s (%d)%s", dir, stem, i, ext)
		if _, err := root.Lstat(osName(cand)); err != nil {
			return cand
		}
	}
	return rel
}

// Remove deletes a path (folders recursively).
func (b *Box) Remove(p string) error {
	rel, err := Clean("", p)
	if err != nil {
		return err
	}
	if rel == "" {
		return errors.New("refusing to remove the sandbox folder itself; use Clear")
	}
	if !b.exists() {
		return nil
	}
	l := lockFor(b.dir)
	l.Lock()
	defer l.Unlock()
	root, err := b.open()
	if err != nil {
		return err
	}
	defer root.Close()
	return root.RemoveAll(osName(rel))
}

// Clear empties the box.
func (b *Box) Clear() error {
	l := lockFor(b.dir)
	l.Lock()
	defer l.Unlock()
	return os.RemoveAll(b.dir)
}

// quota tracks what a run may still write.
type quota struct {
	bytes int64
	files int
}

func newQuota(root *os.Root) (*quota, error) {
	u, err := usageOf(root)
	if err != nil {
		return nil, err
	}
	return &quota{bytes: u.Bytes, files: u.Files}, nil
}

func (q *quota) check(add int64, newFiles int) error {
	if add > MaxFileBytes {
		return fmt.Errorf("file is %s, over the %s limit for one sandbox file", human(add), human(MaxFileBytes))
	}
	if MaxTotalBytes > 0 && q.bytes+add > MaxTotalBytes {
		return fmt.Errorf("sandbox is full: %s used of %s; remove files (rm) or ask the user to clear the chat's files", human(q.bytes), human(MaxTotalBytes))
	}
	if q.files+newFiles > MaxEntries {
		return fmt.Errorf("sandbox holds %d files and folders, the limit is %d; remove some first", q.files, MaxEntries)
	}
	return nil
}

// write stores data at rel (creating parents), accounting for the old size.
func (q *quota) write(root *os.Root, rel string, data []byte) error {
	var old int64
	isNew := 1
	if info, err := root.Lstat(osName(rel)); err == nil {
		if info.IsDir() {
			return fmt.Errorf("%s is a folder", rel)
		}
		old = info.Size()
		isNew = 0
	}
	if err := q.check(int64(len(data))-old, isNew); err != nil {
		return err
	}
	if int64(len(data)) > MaxFileBytes {
		return fmt.Errorf("file is %s, over the %s limit for one sandbox file", human(int64(len(data))), human(MaxFileBytes))
	}
	if err := q.mkdirAll(root, path.Dir(rel)); err != nil {
		return err
	}
	if err := root.WriteFile(osName(rel), data, 0o600); err != nil {
		return friendly(rel, err)
	}
	q.bytes += int64(len(data)) - old
	q.files += isNew
	return nil
}

func (q *quota) mkdirAll(root *os.Root, rel string) error {
	if rel == "." || rel == "" {
		return nil
	}
	parts := strings.Split(rel, "/")
	for i := range parts {
		sub := strings.Join(parts[:i+1], "/")
		info, err := root.Lstat(osName(sub))
		if err == nil {
			if !info.IsDir() {
				return fmt.Errorf("%s is a file, not a folder", sub)
			}
			continue
		}
		if err := q.check(0, 1); err != nil {
			return err
		}
		if err := root.Mkdir(osName(sub), 0o700); err != nil && !errors.Is(err, fs.ErrExist) {
			return friendly(sub, err)
		}
		q.files++
	}
	return nil
}

func friendly(p string, err error) error {
	switch {
	case errors.Is(err, fs.ErrNotExist):
		return fmt.Errorf("%s: no such file or folder in the sandbox", p)
	case errors.Is(err, fs.ErrExist):
		return fmt.Errorf("%s already exists", p)
	case errors.Is(err, fs.ErrPermission):
		return fmt.Errorf("%s: permission denied", p)
	}
	var pe *fs.PathError
	if errors.As(err, &pe) && strings.Contains(pe.Err.Error(), "escapes") {
		return fmt.Errorf("%s leads outside the sandbox folder", p)
	}
	if strings.Contains(err.Error(), "path escapes") {
		return fmt.Errorf("%s leads outside the sandbox folder", p)
	}
	return err
}

func human(n int64) string {
	switch {
	case n >= 1<<30:
		return fmt.Sprintf("%.1f GB", float64(n)/(1<<30))
	case n >= 1<<20:
		return fmt.Sprintf("%.1f MB", float64(n)/(1<<20))
	case n >= 1<<10:
		return fmt.Sprintf("%.1f KB", float64(n)/(1<<10))
	}
	return fmt.Sprintf("%d B", n)
}

func modTime(info fs.FileInfo) string {
	t := info.ModTime()
	if time.Since(t) > 180*24*time.Hour {
		return t.Format("Jan _2  2006")
	}
	return t.Format("Jan _2 15:04")
}
