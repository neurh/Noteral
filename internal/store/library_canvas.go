package store

import (
	"encoding/json"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"noteral/internal/blocknote"
)

// The Library reads a canvas from its cards, not from the blocks search and
// export see it as, so every item carries the card's id (opening it selects
// the card) and cards with no block form (embeds, plugin cards) still count.

var (
	// [label](url) and ![alt](url), with an optional "title".
	mdLinkPattern = regexp.MustCompile(`(!?)\[([^\]\n]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)`)
	bareURLPattern = regexp.MustCompile(`(?i)\b(?:https?://|mailto:)[^\s<>()\[\]"'` + "`" + `]+`)
	mdLinePrefix   = regexp.MustCompile(`^(?:#{1,6}\s+|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+|>\s*)`)
	mdEmphasis     = strings.NewReplacer("**", "", "__", "", "~~", "", "`", "")
)

var embedProviders = map[string]string{
	"youtube.com": "YouTube", "youtu.be": "YouTube", "youtube-nocookie.com": "YouTube",
	"vimeo.com": "Vimeo", "player.vimeo.com": "Vimeo",
	"loom.com": "Loom",
	"spotify.com": "Spotify", "open.spotify.com": "Spotify",
	"figma.com": "Figma",
}

// collectCanvasLibrary collects one canvas: a "canvas" item with its card
// count, then its cards in reading order (top to bottom, left to right).
func collectCanvasLibrary(docJSON, assetPrefix string, emit func(LibraryItem)) bool {
	var doc struct {
		Type  string           `json:"type"`
		Nodes []map[string]any `json:"nodes"`
	}
	if err := json.Unmarshal([]byte(docJSON), &doc); err != nil || doc.Type != blocknote.CanvasDocType {
		return false
	}
	type placed struct {
		x, y float64
		node map[string]any
	}
	list := make([]placed, 0, len(doc.Nodes))
	cards := 0
	for _, node := range doc.Nodes {
		if node == nil {
			continue
		}
		if typ, _ := node["type"].(string); typ != "draw" {
			cards++
		}
		x, _ := node["x"].(float64)
		y, _ := node["y"].(float64)
		list = append(list, placed{x: x, y: y, node: node})
	}
	sort.SliceStable(list, func(i, j int) bool {
		if list[i].y != list[j].y {
			return list[i].y < list[j].y
		}
		return list[i].x < list[j].x
	})
	// Detail is the card count, so the Canvases collection can show it
	// without opening every canvas.
	emit(LibraryItem{Kind: "canvas", Detail: strconv.Itoa(cards)})
	for _, p := range list {
		collectCanvasNode(p.node, assetPrefix, emit)
	}
	return true
}

func collectCanvasNode(node map[string]any, assetPrefix string, emit func(LibraryItem)) {
	str := func(key string) string {
		v, _ := node[key].(string)
		return strings.TrimSpace(v)
	}
	typ := str("type")
	id := str("id")
	switch typ {
	case "text", "note", "shape":
		text, _ := node["text"].(string)
		if typ != "shape" && strings.TrimSpace(text) != "" {
			plain := markdownPlain(text)
			title := plain
			if i := strings.IndexByte(plain, '\n'); i >= 0 {
				title = plain[:i]
			}
			emit(LibraryItem{Kind: "note", BlockID: id, Title: title, Text: plain, Detail: typ, Color: str("color")})
		}
		collectMarkdownLinks(text, id, assetPrefix, emit)
	case "image":
		if u := str("url"); u != "" {
			name := str("name")
			emit(LibraryItem{Kind: "image", BlockID: id, URL: assetURL(u, assetPrefix), Title: firstNonEmpty(name, fileName(u)), Detail: fileType(firstNonEmpty(name, u))})
		}
	case "link":
		u := str("url")
		if u == "" {
			return
		}
		if isExternalLink(u) {
			emit(LibraryItem{Kind: "link", BlockID: id, URL: u, Title: firstNonEmpty(str("title"), u)})
			return
		}
		// A card pointing at a stored file (no web address) is an attachment.
		if !strings.Contains(u, "://") && !strings.HasPrefix(strings.ToLower(u), "noteral") {
			emit(LibraryItem{Kind: fileKind(u), BlockID: id, URL: assetURL(u, assetPrefix), Title: firstNonEmpty(str("title"), str("name"), fileName(u)), Detail: fileType(u)})
		}
	case "embed":
		if u := str("url"); isExternalLink(u) {
			emit(LibraryItem{Kind: "link", BlockID: id, URL: u, Title: firstNonEmpty(str("title"), u), Detail: embedProvider(u)})
		}
	case "custom":
		kind := str("cardType")
		if kind == "" {
			return
		}
		data := ""
		if raw, ok := node["data"]; ok && raw != nil {
			if b, err := json.Marshal(raw); err == nil {
				data = string(b)
			}
		}
		emit(LibraryItem{Kind: "custom", BlockID: id, Title: firstNonEmpty(str("title"), str("name")), Detail: kind, Text: data})
	}
}

// collectMarkdownLinks emits the web links and images written in a card's
// Markdown, each address once per card.
func collectMarkdownLinks(text, id, assetPrefix string, emit func(LibraryItem)) {
	if strings.TrimSpace(text) == "" {
		return
	}
	seen := map[string]bool{}
	for _, m := range mdLinkPattern.FindAllStringSubmatch(text, -1) {
		image, label, href := m[1] == "!", strings.TrimSpace(m[2]), strings.TrimSpace(m[3])
		if seen[href] {
			continue
		}
		switch {
		case image && href != "":
			seen[href] = true
			emit(LibraryItem{Kind: "image", BlockID: id, URL: assetURL(href, assetPrefix), Title: firstNonEmpty(label, fileName(href)), Detail: fileType(href)})
		case isExternalLink(href):
			seen[href] = true
			emit(LibraryItem{Kind: "link", BlockID: id, URL: href, Title: label})
		}
	}
	// Bare addresses outside the [..](..) links already taken.
	rest := mdLinkPattern.ReplaceAllString(text, " ")
	for _, href := range bareURLPattern.FindAllString(rest, -1) {
		href = strings.TrimRight(href, ".,;:!?*_~")
		if !isExternalLink(href) || seen[href] {
			continue
		}
		seen[href] = true
		emit(LibraryItem{Kind: "link", BlockID: id, URL: href})
	}
}

// markdownPlain is a card's Markdown as plain lines: link labels kept,
// list, heading and emphasis marks dropped, blank lines removed.
func markdownPlain(text string) string {
	text = mdLinkPattern.ReplaceAllStringFunc(text, func(s string) string {
		m := mdLinkPattern.FindStringSubmatch(s)
		if m[1] == "!" {
			return m[2]
		}
		return firstNonEmpty(m[2], m[3])
	})
	var out []string
	for _, line := range strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n") {
		line = strings.TrimSpace(mdEmphasis.Replace(mdLinePrefix.ReplaceAllString(strings.TrimSpace(line), "")))
		if line != "" {
			out = append(out, line)
		}
	}
	return strings.Join(out, "\n")
}

func embedProvider(u string) string {
	parsed, err := url.Parse(u)
	if err != nil {
		return ""
	}
	host := strings.TrimPrefix(strings.TrimPrefix(strings.ToLower(parsed.Hostname()), "www."), "m.")
	if name, ok := embedProviders[host]; ok {
		return name
	}
	if i := strings.IndexByte(host, '.'); i >= 0 {
		return embedProviders[host[i+1:]]
	}
	return ""
}

var mediaKinds = map[string]string{
	"pdf": "pdf",
	"mp4": "video", "webm": "video", "mov": "video", "m4v": "video", "ogv": "video",
	"mp3": "audio", "wav": "audio", "ogg": "audio", "m4a": "audio", "flac": "audio", "aac": "audio",
	"png": "image", "jpg": "image", "jpeg": "image", "gif": "image", "webp": "image", "svg": "image", "avif": "image",
}

func fileKind(u string) string {
	if kind, ok := mediaKinds[fileType(u)]; ok {
		return kind
	}
	return "file"
}
