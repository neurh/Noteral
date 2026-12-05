package store

import (
	"net/url"
	"path"
	"strings"
	"unicode/utf8"

	"noteral/internal/blocknote"
)

// LibraryItem is one thing written on a page that the Library collects:
// an image, a file, a link, a code block, an equation, a plugin block or a
// canvas note. On a canvas, BlockID is the card's id.
type LibraryItem struct {
	// Kind is image, video, audio, file, pdf, link, bookmark, code, math,
	// custom, note (a canvas sticky note or text card) or canvas (one per
	// canvas page, with its card count in Detail).
	Kind    string `json:"kind"`
	PageID  string `json:"pageId"`
	BlockID string `json:"blockId"`
	// URL is the image or file address (ready for the webview) or the link target.
	URL string `json:"url,omitempty"`
	// Title is the caption, file name, link text, bookmark title or block name.
	Title string `json:"title,omitempty"`
	// Text is the code, the equation's TeX, the bookmark description or a
	// plugin block's data, cut to a preview.
	Text string `json:"text,omitempty"`
	// Detail is the code language, the custom block kind, the file type, an
	// embed's service (YouTube…), a note's card type (note or text) or a
	// canvas's card count.
	Detail string `json:"detail,omitempty"`
	// Color is a canvas note's color: a tone name or "#rrggbb".
	Color string `json:"color,omitempty"`
}

// LibraryIndex is everything the Library collects from the pages' text.
type LibraryIndex struct {
	Items []LibraryItem `json:"items"`
	// Truncated is set when the workspace has more than the Library shows.
	Truncated bool `json:"truncated"`
}

const (
	libraryItemCap = 20000
	libraryTextCap = 1200
)

// ListLibrary walks every live page and collects its images, files, links,
// code blocks, equations and plugin blocks (and a canvas's cards), in page order.
func (s *Store) ListLibrary(workspaceID string) (LibraryIndex, error) {
	out := LibraryIndex{Items: []LibraryItem{}}
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return out, err
	}
	rows, err := ws.DB.Query(`SELECT id, doc_json FROM pages WHERE deleted_at IS NULL AND kind<>'folder' ORDER BY updated_at DESC`)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	prefix := "/__assets/" + workspaceID + "/"
	for rows.Next() {
		var id, doc string
		if err := rows.Scan(&id, &doc); err != nil {
			return out, err
		}
		if len(out.Items) >= libraryItemCap {
			out.Truncated = true
			continue
		}
		collectLibrary(doc, id, prefix, func(item LibraryItem) bool {
			if len(out.Items) >= libraryItemCap {
				out.Truncated = true
				return false
			}
			out.Items = append(out.Items, item)
			return true
		})
	}
	return out, rows.Err()
}

var libraryFileKinds = map[string]string{"image": "image", "video": "video", "audio": "audio", "file": "file", "pdf": "pdf"}

// collectLibrary calls add for each collected item of one document; add
// returns false to stop.
func collectLibrary(docJSON, pageID, assetPrefix string, add func(LibraryItem) bool) {
	stopped := false
	emit := func(item LibraryItem) {
		if stopped {
			return
		}
		item.PageID = pageID
		item.Title = clip(strings.TrimSpace(item.Title), 300)
		item.Text = clip(item.Text, libraryTextCap)
		if !add(item) {
			stopped = true
		}
	}
	// A canvas body is an object; a page body is a block array.
	if strings.HasPrefix(strings.TrimSpace(docJSON), "{") && collectCanvasLibrary(docJSON, assetPrefix, emit) {
		return
	}
	blocks, err := blocknote.Parse(docJSON)
	if err != nil {
		return
	}

	// Links in a block's text: one item per address and block.
	var walkInline func(content any, blockID string, seen map[string]bool, depth int)
	walkInline = func(content any, blockID string, seen map[string]bool, depth int) {
		if depth > 40 || stopped {
			return
		}
		switch c := content.(type) {
		case []any:
			for _, item := range c {
				walkInline(item, blockID, seen, depth)
			}
		case map[string]any:
			if c["type"] == "link" {
				href, _ := c["href"].(string)
				href = strings.TrimSpace(href)
				if isExternalLink(href) && !seen[href] {
					seen[href] = true
					emit(LibraryItem{Kind: "link", BlockID: blockID, URL: href, Title: plainOf(c["content"])})
				}
				return
			}
			if inner, ok := c["content"]; ok {
				walkInline(inner, blockID, seen, depth+1)
			}
			if rows, ok := c["rows"].([]any); ok {
				for _, row := range rows {
					rm, _ := row.(map[string]any)
					cells, _ := rm["cells"].([]any)
					for _, cell := range cells {
						if cm, ok := cell.(map[string]any); ok {
							walkInline(cm["content"], blockID, seen, depth+1)
						} else {
							walkInline(cell, blockID, seen, depth+1)
						}
					}
				}
			}
		}
	}

	var walk func(items []any, depth int)
	walk = func(items []any, depth int) {
		if depth > 80 {
			return
		}
		for _, raw := range items {
			if stopped {
				return
			}
			block, ok := raw.(map[string]any)
			if !ok {
				continue
			}
			typ, _ := block["type"].(string)
			id, _ := block["id"].(string)
			props, _ := block["props"].(map[string]any)
			str := func(key string) string {
				v, _ := props[key].(string)
				return v
			}
			if kind, ok := libraryFileKinds[typ]; ok {
				if u := strings.TrimSpace(str("url")); u != "" {
					name := str("name")
					emit(LibraryItem{Kind: kind, BlockID: id, URL: assetURL(u, assetPrefix), Title: firstNonEmpty(str("caption"), name, fileName(u)), Detail: fileType(firstNonEmpty(name, u))})
				}
			}
			switch typ {
			case "bookmark":
				if u := strings.TrimSpace(str("url")); u != "" {
					emit(LibraryItem{Kind: "bookmark", BlockID: id, URL: u, Title: str("title"), Text: str("description")})
				}
			case "codeBlock":
				code := plainOf(block["content"])
				if strings.TrimSpace(code) != "" {
					emit(LibraryItem{Kind: "code", BlockID: id, Text: code, Detail: str("language")})
				}
			case "math":
				if latex := strings.TrimSpace(str("latex")); latex != "" {
					emit(LibraryItem{Kind: "math", BlockID: id, Text: latex})
				}
			case "custom":
				kind := str("kind")
				if kind != "" {
					emit(LibraryItem{Kind: "custom", BlockID: id, Detail: kind, Text: str("data")})
				}
			}
			if typ != "codeBlock" {
				walkInline(block["content"], id, map[string]bool{}, 0)
			}
			if children, ok := block["children"].([]any); ok {
				walk(children, depth+1)
			}
		}
	}
	walk(blocks, 0)
}

func isExternalLink(href string) bool {
	lower := strings.ToLower(href)
	return strings.HasPrefix(lower, "http://") || strings.HasPrefix(lower, "https://") || strings.HasPrefix(lower, "mailto:")
}

// assetURL turns a stored asset path into the address the webview loads.
func assetURL(u, prefix string) string {
	if strings.HasPrefix(u, "/") || strings.HasPrefix(u, "http") || strings.HasPrefix(u, "data:") || strings.HasPrefix(u, "blob:") {
		return u
	}
	return prefix + strings.TrimPrefix(u, "/")
}

func fileName(u string) string {
	if parsed, err := url.Parse(u); err == nil && parsed.Path != "" {
		u = parsed.Path
	}
	name := path.Base(u)
	if unescaped, err := url.PathUnescape(name); err == nil {
		name = unescaped
	}
	if name == "." || name == "/" {
		return ""
	}
	return name
}

func fileType(name string) string {
	if parsed, err := url.Parse(name); err == nil && parsed.Path != "" {
		name = parsed.Path
	}
	ext := strings.TrimPrefix(strings.ToLower(path.Ext(name)), ".")
	if len(ext) > 8 {
		return ""
	}
	return ext
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}

// plainOf is the text of inline content, styles dropped.
func plainOf(content any) string {
	var b strings.Builder
	var walk func(any, int)
	walk = func(c any, depth int) {
		if depth > 40 {
			return
		}
		switch v := c.(type) {
		case string:
			b.WriteString(v)
		case []any:
			for _, item := range v {
				walk(item, depth)
			}
		case map[string]any:
			if t, ok := v["text"].(string); ok {
				b.WriteString(t)
			}
			if inner, ok := v["content"]; ok {
				walk(inner, depth+1)
			}
		}
	}
	walk(content, 0)
	return b.String()
}

func clip(s string, max int) string {
	if len(s) <= max {
		return s
	}
	cut := max
	for cut > 0 && !utf8.RuneStart(s[cut]) {
		cut--
	}
	return s[:cut] + "…"
}
