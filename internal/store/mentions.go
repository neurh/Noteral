package store

import (
	"encoding/json"
	"errors"
	"strings"
	"unicode"

	"noteral/internal/blocknote"
)

// MentionSnippet is one block that mentions a page, cut down to the words
// around the mention. Match is the mention itself (the linked title, or the
// title as written for an unlinked mention).
type MentionSnippet struct {
	BlockID string `json:"blockId"`
	Before  string `json:"before"`
	Match   string `json:"match"`
	After   string `json:"after"`
	// Linkable is set on an unlinked mention that sits inside one plain run of
	// text, so LinkMention can turn it into a page link.
	Linkable bool `json:"linkable"`
}

// PageMention is a page that mentions another page, with where it does.
type PageMention struct {
	Page     PageMeta         `json:"page"`
	Snippets []MentionSnippet `json:"snippets"`
	// Count is every mention on the page; Snippets holds at most mentionSnippetCap.
	Count int `json:"count"`
}

// PageMentions lists the pages that link to a page (with the sentence around
// each link) and every place its title is written without a link — a page
// that links once can still have unlinked mentions elsewhere.
type PageMentions struct {
	Linked   []PageMention `json:"linked"`
	Unlinked []PageMention `json:"unlinked"`
}

const (
	mentionSnippetCap = 3
	mentionPageCap    = 100
	mentionUnlinkCap  = 50
	snippetBefore     = 60
	snippetAfter      = 90
	// Titles shorter than this match too much ordinary text to be useful.
	minMentionTitleRunes = 3
)

// ErrMentionGone means the mention to link is no longer in that block.
var ErrMentionGone = errors.New("that mention is no longer on the page")

// blockText is a block's own inline text (no children), with page links
// written as their titles.
type blockText struct {
	runes []rune
	// links are the rune ranges written for page links, keyed by target id.
	links []linkSpan
	// plain are rune ranges that came from one unstyled-or-styled plain text
	// item outside any link: the only places a mention can be linked in place.
	plain []runeSpan
}

type runeSpan struct{ start, end int }

type linkSpan struct {
	runeSpan
	pageID string
}

// GetPageMentions returns the linked and unlinked mentions of pageID.
func (s *Store) GetPageMentions(workspaceID, pageID string) (PageMentions, error) {
	out := PageMentions{Linked: []PageMention{}, Unlinked: []PageMention{}}
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return out, err
	}
	titles := map[string]string{}
	rows, err := ws.DB.Query(`SELECT id,title FROM pages WHERE deleted_at IS NULL`)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var id, title string
		if err := rows.Scan(&id, &title); err != nil {
			rows.Close()
			return out, err
		}
		titles[id] = title
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	target, ok := titles[pageID]
	if !ok {
		return out, nil
	}

	linked, err := ws.DB.Query(`SELECT `+metaColumnsP+`, p.doc_json
		FROM page_links l JOIN pages p ON p.id=l.source_page_id
		WHERE l.target_page_id=? AND p.deleted_at IS NULL AND p.id<>?
		ORDER BY p.updated_at DESC LIMIT ?`, pageID, pageID, mentionPageCap)
	if err != nil {
		return out, err
	}
	for linked.Next() {
		var p PageMeta
		var doc string
		if err := linked.Scan(append(metaDest(&p), &doc)...); err != nil {
			linked.Close()
			return out, err
		}
		mention := PageMention{Page: p, Snippets: []MentionSnippet{}}
		eachBlockText(doc, titles, func(id string, text blockText) {
			for _, span := range text.links {
				if span.pageID != pageID {
					continue
				}
				mention.Count++
				if len(mention.Snippets) < mentionSnippetCap {
					mention.Snippets = append(mention.Snippets, cutSnippet(id, text.runes, span.runeSpan))
				}
			}
		})
		// A database block, or a link the text walk can't see, still counts.
		out.Linked = append(out.Linked, mention)
	}
	linked.Close()
	if err := linked.Err(); err != nil {
		return out, err
	}

	needle := []rune(strings.TrimSpace(target))
	if len(needle) < minMentionTitleRunes || strings.EqualFold(string(needle), "Untitled") {
		return out, nil
	}
	// lower() and instr() narrow the scan; Go does the real, Unicode-aware match.
	cands, err := ws.DB.Query(`SELECT `+metaColumns+`, doc_json FROM pages
		WHERE deleted_at IS NULL AND id<>? AND kind<>'folder'
			AND instr(lower(text_content), lower(?))>0
		ORDER BY updated_at DESC LIMIT 400`, pageID, string(needle))
	if err != nil {
		return out, err
	}
	defer cands.Close()
	for cands.Next() {
		var p PageMeta
		var doc string
		if err := cands.Scan(append(metaDest(&p), &doc)...); err != nil {
			return out, err
		}
		mention := PageMention{Page: p, Snippets: []MentionSnippet{}}
		eachBlockText(doc, titles, func(id string, text blockText) {
			for _, span := range findMentions(text, needle) {
				mention.Count++
				if len(mention.Snippets) < mentionSnippetCap {
					snip := cutSnippet(id, text.runes, span)
					snip.Linkable = text.inPlain(span)
					mention.Snippets = append(mention.Snippets, snip)
				}
			}
		})
		if mention.Count == 0 {
			continue
		}
		out.Unlinked = append(out.Unlinked, mention)
		if len(out.Unlinked) >= mentionUnlinkCap {
			break
		}
	}
	return out, cands.Err()
}

// LinkMention turns the first unlinked mention of targetPageID's title in one
// block of sourcePageID into a page link. It saves through SavePage, so the
// page gets a new revision, links and search text like any edit.
func (s *Store) LinkMention(workspaceID, sourcePageID, blockID, targetPageID string) (SaveResult, error) {
	ws, err := s.workspace(workspaceID)
	if err != nil {
		return SaveResult{}, err
	}
	var title string
	if err := ws.DB.QueryRow(`SELECT title FROM pages WHERE id=? AND deleted_at IS NULL`, targetPageID).Scan(&title); err != nil {
		return SaveResult{}, err
	}
	needle := []rune(strings.TrimSpace(title))
	if len(needle) < minMentionTitleRunes {
		return SaveResult{}, ErrMentionGone
	}
	doc, err := s.OpenPage(workspaceID, sourcePageID)
	if err != nil {
		return SaveResult{}, err
	}
	next, ok, err := linkFirstMention(doc.DocJSON, blockID, targetPageID, needle)
	if err != nil {
		return SaveResult{}, err
	}
	if !ok {
		return SaveResult{}, ErrMentionGone
	}
	return s.SavePage(workspaceID, sourcePageID, next, doc.Revision)
}

// eachBlockText calls fn with every block's own text, depth first.
func eachBlockText(docJSON string, titles map[string]string, fn func(blockID string, text blockText)) {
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
			id, _ := block["id"].(string)
			var text blockText
			text.collect(block["content"], titles, false, 0)
			if len(text.runes) > 0 {
				fn(id, text)
			}
			if children, ok := block["children"].([]any); ok {
				walk(children, depth+1)
			}
		}
	}
	walk(blocks, 0)
}

func (b *blockText) collect(content any, titles map[string]string, inLink bool, depth int) {
	if depth > 40 {
		return
	}
	switch c := content.(type) {
	case string:
		b.write(c, !inLink)
	case []any:
		for _, item := range c {
			b.collect(item, titles, inLink, depth)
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
			start := len(b.runes)
			b.write(title, false)
			b.links = append(b.links, linkSpan{runeSpan{start, len(b.runes)}, id})
			return
		case "link":
			href, _ := c["href"].(string)
			if strings.HasPrefix(href, "noteral-page://") {
				start := len(b.runes)
				b.collect(c["content"], titles, true, depth+1)
				b.links = append(b.links, linkSpan{runeSpan{start, len(b.runes)}, strings.TrimPrefix(href, "noteral-page://")})
				return
			}
			b.collect(c["content"], titles, true, depth+1)
			return
		}
		if t, ok := c["text"].(string); ok {
			b.write(t, !inLink && typ == "text")
		}
		if inner, ok := c["content"]; ok {
			b.collect(inner, titles, inLink, depth+1)
		}
		if rows, ok := c["rows"].([]any); ok {
			for _, row := range rows {
				if r, ok := row.(map[string]any); ok {
					if cells, ok := r["cells"].([]any); ok {
						for _, cell := range cells {
							b.write(" ", false)
							b.collect(cell, titles, true, depth+1)
						}
					}
				}
			}
		}
	}
}

func (b *blockText) write(s string, plain bool) {
	start := len(b.runes)
	b.runes = append(b.runes, []rune(s)...)
	if plain && len(b.runes) > start {
		b.plain = append(b.plain, runeSpan{start, len(b.runes)})
	}
}

func (b blockText) inPlain(span runeSpan) bool {
	for _, p := range b.plain {
		if span.start >= p.start && span.end <= p.end {
			return true
		}
	}
	return false
}

func (b blockText) inLink(span runeSpan) bool {
	for _, l := range b.links {
		if span.start < l.end && span.end > l.start {
			return true
		}
	}
	return false
}

// findMentions returns whole-word, case-insensitive matches of needle that
// are not part of a link.
func findMentions(text blockText, needle []rune) []runeSpan {
	var out []runeSpan
	hay := text.runes
	n := len(needle)
	for i := 0; i+n <= len(hay); i++ {
		if !runesEqualFold(hay[i:i+n], needle) {
			continue
		}
		if i > 0 && isWordRune(hay[i-1]) || i+n < len(hay) && isWordRune(hay[i+n]) {
			continue
		}
		span := runeSpan{i, i + n}
		if text.inLink(span) {
			continue
		}
		out = append(out, span)
		i += n - 1
	}
	return out
}

func runesEqualFold(a, b []rune) bool {
	for i := range a {
		if unicode.ToLower(a[i]) != unicode.ToLower(b[i]) {
			return false
		}
	}
	return true
}

func isWordRune(r rune) bool { return unicode.IsLetter(r) || unicode.IsDigit(r) || r == '_' }

func cutSnippet(blockID string, text []rune, span runeSpan) MentionSnippet {
	start := span.start - snippetBefore
	before := ""
	if start > 0 {
		// Start on a word boundary so the snippet doesn't open mid-word.
		for start < span.start && !unicode.IsSpace(text[start-1]) {
			start++
		}
		before = "…"
	} else {
		start = 0
	}
	end := span.end + snippetAfter
	after := ""
	if end < len(text) {
		for end > span.end && !unicode.IsSpace(text[end]) {
			end--
		}
		after = "…"
	} else {
		end = len(text)
	}
	return MentionSnippet{
		BlockID: blockID,
		Before:  before + strings.TrimLeft(string(text[start:span.start]), " \n"),
		Match:   string(text[span.start:span.end]),
		After:   strings.TrimRight(string(text[span.end:end]), " \n") + after,
	}
}

// linkFirstMention rewrites docJSON so the first whole-word mention of needle
// inside one plain text item of block blockID becomes a page link.
func linkFirstMention(docJSON, blockID, pageID string, needle []rune) (string, bool, error) {
	var blocks []any
	dec := json.NewDecoder(strings.NewReader(docJSON))
	dec.UseNumber() // keep numbers exactly as written
	if err := dec.Decode(&blocks); err != nil {
		return "", false, err
	}
	block := findBlock(blocks, blockID, 0)
	if block == nil {
		return "", false, nil
	}
	content, ok := block["content"].([]any)
	if !ok {
		return "", false, nil
	}
	for i, item := range content {
		m, ok := item.(map[string]any)
		if !ok || m["type"] != "text" {
			continue
		}
		raw, _ := m["text"].(string)
		runes := []rune(raw)
		spans := findMentions(blockText{runes: runes}, needle)
		if len(spans) == 0 {
			continue
		}
		span := spans[0]
		var parts []any
		if span.start > 0 {
			parts = append(parts, textLike(m, string(runes[:span.start])))
		}
		parts = append(parts, map[string]any{"type": "pageLink", "props": map[string]any{"pageId": pageID}})
		if span.end < len(runes) {
			parts = append(parts, textLike(m, string(runes[span.end:])))
		}
		next := append(append(append([]any{}, content[:i]...), parts...), content[i+1:]...)
		block["content"] = next
		raw2, err := json.Marshal(blocks)
		if err != nil {
			return "", false, err
		}
		return string(raw2), true, nil
	}
	return "", false, nil
}

func textLike(item map[string]any, text string) map[string]any {
	out := make(map[string]any, len(item))
	for k, v := range item {
		out[k] = v
	}
	out["text"] = text
	return out
}

func findBlock(items []any, id string, depth int) map[string]any {
	if depth > 80 || id == "" {
		return nil
	}
	for _, item := range items {
		block, ok := item.(map[string]any)
		if !ok {
			continue
		}
		if block["id"] == id {
			return block
		}
		if children, ok := block["children"].([]any); ok {
			if found := findBlock(children, id, depth+1); found != nil {
				return found
			}
		}
	}
	return nil
}
