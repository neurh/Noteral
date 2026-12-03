package web

import (
	"html/template"
	"regexp"
	"strings"
)

// Pages in the in-app browser follow the app's light or dark theme, not the
// system's: the app names its theme in the frame address (scheme=dark|light),
// and the page's own dark-mode support is switched on or off to match.
//
// A site says it supports both with `@media (prefers-color-scheme: …)` rules
// and `color-scheme: light dark`. The frame handler and the resource proxy
// rewrite those in the page's markup and stylesheets before the browser sees
// them, and the bridge does the same for media queries scripts ask about and
// styles they insert. Sites without a dark theme are left as they are.

// colorSchemeQuery matches the media feature in any media query list.
var colorSchemeQuery = regexp.MustCompile(`(?i)\(\s*prefers-color-scheme\s*:\s*(dark|light|no-preference)\s*\)`)

// colorSchemeBoth matches a declaration that lets the browser pick either
// scheme, in CSS (`color-scheme: light dark`) or a meta tag's content.
var colorSchemeBoth = regexp.MustCompile(`(?i)(color-scheme\s*:\s*)(light\s+dark|dark\s+light)\b`)

// Stand-ins that are always true and never true, valid wherever a media
// feature is (including after `not` and inside `and` chains).
const (
	mediaAlways = "(min-width:0px)"
	mediaNever  = "(min-width:100000px)"
)

// validScheme returns "dark" or "light", or "" for anything else.
func validScheme(scheme string) string {
	switch strings.ToLower(strings.TrimSpace(scheme)) {
	case "dark":
		return "dark"
	case "light":
		return "light"
	}
	return ""
}

// forceColorScheme rewrites CSS so it renders as if the system preferred
// `scheme`. With no scheme it returns the CSS unchanged.
func forceColorScheme(css []byte, scheme string) []byte {
	if scheme == "" {
		return css
	}
	css = colorSchemeQuery.ReplaceAllFunc(css, func(match []byte) []byte {
		want := strings.ToLower(string(colorSchemeQuery.FindSubmatch(match)[1]))
		if want == scheme {
			return []byte(mediaAlways)
		}
		return []byte(mediaNever)
	})
	return colorSchemeBoth.ReplaceAll(css, []byte("${1}"+scheme))
}

var (
	styleBlock = regexp.MustCompile(`(?is)(<style\b[^>]*>)(.*?)(</style\s*>)`)
	mediaAttr  = regexp.MustCompile(`(?is)(\smedia\s*=\s*)("[^"]*"|'[^']*')`)
	metaTag    = regexp.MustCompile(`(?is)<meta\b[^>]*>`)
	metaName   = regexp.MustCompile(`(?is)\sname\s*=\s*["']?color-scheme["'\s/>]`)
	metaValue  = regexp.MustCompile(`(?is)(\scontent\s*=\s*)("[^"]*"|'[^']*'|[^\s"'>]+)`)
)

// forceMarkupColorScheme does the same for a page's markup: its <style>
// blocks, media attributes (<link media>, <source media>, theme-color metas)
// and a color-scheme meta tag that offers both schemes. Text on the page is
// never touched, so an article about the media query still reads right.
func forceMarkupColorScheme(body []byte, scheme string) []byte {
	if scheme == "" {
		return body
	}
	body = styleBlock.ReplaceAllFunc(body, func(match []byte) []byte {
		parts := styleBlock.FindSubmatch(match)
		out := append([]byte{}, parts[1]...)
		out = append(out, forceColorScheme(parts[2], scheme)...)
		return append(out, parts[3]...)
	})
	body = markupTag.ReplaceAllFunc(body, func(tag []byte) []byte { return forceTagMedia(tag, scheme) })
	body = otherMediaTag.ReplaceAllFunc(body, func(tag []byte) []byte { return forceTagMedia(tag, scheme) })
	return metaTag.ReplaceAllFunc(body, func(tag []byte) []byte {
		if !metaName.Match(tag) {
			return forceTagMedia(tag, scheme)
		}
		return metaValue.ReplaceAllFunc(tag, func(attr []byte) []byte {
			parts := metaValue.FindSubmatch(attr)
			value := strings.Trim(string(parts[2]), `"'`)
			words := strings.Fields(strings.ToLower(value))
			if !contains(words, "light") || !contains(words, "dark") {
				return attr
			}
			return []byte(string(parts[1]) + `"` + template.HTMLEscapeString(scheme) + `"`)
		})
	})
}

// Tags besides the ones rewriteMarkup already visits that can carry media.
var otherMediaTag = regexp.MustCompile(`(?is)<style\b[^>]*>`)

func forceTagMedia(tag []byte, scheme string) []byte {
	if !colorSchemeQuery.Match(tag) {
		return tag
	}
	return mediaAttr.ReplaceAllFunc(tag, func(attr []byte) []byte {
		parts := mediaAttr.FindSubmatch(attr)
		out := append([]byte{}, parts[1]...)
		return append(out, forceColorScheme(parts[2], scheme)...)
	})
}

func contains(list []string, want string) bool {
	for _, item := range list {
		if item == want {
			return true
		}
	}
	return false
}
