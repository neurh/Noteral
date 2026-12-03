package store

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"noteral/internal/blocknote"
)

// VersionReasonTagRename marks the snapshot taken before RenameTag rewrote a page.
const VersionReasonTagRename = "tag-rename"

// TagRenameResult says what RenameTag changed.
type TagRenameResult struct {
	// Name is the new tag as written.
	Name string `json:"name"`
	// Pages are the ids of the pages that changed.
	Pages []string `json:"pages"`
	// Places is how many written tags and Tags-property values were rewritten.
	Places int `json:"places"`
	// Merged is set when the new name was already a tag, so the two are now one.
	Merged bool `json:"merged"`
	// Skipped are the ids of locked pages that use the tag and were left alone,
	// so they still carry the old name.
	Skipped []string `json:"skipped"`
}

// ErrTagName is returned for a new tag name that could not be written as a #tag.
var ErrTagName = errors.New("a tag is letters, digits, _ - and /, with at least one letter, up to 64 characters")

// RenameTag renames #from to #to on every page, sub-tags included
// (#from/x becomes #to/x), in the text and in a page's Tags property. When #to
// already exists the two tags merge. Every rewritten page gets a version first,
// so each page can be put back from its history. All pages change in one
// transaction: either every page is renamed or none is. Locked pages are left
// alone and reported in Skipped.
func (s *Store) RenameTag(workspaceID, from, to string) (TagRenameResult, error) {
	from = strings.TrimPrefix(strings.TrimSpace(from), "#")
	to = strings.TrimPrefix(strings.TrimSpace(to), "#")
	result := TagRenameResult{Name: to, Pages: []string{}, Skipped: []string{}}
	if from == "" {
		return result, fmt.Errorf("choose a tag to rename")
	}
	if !validTagName(to) {
		return result, ErrTagName
	}
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return result, err
	}
	titles, err := pageTitles(ws.DB)
	if err != nil {
		return result, err
	}
	fromKey, toKey := strings.ToLower(from), strings.ToLower(to)
	if toKey != fromKey && strings.HasPrefix(toKey, fromKey+"/") {
		// #a → #a/b would also turn #a/b into #a/b/b; keep it simple and refuse.
		return result, fmt.Errorf("a tag cannot be moved under itself")
	}
	tags, err := s.ListTags(workspaceID)
	if err != nil {
		return result, err
	}
	rename := func(name string) (string, bool) {
		key := strings.ToLower(name)
		if key != fromKey && !strings.HasPrefix(key, fromKey+"/") {
			return "", false
		}
		next := to + string([]rune(name)[len([]rune(from)):])
		return next, next != name
	}
	for _, tag := range tags {
		key := strings.ToLower(tag.Name)
		if toKey != fromKey && (key == toKey || strings.HasPrefix(key, toKey+"/")) {
			result.Merged = true
		}
		if next, ok := rename(tag.Name); ok && len([]rune(next)) > tagRuneCap {
			return result, fmt.Errorf("#%s would be longer than %d characters", next, tagRuneCap)
		}
	}

	tx, err := ws.DB.Begin()
	if err != nil {
		return result, err
	}
	defer tx.Rollback()
	rows, err := tx.Query(`SELECT id, revision, title, doc_json, text_content, updated_at, data FROM pages
		WHERE deleted_at IS NULL AND kind<>'folder' AND (doc_json LIKE '%#%' OR data LIKE '%"tag%')`)
	if err != nil {
		return result, err
	}
	type change struct {
		id   string
		old  pageBody
		doc  string
		data string
	}
	var changes []change
	for rows.Next() {
		var c change
		var data string
		if err := rows.Scan(&c.id, &c.old.Revision, &c.old.Title, &c.old.DocJSON, &c.old.Text, &c.old.UpdatedAt, &data); err != nil {
			rows.Close()
			return result, err
		}
		doc, n, err := renameTagsInDoc(c.old.DocJSON, titles, rename)
		if err != nil {
			rows.Close()
			return result, fmt.Errorf("rename in %q: %w", c.old.Title, err)
		}
		nextData, m := renameTagsInData(data, rename)
		if n+m == 0 {
			continue
		}
		if pageReadOnly(data) {
			result.Skipped = append(result.Skipped, c.id)
			continue
		}
		result.Places += n + m
		if n > 0 {
			c.doc = doc
		}
		if m > 0 {
			c.data = nextData
		}
		changes = append(changes, c)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return result, err
	}

	now := nowString()
	for _, c := range changes {
		if c.doc != "" {
			if !isBlankBody(c.old) {
				if err := insertVersion(tx, c.id, c.old, VersionReasonTagRename); err != nil {
					return result, err
				}
			}
			analysis, err := blocknote.Analyze(c.doc)
			if err != nil {
				return result, err
			}
			if _, err := tx.Exec(`UPDATE pages SET doc_json=?, text_content=?, revision=?, updated_at=? WHERE id=? AND deleted_at IS NULL`,
				c.doc, analysis.Text, c.old.Revision+1, now, c.id); err != nil {
				return result, err
			}
		}
		if c.data != "" {
			if err := checkData(c.data); err != nil {
				return result, err
			}
			if _, err := tx.Exec(`UPDATE pages SET data=?, updated_at=? WHERE id=? AND deleted_at IS NULL`, c.data, now, c.id); err != nil {
				return result, err
			}
			if err := refreshAfterDataChange(tx, c.id); err != nil {
				return result, err
			}
		}
		result.Pages = append(result.Pages, c.id)
	}
	if err := tx.Commit(); err != nil {
		return result, err
	}
	return result, nil
}

// validTagName reports whether #name reads back as exactly that tag.
func validTagName(name string) bool {
	runes := []rune("#" + name)
	mask := make([]bool, len(runes))
	for i := range mask {
		mask[i] = true
	}
	spans := findTags(runes, mask)
	return len(spans) == 1 && spans[0].start == 0 && spans[0].end == len(runes)
}

// renameTagsInDoc rewrites every tag rename accepts, using the same reading
// rules as ListTags (not in code, links or code blocks). It returns the new
// document and how many tags changed; the document is untouched when none did.
func renameTagsInDoc(docJSON string, titles map[string]string, rename func(string) (string, bool)) (string, int, error) {
	if !strings.Contains(docJSON, "#") {
		return docJSON, 0, nil
	}
	var blocks []any
	dec := json.NewDecoder(strings.NewReader(docJSON))
	dec.UseNumber() // keep numbers exactly as written
	if err := dec.Decode(&blocks); err != nil {
		return docJSON, 0, nil // unreadable documents are left alone, as ListTags does
	}
	count := 0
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
				text := tagText{track: true}
				text.collect(block["content"], titles, false, 0, func(v string) { block["content"] = v })
				count += rewriteTagSpans(&text, rename)
			}
			if children, ok := block["children"].([]any); ok {
				walk(children, depth+1)
			}
		}
	}
	walk(blocks, 0)
	if count == 0 {
		return docJSON, 0, nil
	}
	raw, err := json.Marshal(blocks)
	if err != nil {
		return docJSON, 0, err
	}
	return string(raw), count, nil
}

// rewriteTagSpans replaces renamed tags in the text's segments and writes the
// changed segments back. A tag split across styled pieces ("#tra" + bold "vel")
// gets its new name in the first piece.
func rewriteTagSpans(text *tagText, rename func(string) (string, bool)) int {
	spans := findTags(text.runes, text.mask)
	count := 0
	// Last first, so earlier offsets inside a segment stay valid.
	for k := len(spans) - 1; k >= 0; k-- {
		span := spans[k]
		next, ok := rename(string(text.runes[span.start+1 : span.end]))
		if !ok {
			continue
		}
		replacement := []rune("#" + next)
		placed := false
		for i := range text.segs {
			seg := &text.segs[i]
			segEnd := seg.start + len(seg.runes)
			lo, hi := max(span.start, seg.start), min(span.end, segEnd)
			if lo >= hi {
				continue
			}
			insert := []rune{}
			if !placed {
				insert = replacement
				placed = true
			}
			a, b := lo-seg.start, hi-seg.start
			updated := append(append(append([]rune{}, seg.runes[:a]...), insert...), seg.runes[b:]...)
			seg.runes = updated
			seg.dirty = true
		}
		if placed {
			count++
		}
	}
	for _, seg := range text.segs {
		if seg.dirty {
			seg.set(string(seg.runes))
		}
	}
	return count
}

// renameTagsInData renames chosen options of a page's own Tags property. When
// the property already has an option with the new name, the page's choice
// moves to it and the old option goes, so the tags merge here too.
func renameTagsInData(data string, rename func(string) (string, bool)) (string, int) {
	if !strings.Contains(strings.ToLower(data), `"tag`) {
		return data, 0
	}
	var raw map[string]any
	dec := json.NewDecoder(strings.NewReader(data))
	dec.UseNumber()
	if dec.Decode(&raw) != nil {
		return data, 0
	}
	props, _ := raw["properties"].([]any)
	values, _ := raw["values"].(map[string]any)
	count := 0
	for _, item := range props {
		prop, ok := item.(map[string]any)
		if !ok {
			continue
		}
		name, _ := prop["name"].(string)
		name = strings.ToLower(strings.TrimSpace(name))
		if (name != "tags" && name != "tag") || prop["type"] != "multiSelect" {
			continue
		}
		propID, _ := prop["id"].(string)
		options, _ := prop["options"].([]any)
		chosen, _ := values[propID].([]any)
		label := func(option map[string]any) string {
			n, _ := option["name"].(string)
			return strings.TrimSpace(strings.TrimPrefix(n, "#"))
		}
		var kept []any
		for _, o := range options {
			option, ok := o.(map[string]any)
			if !ok {
				kept = append(kept, o)
				continue
			}
			next, ok := rename(label(option))
			if !ok {
				kept = append(kept, o)
				continue
			}
			id, _ := option["id"].(string)
			used := false
			for _, c := range chosen {
				if c == id {
					used = true
				}
			}
			if used {
				count++
			}
			// Another option already carries the new name: point the choice at it.
			var existing map[string]any
			for _, other := range options {
				if om, ok := other.(map[string]any); ok && om["id"] != id && strings.EqualFold(label(om), next) {
					existing = om
				}
			}
			if existing == nil {
				prefix := ""
				if n, _ := option["name"].(string); strings.HasPrefix(strings.TrimSpace(n), "#") {
					prefix = "#"
				}
				option["name"] = prefix + next
				kept = append(kept, o)
				continue
			}
			if !used {
				continue // drop the unused duplicate option
			}
			existingID := existing["id"]
			var merged []any
			seen := false
			for _, c := range chosen {
				if c == id || c == existingID {
					if seen {
						continue
					}
					seen = true
					merged = append(merged, existingID)
					continue
				}
				merged = append(merged, c)
			}
			chosen = merged
			values[propID] = merged
		}
		if len(kept) != len(options) {
			prop["options"] = kept
		}
	}
	if count == 0 {
		return data, 0
	}
	out, err := json.Marshal(raw)
	if err != nil {
		return data, 0
	}
	return string(out), count
}
