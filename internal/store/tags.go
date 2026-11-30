package store

import (
	"encoding/json"
	"sort"
	"strings"
	"unicode"

	"noteral/internal/blocknote"
)

// TagPage is one page carrying a tag, with where it is written.
type TagPage struct {
	Page PageMeta `json:"page"`
	// Count is how many times the tag is written in the page's text.
	Count int `json:"count"`
	// Snippets are the first few places it is written, for context.
	Snippets []MentionSnippet `json:"snippets"`
	// Property is set when the tag also comes from the page's Tags property.
	Property bool `json:"property"`
}

// TagInfo is one tag and every page that carries it, most recently edited first.
type TagInfo struct {
	// Name is the tag as first written (without the #); tags match case-insensitively.
	Name  string    `json:"name"`
	Pages []TagPage `json:"pages"`
}

const (
	tagScanCap    = 5000
	tagCap        = 1000
	tagPagesCap   = 300
	tagSnippetCap = 3
	tagRuneCap    = 64
)

// ListTags returns every #tag written in the workspace's pages, plus values of
// a page's own "Tags" property (imported front matter), with the pages that
// carry each. Tags are ordered by how many pages carry them.
func (s *Store) ListTags(workspaceID string) ([]TagInfo, error) {
	out := []TagInfo{}
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return out, err
	}
	titles, err := pageTitles(ws.DB)
	if err != nil {
		return out, err
	}
	// The LIKE keeps the walk to pages that can carry a tag at all.
	rows, err := ws.DB.Query(`SELECT `+metaColumnsP+`, p.doc_json FROM pages p
		WHERE p.deleted_at IS NULL AND p.kind<>'folder'
			AND (p.doc_json LIKE '%#%' OR p.data LIKE '%"tag%')
		ORDER BY p.updated_at DESC LIMIT ?`, tagScanCap)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	index := map[string]int{}
	for rows.Next() {
		var p PageMeta
		var doc string
		if err := rows.Scan(append(metaDest(&p), &doc)...); err != nil {
			return out, err
		}
		pages := map[string]*TagPage{}
		order := []string{}
		entry := func(name string) *TagPage {
			key := strings.ToLower(name)
			if page, ok := pages[key]; ok {
				return page
			}
			if _, ok := index[key]; !ok {
				if len(out) >= tagCap {
					return nil
				}
				index[key] = len(out)
				out = append(out, TagInfo{Name: name, Pages: []TagPage{}})
			}
			page := &TagPage{Page: p, Snippets: []MentionSnippet{}}
			pages[key] = page
			order = append(order, key)
			return page
		}
		eachTagText(doc, titles, func(blockID string, text []rune, mask []bool) {
			for _, span := range findTags(text, mask) {
				page := entry(string(text[span.start+1 : span.end]))
				if page == nil {
					continue
				}
				page.Count++
				if len(page.Snippets) < tagSnippetCap {
					page.Snippets = append(page.Snippets, cutSnippet(blockID, text, span))
				}
			}
		})
		for _, name := range propertyTags(p.Data) {
			if page := entry(name); page != nil {
				page.Property = true
			}
		}
		for _, key := range order {
			info := &out[index[key]]
			if len(info.Pages) < tagPagesCap {
				info.Pages = append(info.Pages, *pages[key])
			}
		}
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	sort.SliceStable(out, func(i, j int) bool {
		if len(out[i].Pages) != len(out[j].Pages) {
			return len(out[i].Pages) > len(out[j].Pages)
		}
		return strings.ToLower(out[i].Name) < strings.ToLower(out[j].Name)
	})
	return out, nil
}

// findTags returns the rune spans of every #tag in text, # included. mask
// marks the runes a tag may use (plain text: not code, not link text).
//
// A tag is # followed by letters, digits, _ - and / with at least one letter,
// not glued to a word or a URL before it (C#, a/#b, &#39;). Trailing - and /
// are not part of it. The frontend's findTags (lib/tags.ts) follows the same rules.
func findTags(text []rune, mask []bool) []runeSpan {
	var spans []runeSpan
	ok := func(i int) bool { return i < len(mask) && mask[i] }
	for i := 0; i < len(text); i++ {
		if text[i] != '#' || !ok(i) || (i > 0 && ok(i-1) && !tagBoundary(text[i-1])) {
			continue
		}
		end := i + 1
		if end >= len(text) || !ok(end) || !tagStart(text[end]) {
			continue
		}
		for end < len(text) && ok(end) && tagRune(text[end]) {
			end++
		}
		next := end
		for end > i+1 && (text[end-1] == '-' || text[end-1] == '/') {
			end--
		}
		if end-i-1 > tagRuneCap || !hasLetter(text[i+1:end]) {
			i = next - 1
			continue
		}
		spans = append(spans, runeSpan{i, end})
		i = next - 1
	}
	return spans
}

func tagStart(r rune) bool { return unicode.IsLetter(r) || unicode.IsDigit(r) || r == '_' }

func tagRune(r rune) bool { return tagStart(r) || r == '-' || r == '/' }

// tagBoundary reports whether r may sit right before a tag's #.
func tagBoundary(r rune) bool {
	if unicode.IsLetter(r) || unicode.IsDigit(r) || unicode.IsMark(r) {
		return false
	}
	return !strings.ContainsRune("_&#/\\=?:~@.'`", r)
}

func hasLetter(runes []rune) bool {
	for _, r := range runes {
		if unicode.IsLetter(r) {
			return true
		}
	}
	return false
}

// eachTagText calls fn with every block's own text (code blocks skipped) and
// a mask of the runes a tag may be read from.
func eachTagText(docJSON string, titles map[string]string, fn func(blockID string, text []rune, mask []bool)) {
	blocks, err := blocknote.Parse(docJSON)
	if err != nil {
		return
	}
	var walk func(items []any, depth int)
	walk = func(items []any, depth int) {
		if depth > 80 {
			return
		}
		for _, item := range items {
			block, ok := item.(map[string]any)
			if !ok {
				continue
			}
			if block["type"] != "codeBlock" {
				var text tagText
				text.collect(block["content"], titles, false, 0, func(v string) { block["content"] = v })
				if len(text.runes) > 0 {
					id, _ := block["id"].(string)
					fn(id, text.runes, text.mask)
				}
			}
			if children, ok := block["children"].([]any); ok {
				walk(children, depth+1)
			}
		}
	}
	walk(blocks, 0)
}

type tagText struct {
	runes []rune
	mask  []bool
	// segs is filled only when track is set: where each taggable piece of
	// text came from, so RenameTag can write it back.
	track bool
	segs  []tagSeg
}

// tagSeg is one taggable string in the document and how to replace it.
type tagSeg struct {
	start int
	runes []rune
	set   func(string)
	dirty bool
}

func (t *tagText) write(s string, taggable bool, set func(string)) {
	if t.track && taggable && set != nil && s != "" {
		t.segs = append(t.segs, tagSeg{start: len(t.runes), runes: []rune(s), set: set})
	}
	for _, r := range s {
		t.runes = append(t.runes, r)
		t.mask = append(t.mask, taggable)
	}
}

// collect walks inline content. set replaces content when it is a plain string.
func (t *tagText) collect(content any, titles map[string]string, inLink bool, depth int, set func(string)) {
	if depth > 40 {
		return
	}
	switch c := content.(type) {
	case string:
		t.write(c, !inLink, set)
	case []any:
		for i, item := range c {
			i := i
			t.collect(item, titles, inLink, depth, func(v string) { c[i] = v })
		}
	case map[string]any:
		typ, _ := c["type"].(string)
		switch typ {
		case "pageLink", "noteralPageLink":
			props, _ := c["props"].(map[string]any)
			id, _ := props["pageId"].(string)
			title := titles[id]
			if title == "" {
				title = "Untitled"
			}
			t.write(title, false, nil)
			return
		case "link":
			t.collect(c["content"], titles, true, depth+1, nil)
			return
		}
		if s, ok := c["text"].(string); ok {
			styles, _ := c["styles"].(map[string]any)
			code, _ := styles["code"].(bool)
			t.write(s, !inLink && typ == "text" && !code, func(v string) { c["text"] = v })
		}
		if inner, ok := c["content"]; ok {
			t.collect(inner, titles, inLink, depth+1, func(v string) { c["content"] = v })
		}
		if rows, ok := c["rows"].([]any); ok {
			for _, row := range rows {
				r, ok := row.(map[string]any)
				if !ok {
					continue
				}
				cells, _ := r["cells"].([]any)
				for j, cell := range cells {
					j := j
					t.write(" ", false, nil)
					t.collect(cell, titles, inLink, depth+1, func(v string) { cells[j] = v })
				}
			}
		}
	}
}

// propertyTags returns the option names chosen in a page's own multi-select
// property named "Tags" or "Tag" (how imported front matter tags arrive).
func propertyTags(data string) []string {
	if !strings.Contains(strings.ToLower(data), `"tag`) {
		return nil
	}
	var raw struct {
		Properties []struct {
			ID      string `json:"id"`
			Name    string `json:"name"`
			Type    string `json:"type"`
			Options []struct {
				ID   string `json:"id"`
				Name string `json:"name"`
			} `json:"options"`
		} `json:"properties"`
		Values map[string]json.RawMessage `json:"values"`
	}
	if json.Unmarshal([]byte(data), &raw) != nil {
		return nil
	}
	var names []string
	for _, prop := range raw.Properties {
		name := strings.ToLower(strings.TrimSpace(prop.Name))
		if (name != "tags" && name != "tag") || prop.Type != "multiSelect" {
			continue
		}
		var chosen []string
		if json.Unmarshal(raw.Values[prop.ID], &chosen) != nil {
			continue
		}
		for _, id := range chosen {
			for _, option := range prop.Options {
				label := strings.TrimSpace(strings.TrimPrefix(option.Name, "#"))
				if option.ID == id && label != "" && len([]rune(label)) <= tagRuneCap {
					names = append(names, label)
				}
			}
		}
	}
	return names
}
