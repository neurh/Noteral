package store

import (
	"bytes"
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
	"unicode/utf8"

	"noteral/internal/blocknote"
)

// VersionReasonReplace marks the snapshot taken before ReplaceInPages rewrote a page.
const VersionReasonReplace = "replace"

const (
	// replaceTextCap bounds both the searched text and its replacement, in characters.
	replaceTextCap = 200
	// replacePreviewCap bounds how many pages PreviewReplace lists.
	replacePreviewCap = 500
	// replaceSnippets is how many places each page's preview quotes.
	replaceSnippets = 3
)

// ReplacePreview is one page that a find and replace would change.
type ReplacePreview struct {
	PageID string `json:"pageId"`
	Title  string `json:"title"`
	Kind   string `json:"kind"`
	// Count is how many places would be replaced on the page.
	Count int `json:"count"`
	// Snippets show up to three of those places with the text around them.
	Snippets []MentionSnippet `json:"snippets"`
	// Locked pages are listed but ReplaceInPages leaves them alone.
	Locked bool `json:"locked"`
}

// ReplaceResult says what ReplaceInPages changed.
type ReplaceResult struct {
	// Pages are the ids of the pages that changed.
	Pages []string `json:"pages"`
	// Places is how many matches were replaced in all.
	Places int `json:"places"`
	// Skipped are the ids of listed pages that were left alone because they
	// are locked.
	Skipped []string `json:"skipped"`
}

// textMatcher finds one literal string, with or without regard to case.
type textMatcher struct {
	re          *regexp.Regexp
	replacement string
}

func newTextMatcher(find, replacement string, matchCase bool) (*textMatcher, error) {
	if find == "" {
		return nil, fmt.Errorf("type the text to find")
	}
	if utf8.RuneCountInString(find) > replaceTextCap || utf8.RuneCountInString(replacement) > replaceTextCap {
		return nil, fmt.Errorf("find and replace texts are limited to %d characters", replaceTextCap)
	}
	if !utf8.ValidString(find) || !utf8.ValidString(replacement) {
		return nil, fmt.Errorf("the text is not valid UTF-8")
	}
	pattern := regexp.QuoteMeta(find)
	if !matchCase {
		pattern = "(?i)" + pattern
	}
	re, err := regexp.Compile(pattern)
	if err != nil {
		return nil, err
	}
	return &textMatcher{re: re, replacement: replacement}, nil
}

// textSlot is one piece of editable text in a document and the way to write it back.
type textSlot struct {
	text string
	set  func(string)
}

// collectSlots gathers the text a reader sees in inline content: plain text,
// link text (never the address) and table cells. Page mentions are skipped,
// since their text is the linked page's title.
func collectSlots(content any, set func(any), depth int, out *[]textSlot) {
	if depth > 80 {
		return
	}
	switch value := content.(type) {
	case string:
		*out = append(*out, textSlot{text: value, set: func(next string) { set(next) }})
	case []any:
		for i := range value {
			index := i
			collectSlots(value[i], func(next any) { value[index] = next }, depth+1, out)
		}
	case map[string]any:
		switch value["type"] {
		case "text":
			if text, ok := value["text"].(string); ok {
				*out = append(*out, textSlot{text: text, set: func(next string) { value["text"] = next }})
			}
		case "link":
			collectSlots(value["content"], func(next any) { value["content"] = next }, depth+1, out)
		case "tableContent":
			rows, _ := value["rows"].([]any)
			for _, row := range rows {
				rowMap, ok := row.(map[string]any)
				if !ok {
					continue
				}
				cells, _ := rowMap["cells"].([]any)
				for i, cell := range cells {
					index := i
					if cellMap, ok := cell.(map[string]any); ok && cellMap["type"] != "text" && cellMap["type"] != "link" {
						// A cell written as {type: "tableCell", content: [...]}.
						collectSlots(cellMap["content"], func(next any) { cellMap["content"] = next }, depth+1, out)
						continue
					}
					collectSlots(cell, func(next any) { cells[index] = next }, depth+1, out)
				}
			}
		}
	}
}

// blockSlots is the editable text of one block.
type blockSlots struct {
	id    string
	slots []textSlot
}

// docSlots reads a block document and returns its text, block by block.
func docSlots(docJSON string) ([]any, []blockSlots, error) {
	var blocks []any
	dec := json.NewDecoder(strings.NewReader(docJSON))
	dec.UseNumber() // keep numbers exactly as written
	if err := dec.Decode(&blocks); err != nil {
		return nil, nil, err
	}
	var perBlock []blockSlots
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
			var slots []textSlot
			collectSlots(block["content"], func(next any) { block["content"] = next }, 0, &slots)
			if len(slots) > 0 {
				id, _ := block["id"].(string)
				perBlock = append(perBlock, blockSlots{id: id, slots: slots})
			}
			if children, ok := block["children"].([]any); ok {
				walk(children, depth+1)
			}
		}
	}
	walk(blocks, 0)
	return blocks, perBlock, nil
}

func marshalDoc(blocks []any) (string, error) {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(blocks); err != nil {
		return "", err
	}
	return strings.TrimSuffix(buf.String(), "\n"), nil
}

// replaceInDoc replaces every match in the document's text in one pass, so a
// replacement holding the searched text is not replaced again. A match must sit
// inside one run of text: one that changes formatting halfway is not found.
// It returns the new document and how many places changed; the document is
// returned untouched when none did or it could not be read.
func replaceInDoc(docJSON string, m *textMatcher) (string, int, error) {
	blocks, perBlock, err := docSlots(docJSON)
	if err != nil {
		return docJSON, 0, nil // unreadable documents are left alone
	}
	count := 0
	for _, block := range perBlock {
		for _, slot := range block.slots {
			n := len(m.re.FindAllStringIndex(slot.text, -1))
			if n == 0 {
				continue
			}
			count += n
			slot.set(m.re.ReplaceAllLiteralString(slot.text, m.replacement))
		}
	}
	if count == 0 {
		return docJSON, 0, nil
	}
	raw, err := marshalDoc(blocks)
	if err != nil {
		return docJSON, 0, err
	}
	return raw, count, nil
}

// previewDoc counts the matches in a document and quotes up to three of them
// with the text of their block around them.
func previewDoc(docJSON string, m *textMatcher) (int, []MentionSnippet) {
	snippets := []MentionSnippet{}
	_, perBlock, err := docSlots(docJSON)
	if err != nil {
		return 0, snippets
	}
	count := 0
	for _, block := range perBlock {
		var joined strings.Builder
		var matches []runeSpan
		runeOffset := 0
		for _, slot := range block.slots {
			for _, loc := range m.re.FindAllStringIndex(slot.text, -1) {
				start := runeOffset + utf8.RuneCountInString(slot.text[:loc[0]])
				matches = append(matches, runeSpan{start: start, end: start + utf8.RuneCountInString(slot.text[loc[0]:loc[1]])})
			}
			joined.WriteString(slot.text)
			runeOffset += utf8.RuneCountInString(slot.text)
		}
		count += len(matches)
		if len(snippets) >= replaceSnippets || len(matches) == 0 {
			continue
		}
		text := []rune(joined.String())
		for _, span := range matches {
			if len(snippets) >= replaceSnippets {
				break
			}
			snippets = append(snippets, cutSnippet(block.id, text, span))
		}
	}
	return count, snippets
}

// PreviewReplace lists the pages where find occurs (in page text, link text and
// table cells, not in page mentions or link addresses), with how often and a
// few snippets. Folders and trashed pages are skipped; at most 500 pages.
func (s *Store) PreviewReplace(workspaceID, find string, matchCase bool) ([]ReplacePreview, error) {
	out := []ReplacePreview{}
	m, err := newTextMatcher(find, "", matchCase)
	if err != nil {
		return out, err
	}
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return out, err
	}
	rows, err := ws.DB.Query(`SELECT id, title, kind, doc_json, data FROM pages
		WHERE deleted_at IS NULL AND kind<>'folder' ORDER BY updated_at DESC`)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var p ReplacePreview
		var doc, data string
		if err := rows.Scan(&p.PageID, &p.Title, &p.Kind, &doc, &data); err != nil {
			return out, err
		}
		p.Locked = pageReadOnly(data)
		p.Count, p.Snippets = previewDoc(doc, m)
		if p.Count == 0 {
			continue
		}
		out = append(out, p)
		if len(out) >= replacePreviewCap {
			break
		}
	}
	return out, rows.Err()
}

// ReplaceInPages replaces find with replacement on the listed pages, in one
// transaction. Matches are found again here, so a page edited since the
// preview gets what it holds now. Every changed page gets a version first, so
// it can be put back from its history. Pages not listed are never touched, and
// locked pages are skipped and reported in Skipped.
func (s *Store) ReplaceInPages(workspaceID, find, replacement string, matchCase bool, pageIDs []string) (ReplaceResult, error) {
	result := ReplaceResult{Pages: []string{}, Skipped: []string{}}
	m, err := newTextMatcher(find, replacement, matchCase)
	if err != nil {
		return result, err
	}
	wanted := make(map[string]bool, len(pageIDs))
	for _, id := range pageIDs {
		wanted[id] = true
	}
	if len(wanted) == 0 {
		return result, nil
	}
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return result, err
	}
	tx, err := ws.DB.Begin()
	if err != nil {
		return result, err
	}
	defer tx.Rollback()
	rows, err := tx.Query(`SELECT id, revision, title, doc_json, text_content, updated_at, data FROM pages
		WHERE deleted_at IS NULL AND kind<>'folder'`)
	if err != nil {
		return result, err
	}
	type change struct {
		id  string
		old pageBody
		doc string
	}
	var changes []change
	for rows.Next() {
		var c change
		var data string
		if err := rows.Scan(&c.id, &c.old.Revision, &c.old.Title, &c.old.DocJSON, &c.old.Text, &c.old.UpdatedAt, &data); err != nil {
			rows.Close()
			return result, err
		}
		if !wanted[c.id] {
			continue
		}
		if pageReadOnly(data) {
			result.Skipped = append(result.Skipped, c.id)
			continue
		}
		doc, n, err := replaceInDoc(c.old.DocJSON, m)
		if err != nil {
			rows.Close()
			return result, fmt.Errorf("replace in %q: %w", c.old.Title, err)
		}
		if n == 0 {
			continue
		}
		if len(doc) > maxDocBytes {
			rows.Close()
			return result, fmt.Errorf("%q would be too large after the replace", c.old.Title)
		}
		c.doc = doc
		result.Places += n
		changes = append(changes, c)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return result, err
	}

	now := nowString()
	for _, c := range changes {
		if !isBlankBody(c.old) {
			if err := insertVersion(tx, c.id, c.old, VersionReasonReplace); err != nil {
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
		result.Pages = append(result.Pages, c.id)
	}
	if err := tx.Commit(); err != nil {
		return ReplaceResult{Pages: []string{}, Skipped: []string{}}, err
	}
	return result, nil
}
