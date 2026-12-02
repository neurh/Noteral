package store

import (
	"strings"
	"unicode"
)

// searchTerm is one word or quoted phrase from a search box query.
type searchTerm struct {
	text   string // the words, as typed (punctuation already split off words)
	phrase bool   // "quoted": match these words in this order, no prefix
	title  bool   // title:word — match the page title only
	negate bool   // -word — leave out pages that contain it
	orNext bool   // joined to the next term by OR
}

// searchQuery is a parsed query: terms plus folder scopes (in:Folder) and
// tags (tag:name or #name; -tag:name leaves pages with that tag out). Tags are
// lowercased, without the #, and do not count toward maxSearchTerms.
type searchQuery struct {
	terms   []searchTerm
	folders []string
	tags    []string
	notTags []string
}

const maxSearchTerms = 12

// parseSearchQuery understands a small, forgiving syntax:
//
//	word            pages containing a word starting with "word"
//	"exact phrase"  those words, in that order
//	-word, -"a b"   leave out pages containing it
//	a OR b          either one
//	title:word      the title must contain it (also title:"a b")
//	in:Folder       only pages inside that folder or page (also in:"Two words")
//	tag:name, #name pages carrying that #tag (inline or as a Tags property);
//	                a parent tag also matches its nested tags (tag:a finds #a/b)
//	-tag:name       leave out pages carrying that tag
//
// Anything it does not understand is searched as plain words, so a stray
// quote or colon never makes search fail.
func parseSearchQuery(query string) searchQuery {
	var q searchQuery
	runes := []rune(query)
	i := 0
	for i < len(runes) && len(q.terms) < maxSearchTerms {
		for i < len(runes) && unicode.IsSpace(runes[i]) {
			i++
		}
		if i >= len(runes) {
			break
		}
		negate := false
		if runes[i] == '-' && i+1 < len(runes) && !unicode.IsSpace(runes[i+1]) {
			negate = true
			i++
		}
		prefix := ""
		for _, p := range []string{"title:", "in:", "tag:"} {
			if hasPrefixFold(runes[i:], p) && i+len(p) < len(runes) && !unicode.IsSpace(runes[i+len(p)]) {
				prefix = p
				i += len([]rune(p))
				break
			}
		}
		var raw string
		quoted := false
		if runes[i] == '"' {
			end := i + 1
			for end < len(runes) && runes[end] != '"' {
				end++
			}
			raw = string(runes[i+1 : end])
			quoted = true
			i = end + 1
		} else {
			end := i
			for end < len(runes) && !unicode.IsSpace(runes[end]) {
				end++
			}
			raw = string(runes[i:end])
			i = end
		}
		raw = strings.TrimSpace(raw)
		if raw == "" {
			continue
		}
		if prefix == "in:" {
			if !negate {
				q.folders = append(q.folders, raw)
			}
			continue
		}
		if prefix == "tag:" || (!quoted && prefix == "" && strings.HasPrefix(raw, "#")) {
			if tag, ok := searchTag(raw); ok {
				if negate {
					q.notTags = append(q.notTags, tag)
				} else {
					q.tags = append(q.tags, tag)
				}
				continue
			}
			if prefix == "tag:" {
				// tag:"two words" and the like name no tag: ignore them.
				continue
			}
			// "#" alone or "#123": search the words as typed.
		}
		if !quoted && prefix == "" && !negate && raw == "OR" {
			if n := len(q.terms); n > 0 && !q.terms[n-1].negate {
				q.terms[n-1].orNext = true
			}
			continue
		}
		title := prefix == "title:"
		if quoted {
			words := searchWords(raw)
			if len(words) == 0 {
				continue
			}
			q.terms = append(q.terms, searchTerm{text: strings.Join(words, " "), phrase: len(words) > 1, title: title, negate: negate})
			continue
		}
		// Unquoted text splits on punctuation, like the index does: "foo-bar"
		// is two words, both required.
		for _, word := range searchWords(raw) {
			q.terms = append(q.terms, searchTerm{text: word, title: title, negate: negate})
		}
	}
	if len(q.terms) > maxSearchTerms {
		q.terms = q.terms[:maxSearchTerms]
	}
	// A trailing OR, or an OR before a left-out term, joins nothing.
	for n := range q.terms {
		if q.terms[n].orNext && (n+1 >= len(q.terms) || q.terms[n+1].negate) {
			q.terms[n].orNext = false
		}
	}
	return q
}

// searchTag normalizes a tag as typed in a query (#Work/, Work) to the form
// tags are compared in, and reports whether it is a valid tag name under the
// same rules findTags reads tags with.
func searchTag(raw string) (string, bool) {
	runes := []rune(strings.TrimPrefix(raw, "#"))
	for len(runes) > 0 && (runes[len(runes)-1] == '-' || runes[len(runes)-1] == '/') {
		runes = runes[:len(runes)-1]
	}
	if len(runes) == 0 || len(runes) > tagRuneCap || !tagStart(runes[0]) || !hasLetter(runes) {
		return "", false
	}
	for _, r := range runes {
		if !tagRune(r) {
			return "", false
		}
	}
	return strings.ToLower(string(runes)), true
}

func hasPrefixFold(runes []rune, prefix string) bool {
	p := []rune(prefix)
	if len(runes) < len(p) {
		return false
	}
	return strings.EqualFold(string(runes[:len(p)]), prefix)
}

func searchWords(text string) []string {
	return strings.FieldsFunc(text, func(r rune) bool { return !isWordRune(r) })
}

func (t searchTerm) fts() string {
	out := `"` + strings.ReplaceAll(t.text, `"`, `""`) + `"`
	if !t.phrase {
		out += "*"
	}
	if t.title {
		out = "title : " + out
	}
	return out
}

// positives are the terms a page must (or, joined by OR, may) contain.
func (q searchQuery) positives() []searchTerm {
	var out []searchTerm
	for _, t := range q.terms {
		if !t.negate {
			out = append(out, t)
		}
	}
	return out
}

func (q searchQuery) negatives() []searchTerm {
	var out []searchTerm
	for _, t := range q.terms {
		if t.negate {
			out = append(out, t)
		}
	}
	return out
}

// match is the FTS5 expression for the terms a page must contain, with OR
// runs grouped so "a b OR c" means a AND (b OR c), as people read it.
func (q searchQuery) match() string {
	pos := q.positives()
	var groups []string
	for i := 0; i < len(pos); {
		run := []string{pos[i].fts()}
		for pos[i].orNext && i+1 < len(pos) {
			i++
			run = append(run, pos[i].fts())
		}
		i++
		if len(run) == 1 {
			groups = append(groups, run[0])
		} else {
			groups = append(groups, "("+strings.Join(run, " OR ")+")")
		}
	}
	return strings.Join(groups, " AND ")
}

// exclude is the FTS5 expression matching pages to leave out ("" for none).
func (q searchQuery) exclude() string {
	var parts []string
	for _, t := range q.negatives() {
		parts = append(parts, t.fts())
	}
	return strings.Join(parts, " OR ")
}

// plain is the positive terms as text, for the LIKE fallback and snippets.
func (q searchQuery) plain() string {
	var parts []string
	for _, t := range q.positives() {
		parts = append(parts, t.text)
	}
	return strings.Join(parts, " ")
}

// firstMatchingBlock is the id of the first block whose text contains one of
// the body terms (as a word start, or the whole phrase), so opening a search
// result can scroll straight to it. "" when only the title matched.
func firstMatchingBlock(docJSON string, q searchQuery) string {
	var needles [][]rune
	for _, t := range q.positives() {
		if !t.title {
			needles = append(needles, []rune(strings.ToLower(t.text)))
		}
	}
	if len(needles) == 0 || docJSON == "" {
		return ""
	}
	found := ""
	eachBlockText(docJSON, nil, func(blockID string, text blockText) {
		if found != "" || blockID == "" {
			return
		}
		hay := []rune(strings.ToLower(collapseSpaces(string(text.runes))))
		for _, needle := range needles {
			if containsWordStart(hay, needle) {
				found = blockID
				return
			}
		}
	})
	return found
}

func collapseSpaces(s string) string { return strings.Join(strings.Fields(s), " ") }

// containsWordStart reports whether needle occurs in hay starting at a word
// boundary (the index matches word prefixes, so "plan" finds "planning").
func containsWordStart(hay, needle []rune) bool {
	n := len(needle)
	for i := 0; i+n <= len(hay); i++ {
		if i > 0 && isWordRune(hay[i-1]) {
			continue
		}
		if string(hay[i:i+n]) == string(needle) {
			return true
		}
	}
	return false
}
