package store

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"noteral/internal/blocknote"
)

// MarkdownExportPrefix starts the name of every folder ExportWorkspaceMarkdown writes.
const MarkdownExportPrefix = "Noteral export"

// MarkdownExport describes a finished workspace export.
type MarkdownExport struct {
	Path        string `json:"path"`
	Pages       int    `json:"pages"`
	Attachments int    `json:"attachments"`
	// Missing counts attachments the pages refer to that were not on disk.
	Missing int `json:"missing"`
}

// exportNode is one page and where it lands in the export.
type exportNode struct {
	meta     PageMeta
	children []*exportNode
	dir      string // folder holding the page's file (relative to the export root, slash-separated)
	file     string // the page's .md file, "" for plain folders
}

// ExportWorkspaceMarkdown writes every page of a workspace as Markdown into a
// new folder inside parent: one .md file per page, nested folders mirroring the
// sidebar (a page with sub-pages becomes Name/Name.md, the folder-note layout
// Obsidian and the importer understand), links between pages as relative
// links, attachments copied into attachments/, and page properties as front
// matter. The folder is assembled under a temporary name and renamed when
// complete, so an interrupted export never looks finished. Nothing in the
// library is modified.
func (s *Store) ExportWorkspaceMarkdown(workspaceID, parent string) (MarkdownExport, error) {
	parent = strings.TrimSpace(parent)
	if parent == "" || !filepath.IsAbs(parent) {
		return MarkdownExport{}, errors.New("choose a folder for the export")
	}
	parent = filepath.Clean(parent)
	if st, err := os.Stat(parent); err != nil || !st.IsDir() {
		return MarkdownExport{}, fmt.Errorf("that folder is not available")
	}
	if within(resolveLinks(parent), resolveLinks(s.info.Root)) {
		return MarkdownExport{}, errors.New("choose a folder outside the Noteral library")
	}
	name := "Workspace"
	if list, err := s.ListWorkspaces(); err == nil {
		for _, w := range list {
			if w.ID == workspaceID {
				name = w.Name
			}
		}
	}
	pages, err := s.ListPages(workspaceID)
	if err != nil {
		return MarkdownExport{}, err
	}
	roots := exportLayout(pages)

	tmp, err := os.MkdirTemp(parent, ".noteral-export-")
	if err != nil {
		return MarkdownExport{}, fmt.Errorf("cannot write to that folder: %w", err)
	}
	done := false
	defer func() {
		if !done {
			_ = os.RemoveAll(tmp)
		}
	}()

	w := &markdownWriter{
		store:     s,
		workspace: workspaceID,
		root:      tmp,
		byID:      map[string]*exportNode{},
		titles:    map[string]string{},
		assets:    map[string]string{},
		usedNames: map[string]bool{},
	}
	var index func([]*exportNode)
	index = func(nodes []*exportNode) {
		for _, n := range nodes {
			w.byID[n.meta.ID] = n
			w.titles[n.meta.ID] = n.meta.Title
			index(n.children)
		}
	}
	index(roots)

	var write func([]*exportNode, *exportNode) error
	write = func(nodes []*exportNode, parentNode *exportNode) error {
		for _, n := range nodes {
			if err := w.writePage(n, parentNode); err != nil {
				return fmt.Errorf("export %q: %w", displayTitle(n.meta.Title), err)
			}
			if err := write(n.children, n); err != nil {
				return err
			}
		}
		return nil
	}
	if err := write(roots, nil); err != nil {
		return MarkdownExport{}, err
	}

	final := uniqueDir(filepath.Join(parent, MarkdownExportPrefix+" "+safeFileName(name, "Workspace")+" "+time.Now().Format("2006-01-02")))
	if err := os.Rename(tmp, final); err != nil {
		return MarkdownExport{}, err
	}
	done = true
	return MarkdownExport{Path: final, Pages: w.pages, Attachments: w.copied, Missing: w.missing}, nil
}

// exportLayout builds the page tree and gives every page a unique file path.
func exportLayout(pages []PageMeta) []*exportNode {
	nodes := make(map[string]*exportNode, len(pages))
	for _, p := range pages {
		nodes[p.ID] = &exportNode{meta: p}
	}
	var roots []*exportNode
	for _, p := range pages {
		n := nodes[p.ID]
		if parent, ok := nodes[p.ParentID]; ok && p.ParentID != p.ID {
			parent.children = append(parent.children, n)
		} else {
			roots = append(roots, n)
		}
	}
	// A cycle in parent ids would leave pages unreachable from any root; lift
	// them to the top level so nothing is silently left out.
	seen := map[string]bool{}
	var mark func(*exportNode)
	mark = func(n *exportNode) {
		if seen[n.meta.ID] {
			return
		}
		seen[n.meta.ID] = true
		for _, c := range n.children {
			mark(c)
		}
	}
	for _, r := range roots {
		mark(r)
	}
	for _, p := range pages {
		if !seen[p.ID] {
			n := nodes[p.ID]
			if parent, ok := nodes[p.ParentID]; ok {
				parent.children = removeNode(parent.children, n)
			}
			roots = append(roots, n)
			mark(n)
		}
	}

	var place func([]*exportNode, string, string)
	place = func(list []*exportNode, dir, reserved string) {
		sort.SliceStable(list, func(i, j int) bool { return list[i].meta.Position < list[j].meta.Position })
		used := map[string]bool{}
		if dir == "" {
			used["attachments"] = true
		}
		if reserved != "" {
			// A folder note's own name is taken inside its folder.
			used[strings.ToLower(reserved)] = true
		}
		for _, n := range list {
			base := uniqueName(safeFileName(n.meta.Title, defaultExportName(n.meta.Kind)), used)
			switch {
			case n.meta.Kind == KindFolder:
				n.dir = path.Join(dir, base)
				place(n.children, n.dir, "")
			case len(n.children) > 0:
				n.dir = path.Join(dir, base)
				n.file = path.Join(n.dir, base+".md")
				place(n.children, n.dir, base)
			default:
				n.dir = dir
				n.file = path.Join(dir, base+".md")
			}
		}
	}
	place(roots, "", "")
	return roots
}

func removeNode(list []*exportNode, n *exportNode) []*exportNode {
	out := list[:0]
	for _, c := range list {
		if c != n {
			out = append(out, c)
		}
	}
	return out
}

func defaultExportName(kind string) string {
	switch kind {
	case KindFolder:
		return "Untitled folder"
	case KindDatabase:
		return "Untitled collection"
	}
	return "Untitled"
}

func displayTitle(title string) string {
	if strings.TrimSpace(title) == "" {
		return "Untitled"
	}
	return title
}

var (
	windowsReserved = map[string]bool{"con": true, "prn": true, "aux": true, "nul": true}
	windowsDevice   = regexp.MustCompile(`^(com|lpt)[0-9]$`)
)

// safeFileName turns a page title into a file name that works on Windows,
// macOS and Linux: no path separators or reserved characters, no trailing dots
// or spaces, no reserved device names, at most 100 characters.
func safeFileName(title, fallback string) string {
	var b strings.Builder
	for _, r := range strings.TrimSpace(title) {
		switch {
		case r < 0x20 || r == 0x7f:
			continue
		case strings.ContainsRune(`/\:*?"<>|#^[]`, r):
			b.WriteRune(' ')
		case unicode.IsSpace(r):
			b.WriteRune(' ')
		default:
			b.WriteRune(r)
		}
	}
	name := strings.Join(strings.Fields(b.String()), " ")
	for utf8.RuneCountInString(name) > 100 {
		_, size := utf8.DecodeLastRuneInString(name)
		name = name[:len(name)-size]
	}
	name = strings.TrimRight(name, ". ")
	name = strings.TrimLeft(name, ".")
	lower := strings.ToLower(name)
	if stem, _, _ := strings.Cut(lower, "."); windowsReserved[stem] || windowsDevice.MatchString(stem) {
		name = "_" + name
	}
	if name == "" {
		return fallback
	}
	return name
}

// uniqueName returns name, or "name (2)", "name (3)"… so siblings never
// collide, comparing case-insensitively like Windows and macOS do.
func uniqueName(name string, used map[string]bool) string {
	candidate := name
	for i := 2; used[strings.ToLower(candidate)]; i++ {
		candidate = fmt.Sprintf("%s (%d)", name, i)
	}
	used[strings.ToLower(candidate)] = true
	return candidate
}

type markdownWriter struct {
	store     *Store
	workspace string
	root      string
	byID      map[string]*exportNode
	titles    map[string]string
	assets    map[string]string // stored asset path → path in the export
	usedNames map[string]bool   // file names taken in attachments/
	pages     int
	copied    int
	missing   int
}

func (w *markdownWriter) writePage(n *exportNode, parent *exportNode) error {
	if n.dir != "" {
		if err := os.MkdirAll(filepath.Join(w.root, filepath.FromSlash(n.dir)), 0o755); err != nil {
			return err
		}
	}
	if n.file == "" {
		return nil
	}
	var body string
	switch n.meta.Kind {
	case KindDatabase:
		rows := make([]PageMeta, 0, len(n.children))
		for _, c := range n.children {
			rows = append(rows, c.meta)
		}
		body = databaseMarkdown(n.meta.Title, n.meta.Data, rows, w.titles)
	default:
		doc, err := w.store.LoadPageForExport(w.workspace, n.meta.ID)
		if err != nil {
			return err
		}
		fromDir := path.Dir(n.file)
		body, err = blocknote.RenderMarkdown(doc.DocJSON, blocknote.RenderOptions{
			Title: n.meta.Title,
			ResolvePageTitle: func(id string) string {
				if t, ok := w.titles[id]; ok {
					return t
				}
				return "Missing page"
			},
			PageHref: func(id string) string {
				target, ok := w.byID[id]
				if !ok {
					return ""
				}
				dest := target.file
				if dest == "" {
					dest = target.dir
				}
				return relativeHref(fromDir, dest)
			},
			AssetURL: func(ref string) string {
				dest, ok := w.copyAsset(ref)
				if !ok {
					return ref
				}
				return relativeHref(fromDir, dest)
			},
		})
		if err != nil {
			return err
		}
	}
	front := pageFrontMatter(n.meta, parent, func(ref string) string {
		dest, ok := w.copyAsset(ref)
		if !ok {
			return ""
		}
		return relativeHref(path.Dir(n.file), dest)
	})
	if err := os.WriteFile(filepath.Join(w.root, filepath.FromSlash(n.file)), []byte(front+body), 0o644); err != nil {
		return err
	}
	w.pages++
	return nil
}

var storedAssetPrefix = regexp.MustCompile(`^[0-9a-f]{8,}-`)

// copyAsset copies one attachment into attachments/ (once, however many pages
// use it) and returns its path in the export.
func (w *markdownWriter) copyAsset(ref string) (string, bool) {
	rel := strings.TrimPrefix(ref, "/__assets/"+url.PathEscape(w.workspace)+"/")
	if unescaped, err := url.PathUnescape(rel); err == nil {
		rel = unescaped
	}
	rel = strings.TrimPrefix(path.Clean("/"+strings.TrimPrefix(rel, "./")), "/")
	if !strings.HasPrefix(rel, "assets/") {
		return "", false
	}
	if dest, ok := w.assets[rel]; ok {
		return dest, dest != ""
	}
	src := filepath.Join(w.store.info.AssetsDir(w.workspace), filepath.FromSlash(strings.TrimPrefix(rel, "assets/")))
	if info, err := os.Lstat(src); err != nil || !info.Mode().IsRegular() {
		w.assets[rel] = ""
		w.missing++
		return "", false
	}
	base := storedAssetPrefix.ReplaceAllString(path.Base(rel), "")
	ext := path.Ext(base)
	stem := safeFileName(strings.TrimSuffix(base, ext), "attachment")
	name := uniqueName(stem+strings.ToLower(ext), w.usedNames)
	dest := path.Join("attachments", name)
	if err := os.MkdirAll(filepath.Join(w.root, "attachments"), 0o755); err != nil {
		w.assets[rel] = ""
		w.missing++
		return "", false
	}
	if err := copyFileAtomic(src, filepath.Join(w.root, filepath.FromSlash(dest))); err != nil {
		w.assets[rel] = ""
		w.missing++
		return "", false
	}
	w.assets[rel] = dest
	w.copied++
	return dest, true
}

// relativeHref is a Markdown link target from a file in fromDir to target,
// both relative to the export root.
func relativeHref(fromDir, target string) string {
	rel, err := filepath.Rel(filepath.FromSlash("/"+fromDir), filepath.FromSlash("/"+target))
	if err != nil {
		rel = target
	}
	parts := strings.Split(filepath.ToSlash(rel), "/")
	for i, p := range parts {
		parts[i] = url.PathEscape(p)
	}
	return strings.Join(parts, "/")
}

// pageFrontMatter renders a page's properties (its own, or a database row's
// values under its collection's columns) as YAML front matter. assetHref
// copies an uploaded file (an Images or Files value) into the export and
// returns its link, "" when it can't; nil keeps just the file names.
func pageFrontMatter(meta PageMeta, parent *exportNode, assetHref func(ref string) string) string {
	var schema dbSchema
	if parent != nil && parent.meta.Kind == KindDatabase {
		_ = json.Unmarshal([]byte(parent.meta.Data), &schema)
	} else {
		_ = json.Unmarshal([]byte(meta.Data), &schema)
	}
	if len(schema.Properties) == 0 {
		return ""
	}
	var row dbRow
	_ = json.Unmarshal([]byte(meta.Data), &row)
	var lines []string
	used := map[string]bool{}
	for _, p := range schema.Properties {
		key := frontMatterKey(p.Name)
		if key == "" || used[strings.ToLower(key)] {
			continue
		}
		value, ok := frontMatterValue(p, row.Values[p.ID], assetHref)
		if !ok {
			continue
		}
		used[strings.ToLower(key)] = true
		lines = append(lines, key+":"+value)
	}
	if len(lines) == 0 {
		return ""
	}
	return "---\n" + strings.Join(lines, "\n") + "\n---\n\n"
}

func frontMatterKey(name string) string {
	name = strings.Join(strings.Fields(strings.ReplaceAll(name, ":", " ")), " ")
	return strings.TrimLeft(name, "#-")
}

// yamlString double-quotes a value. Newlines fold to spaces so the importer's
// one-line reader gets the whole value back.
func yamlString(s string) string {
	s = strings.Join(strings.Fields(s), " ")
	s = strings.ReplaceAll(s, `\`, `\\`)
	return `"` + strings.ReplaceAll(s, `"`, `\"`) + `"`
}

// frontMatterValue renders one value after "key:"; ok is false for empty or
// computed values. Uploads (Images, Files) become a list of links to their
// copies in the export when assetHref can make one, else of file names.
func frontMatterValue(p dbProperty, v any, assetHref func(ref string) string) (string, bool) {
	option := func(id string) string {
		for _, o := range p.Options {
			if o.ID == id {
				return o.Name
			}
		}
		return ""
	}
	switch p.Type {
	case "createdTime", "lastEdited", "formula", "rollup", "relation", "button":
		return "", false
	case "checkbox":
		b, _ := v.(bool)
		return " " + strconv.FormatBool(b), true
	case "select", "status":
		if id, ok := v.(string); ok {
			if n := option(id); n != "" {
				return " " + yamlString(n), true
			}
		}
		return "", false
	case "multiSelect":
		list, _ := v.([]any)
		var items []string
		for _, item := range list {
			if id, ok := item.(string); ok {
				if n := option(id); n != "" {
					items = append(items, "\n  - "+yamlString(n))
				}
			}
		}
		if len(items) == 0 {
			return "", false
		}
		return strings.Join(items, ""), true
	case "images", "files":
		var items []string
		for _, f := range dbFileValues(v) {
			item := f.Name
			if assetHref != nil {
				if href := assetHref(f.URL); href != "" {
					item = href
				}
			}
			items = append(items, "\n  - "+yamlString(item))
		}
		if len(items) == 0 {
			return "", false
		}
		return strings.Join(items, ""), true
	case "date":
		if m, ok := v.(map[string]any); ok {
			if start, _ := m["start"].(string); start != "" {
				return " " + yamlString(start), true
			}
		}
		return "", false
	case "number":
		if f, ok := v.(float64); ok && !math.IsNaN(f) && !math.IsInf(f, 0) {
			return " " + strconv.FormatFloat(f, 'f', -1, 64), true
		}
		return "", false
	}
	switch val := v.(type) {
	case string:
		if strings.TrimSpace(val) == "" {
			return "", false
		}
		return " " + yamlString(val), true
	case float64:
		return " " + strconv.FormatFloat(val, 'f', -1, 64), true
	case bool:
		return " " + strconv.FormatBool(val), true
	}
	return "", false
}
