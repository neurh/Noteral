package sandbox

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"compress/gzip"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
	"strings"
	"time"
)

// ArchiveEntry is one member of a zip or tar archive.
type ArchiveEntry struct {
	Name    string `json:"name"`
	Size    int64  `json:"size"`
	Dir     bool   `json:"dir"`
	ModTime int64  `json:"modTime"`
	// Link is set for symlinks and hard links, which are listed but never extracted.
	Link string `json:"link,omitempty"`
}

// MaxArchiveEntries caps how many members are listed or extracted.
var MaxArchiveEntries = 20000

// ArchiveKind tells which archive format data holds, from its name and magic bytes.
func ArchiveKind(name string, head []byte) string {
	lower := strings.ToLower(name)
	switch {
	case bytes.HasPrefix(head, []byte("PK\x03\x04")) || bytes.HasPrefix(head, []byte("PK\x05\x06")):
		return "zip"
	case bytes.HasPrefix(head, []byte{0x1f, 0x8b}):
		if strings.HasSuffix(lower, ".tar.gz") || strings.HasSuffix(lower, ".tgz") {
			return "tgz"
		}
		return "gz"
	case len(head) > 262 && string(head[257:262]) == "ustar":
		return "tar"
	case strings.HasSuffix(lower, ".tar"):
		return "tar"
	}
	return ""
}

// ListArchive lists the members of a zip, tar or tar.gz held in data.
func ListArchive(name string, data []byte) ([]ArchiveEntry, error) {
	switch ArchiveKind(name, data) {
	case "zip":
		zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
		if err != nil {
			return nil, fmt.Errorf("%s: not a readable zip archive: %v", name, err)
		}
		out := []ArchiveEntry{}
		for _, f := range zr.File {
			if len(out) >= MaxArchiveEntries {
				break
			}
			e := ArchiveEntry{Name: f.Name, Size: int64(f.UncompressedSize64), Dir: f.FileInfo().IsDir(), ModTime: f.Modified.UnixMilli()}
			if f.Mode()&fs.ModeSymlink != 0 {
				e.Link = "symlink"
			}
			out = append(out, e)
		}
		return out, nil
	case "tar", "tgz":
		tr, err := tarReader(name, data)
		if err != nil {
			return nil, err
		}
		out := []ArchiveEntry{}
		for len(out) < MaxArchiveEntries {
			h, err := tr.Next()
			if errors.Is(err, io.EOF) {
				break
			}
			if err != nil {
				return out, fmt.Errorf("%s: %v", name, err)
			}
			e := ArchiveEntry{Name: h.Name, Size: h.Size, Dir: h.Typeflag == tar.TypeDir, ModTime: h.ModTime.UnixMilli()}
			if h.Typeflag == tar.TypeSymlink || h.Typeflag == tar.TypeLink {
				e.Link, e.Size = h.Linkname, 0
			}
			out = append(out, e)
		}
		return out, nil
	case "gz":
		inner := strings.TrimSuffix(path.Base(name), path.Ext(name))
		gr, err := gzip.NewReader(bytes.NewReader(data))
		if err != nil {
			return nil, fmt.Errorf("%s: %v", name, err)
		}
		n, _ := io.Copy(io.Discard, io.LimitReader(gr, MaxFileBytes+1))
		if gr.Name != "" {
			inner = gr.Name
		}
		return []ArchiveEntry{{Name: inner, Size: n, ModTime: gr.ModTime.UnixMilli()}}, nil
	}
	return nil, fmt.Errorf("%s is not a zip, tar, tar.gz or gz archive", name)
}

func tarReader(name string, data []byte) (*tar.Reader, error) {
	var r io.Reader = bytes.NewReader(data)
	if bytes.HasPrefix(data, []byte{0x1f, 0x8b}) {
		gr, err := gzip.NewReader(r)
		if err != nil {
			return nil, fmt.Errorf("%s: %v", name, err)
		}
		r = gr
	}
	return tar.NewReader(r), nil
}

// ReadArchiveEntry returns up to max bytes of one member, and its full size.
func ReadArchiveEntry(name string, data []byte, member string, max int64) ([]byte, int64, error) {
	if max <= 0 {
		max = MaxFileBytes
	}
	switch ArchiveKind(name, data) {
	case "zip":
		zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
		if err != nil {
			return nil, 0, err
		}
		for _, f := range zr.File {
			if f.Name != member || f.FileInfo().IsDir() {
				continue
			}
			rc, err := f.Open()
			if err != nil {
				return nil, 0, err
			}
			defer rc.Close()
			b, err := io.ReadAll(io.LimitReader(rc, max))
			return b, int64(f.UncompressedSize64), err
		}
	case "tar", "tgz":
		tr, err := tarReader(name, data)
		if err != nil {
			return nil, 0, err
		}
		for {
			h, err := tr.Next()
			if err != nil {
				break
			}
			if h.Name == member && h.Typeflag == tar.TypeReg {
				b, err := io.ReadAll(io.LimitReader(tr, max))
				return b, h.Size, err
			}
		}
	case "gz":
		gr, err := gzip.NewReader(bytes.NewReader(data))
		if err != nil {
			return nil, 0, err
		}
		b, err := io.ReadAll(io.LimitReader(gr, max))
		return b, int64(len(b)), err
	}
	return nil, 0, fmt.Errorf("%s has no file %q", name, member)
}

// memberPath is where an archive member lands inside dest, or an error for
// names that would escape it (zip-slip) or are absolute.
func memberPath(dest, name string) (string, error) {
	clean := strings.ReplaceAll(name, "\\", "/")
	if strings.HasPrefix(clean, "/") || (len(clean) > 1 && clean[1] == ':') {
		return "", fmt.Errorf("%q has an absolute path", name)
	}
	for _, part := range strings.Split(clean, "/") {
		if part == ".." {
			return "", fmt.Errorf("%q points outside the archive folder", name)
		}
	}
	return Clean(dest, clean)
}

// extracted reports what an extraction did.
type extracted struct {
	files, dirs int
	bytes       int64
	skipped     []string
	written     []string
}

// extract unpacks data into dest inside root, refusing escapes, never creating
// links, and honouring the quotas. overwrite controls existing files.
func extract(root *os.Root, q *quota, name string, data []byte, dest string, overwrite bool) (*extracted, error) {
	res := &extracted{}
	put := func(member string, dir bool, size int64, open func() (io.Reader, error)) error {
		rel, err := memberPath(dest, member)
		if err != nil {
			res.skipped = append(res.skipped, member+" (unsafe path)")
			return nil
		}
		if rel == "" || rel == dest {
			return nil
		}
		if dir {
			if err := q.mkdirAll(root, rel); err != nil {
				return err
			}
			res.dirs++
			return nil
		}
		if !overwrite {
			if _, err := root.Lstat(osName(rel)); err == nil {
				res.skipped = append(res.skipped, rel+" (exists; use -o to overwrite)")
				return nil
			}
		}
		if size > MaxFileBytes {
			return fmt.Errorf("%s is %s, over the %s limit for one sandbox file", member, human(size), human(MaxFileBytes))
		}
		r, err := open()
		if err != nil {
			return err
		}
		// Read one byte past the limit so a lying header can't sneak a bomb in.
		b, err := io.ReadAll(io.LimitReader(r, MaxFileBytes+1))
		if err != nil {
			return fmt.Errorf("%s: %v", member, err)
		}
		if int64(len(b)) > MaxFileBytes {
			return fmt.Errorf("%s unpacks to more than %s, the limit for one sandbox file", member, human(MaxFileBytes))
		}
		if err := q.write(root, rel, b); err != nil {
			return err
		}
		res.files++
		res.bytes += int64(len(b))
		res.written = append(res.written, rel)
		return nil
	}
	count := 0
	switch ArchiveKind(name, data) {
	case "zip":
		zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
		if err != nil {
			return res, fmt.Errorf("%s: not a readable zip archive: %v", name, err)
		}
		for _, f := range zr.File {
			if count++; count > MaxArchiveEntries {
				return res, fmt.Errorf("%s has more than %d entries", name, MaxArchiveEntries)
			}
			mode := f.Mode()
			if mode&fs.ModeSymlink != 0 || (!mode.IsRegular() && !mode.IsDir()) {
				res.skipped = append(res.skipped, f.Name+" (link or special file)")
				continue
			}
			f := f
			if err := put(f.Name, f.FileInfo().IsDir(), int64(f.UncompressedSize64), func() (io.Reader, error) { return f.Open() }); err != nil {
				return res, err
			}
		}
	case "tar", "tgz":
		tr, err := tarReader(name, data)
		if err != nil {
			return res, err
		}
		for {
			h, err := tr.Next()
			if errors.Is(err, io.EOF) {
				break
			}
			if err != nil {
				return res, fmt.Errorf("%s: %v", name, err)
			}
			if count++; count > MaxArchiveEntries {
				return res, fmt.Errorf("%s has more than %d entries", name, MaxArchiveEntries)
			}
			switch h.Typeflag {
			case tar.TypeDir:
				if err := put(h.Name, true, 0, nil); err != nil {
					return res, err
				}
			case tar.TypeReg, tar.TypeRegA:
				if err := put(h.Name, false, h.Size, func() (io.Reader, error) { return tr, nil }); err != nil {
					return res, err
				}
			case tar.TypeXGlobalHeader, tar.TypeXHeader:
			default:
				res.skipped = append(res.skipped, h.Name+" (link or special file)")
			}
		}
	case "gz":
		gr, err := gzip.NewReader(bytes.NewReader(data))
		if err != nil {
			return res, fmt.Errorf("%s: %v", name, err)
		}
		inner := strings.TrimSuffix(path.Base(name), path.Ext(name))
		if err := put(inner, false, 0, func() (io.Reader, error) { return gr, nil }); err != nil {
			return res, err
		}
	default:
		return res, fmt.Errorf("%s is not a zip, tar, tar.gz or gz archive", name)
	}
	return res, nil
}

// packEntry is a file to put into a new archive.
type packEntry struct {
	name string
	data []byte
	dir  bool
	mod  time.Time
}

// collect gathers files under each rel path for packing, named relative to base.
func collect(root *os.Root, rels []string, base string) ([]packEntry, error) {
	var out []packEntry
	var total int64
	for _, rel := range rels {
		info, err := root.Lstat(osName(rel))
		if err != nil {
			return nil, friendly(rel, err)
		}
		if !info.IsDir() {
			b, err := root.ReadFile(osName(rel))
			if err != nil {
				return nil, friendly(rel, err)
			}
			total += int64(len(b))
			out = append(out, packEntry{name: relTo(base, rel), data: b, mod: info.ModTime()})
			continue
		}
		entries, err := walk(root, rel, 0)
		if err != nil {
			return nil, friendly(rel, err)
		}
		out = append(out, packEntry{name: relTo(base, rel) + "/", dir: true, mod: info.ModTime()})
		for _, e := range entries {
			if e.Dir {
				out = append(out, packEntry{name: relTo(base, e.Path) + "/", dir: true, mod: time.UnixMilli(e.ModTime)})
				continue
			}
			b, err := root.ReadFile(osName(e.Path))
			if err != nil {
				return nil, friendly(e.Path, err)
			}
			total += int64(len(b))
			if total > MaxFileBytes*4 {
				return nil, fmt.Errorf("too much to pack at once (over %s)", human(MaxFileBytes*4))
			}
			out = append(out, packEntry{name: relTo(base, e.Path), data: b, mod: time.UnixMilli(e.ModTime)})
		}
	}
	return out, nil
}

func relTo(base, rel string) string {
	if base == "" {
		return rel
	}
	if rel == base {
		return path.Base(rel)
	}
	return strings.TrimPrefix(rel, base+"/")
}

// ZipBytes builds a zip from named files.
func ZipBytes(files []NamedFile) ([]byte, error) {
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	seen := map[string]int{}
	for _, f := range files {
		name := strings.TrimLeft(strings.ReplaceAll(f.Name, "\\", "/"), "/")
		if name == "" {
			name = "file"
		}
		if n := seen[name]; n > 0 {
			ext := path.Ext(name)
			name = fmt.Sprintf("%s (%d)%s", strings.TrimSuffix(name, ext), n+1, ext)
		}
		seen[name]++
		w, err := zw.CreateHeader(&zip.FileHeader{Name: name, Method: zip.Deflate, Modified: time.Now()})
		if err != nil {
			return nil, err
		}
		if _, err := w.Write(f.Data); err != nil {
			return nil, err
		}
	}
	if err := zw.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// NamedFile is a file held in memory.
type NamedFile struct {
	Name string
	Data []byte
}

func packZip(entries []packEntry) ([]byte, error) {
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for _, e := range entries {
		h := &zip.FileHeader{Name: e.name, Method: zip.Deflate, Modified: e.mod}
		if e.dir {
			h.Method = zip.Store
		}
		w, err := zw.CreateHeader(h)
		if err != nil {
			return nil, err
		}
		if !e.dir {
			if _, err := w.Write(e.data); err != nil {
				return nil, err
			}
		}
	}
	if err := zw.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

func packTar(entries []packEntry, gz bool) ([]byte, error) {
	var buf bytes.Buffer
	var w io.Writer = &buf
	var gw *gzip.Writer
	if gz {
		gw = gzip.NewWriter(&buf)
		w = gw
	}
	tw := tar.NewWriter(w)
	for _, e := range entries {
		h := &tar.Header{Name: e.name, Mode: 0o644, ModTime: e.mod, Size: int64(len(e.data)), Typeflag: tar.TypeReg, Format: tar.FormatPAX}
		if e.dir {
			h.Typeflag, h.Mode, h.Size = tar.TypeDir, 0o755, 0
		}
		if err := tw.WriteHeader(h); err != nil {
			return nil, err
		}
		if !e.dir {
			if _, err := tw.Write(e.data); err != nil {
				return nil, err
			}
		}
	}
	if err := tw.Close(); err != nil {
		return nil, err
	}
	if gw != nil {
		if err := gw.Close(); err != nil {
			return nil, err
		}
	}
	return buf.Bytes(), nil
}

// ZipFolder packs a folder of the box (rel "" is the whole box) into a zip,
// with paths relative to that folder.
func (b *Box) ZipFolder(rel string) ([]byte, error) {
	rel, err := Clean("", rel)
	if err != nil {
		return nil, err
	}
	l := lockFor(b.dir)
	l.Lock()
	defer l.Unlock()
	root, err := b.open()
	if err != nil {
		return nil, err
	}
	defer root.Close()
	entries, err := walk(root, rel, 0)
	if err != nil {
		return nil, friendly(rel, err)
	}
	var rels []string
	for _, e := range entries {
		if path.Dir(e.Path) == osSlash(rel) || (rel == "" && !strings.Contains(e.Path, "/")) {
			rels = append(rels, e.Path)
		}
	}
	packed, err := collect(root, rels, rel)
	if err != nil {
		return nil, err
	}
	return packZip(packed)
}
