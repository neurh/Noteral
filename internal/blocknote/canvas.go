package blocknote

import (
	"encoding/json"
	"regexp"
	"sort"
	"strings"
)

// CanvasDocType marks a canvas page body: {"type":"canvas","version":1,"nodes":[…],"edges":[…]}.
const CanvasDocType = "canvas"

// EmptyCanvas is the body of a new canvas page.
func EmptyCanvas() string {
	return `{"type":"canvas","version":1,"nodes":[],"edges":[]}`
}

// IsCanvasDocument reports whether raw is a canvas body rather than a block array.
func IsCanvasDocument(raw string) bool {
	trimmed := strings.TrimSpace(raw)
	if !strings.HasPrefix(trimmed, "{") {
		return false
	}
	v, err := decodeObject(trimmed)
	if err != nil {
		return false
	}
	typ, _ := v["type"].(string)
	return typ == CanvasDocType
}

// canvasCardCount returns the number of nodes when raw is a canvas body.
func canvasCardCount(raw string) (int, bool) {
	if !IsCanvasDocument(raw) {
		return 0, false
	}
	v, err := decodeObject(strings.TrimSpace(raw))
	if err != nil {
		return 0, false
	}
	nodes, _ := v["nodes"].([]any)
	return len(nodes), true
}

var canvasPageHref = regexp.MustCompile(`(?i)(?:noteral://page/|noteral-page://)([A-Za-z0-9_-]+)`)

// canvasBlocks turns a canvas body into read-only blocks in reading order (top
// to bottom, then left to right), so search, backlinks, assets, tags, history
// and Markdown export read a canvas like any page. The canvas itself is never
// rewritten from these blocks.
func canvasBlocks(doc map[string]any) ([]any, bool) {
	typ, _ := doc["type"].(string)
	if typ != CanvasDocType {
		return nil, false
	}
	nodes, _ := doc["nodes"].([]any)
	type placed struct {
		x, y float64
		node map[string]any
	}
	list := make([]placed, 0, len(nodes))
	for _, item := range nodes {
		node, ok := item.(map[string]any)
		if !ok {
			continue
		}
		x, _ := number(node["x"])
		y, _ := number(node["y"])
		list = append(list, placed{x: x, y: y, node: node})
	}
	sort.SliceStable(list, func(i, j int) bool {
		if list[i].y != list[j].y {
			return list[i].y < list[j].y
		}
		return list[i].x < list[j].x
	})
	blocks := []any{}
	for _, p := range list {
		blocks = append(blocks, canvasNodeBlocks(p.node)...)
	}
	edges, _ := doc["edges"].([]any)
	for _, item := range edges {
		edge, ok := item.(map[string]any)
		if !ok {
			continue
		}
		if label, _ := edge["label"].(string); strings.TrimSpace(label) != "" {
			blocks = append(blocks, paragraph(textRuns(label)))
		}
	}
	return blocks, true
}

func canvasNodeBlocks(node map[string]any) []any {
	typ, _ := node["type"].(string)
	switch typ {
	case "text", "note", "shape":
		text, _ := node["text"].(string)
		return markdownLines(text)
	case "group":
		label, _ := node["label"].(string)
		if strings.TrimSpace(label) == "" {
			return nil
		}
		return []any{block("heading", map[string]any{"level": 2}, textRuns(label))}
	case "page":
		id, _ := node["pageId"].(string)
		if id == "" {
			return nil
		}
		return []any{paragraph([]any{map[string]any{"type": "pageLink", "props": map[string]any{"pageId": id}}})}
	case "image":
		url, _ := node["url"].(string)
		if url == "" {
			return nil
		}
		name, _ := node["name"].(string)
		return []any{block("image", map[string]any{"url": url, "name": name, "caption": name}, nil)}
	case "link":
		url, _ := node["url"].(string)
		if url == "" {
			return nil
		}
		title, _ := node["title"].(string)
		if strings.TrimSpace(title) == "" {
			title = url
		}
		return []any{paragraph([]any{map[string]any{"type": "link", "href": url, "content": textRuns(title)}})}
	}
	return nil
}

// markdownLines maps a card's Markdown, line by line, onto the few block types
// export and search care about. Inline Markdown stays as written.
func markdownLines(text string) []any {
	var out []any
	for _, line := range strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n") {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" {
			continue
		}
		switch {
		case strings.HasPrefix(trimmed, "### "):
			out = append(out, block("heading", map[string]any{"level": 3}, inlineWithLinks(trimmed[4:])))
		case strings.HasPrefix(trimmed, "## "):
			out = append(out, block("heading", map[string]any{"level": 2}, inlineWithLinks(trimmed[3:])))
		case strings.HasPrefix(trimmed, "# "):
			out = append(out, block("heading", map[string]any{"level": 1}, inlineWithLinks(trimmed[2:])))
		case strings.HasPrefix(trimmed, "- [ ] "), strings.HasPrefix(trimmed, "- [x] "), strings.HasPrefix(trimmed, "- [X] "):
			checked := trimmed[3] != ' '
			out = append(out, block("checkListItem", map[string]any{"checked": checked}, inlineWithLinks(trimmed[6:])))
		case strings.HasPrefix(trimmed, "- "), strings.HasPrefix(trimmed, "* "):
			out = append(out, block("bulletListItem", nil, inlineWithLinks(trimmed[2:])))
		case strings.HasPrefix(trimmed, "> "):
			out = append(out, block("quote", nil, inlineWithLinks(trimmed[2:])))
		default:
			out = append(out, paragraph(inlineWithLinks(trimmed)))
		}
	}
	return out
}

// inlineWithLinks keeps a line's text and adds a link run for every page link
// in it, so a canvas card linking a page counts as a backlink.
func inlineWithLinks(text string) []any {
	runs := textRuns(text)
	for _, match := range canvasPageHref.FindAllStringSubmatch(text, -1) {
		runs = append(runs, map[string]any{"type": "link", "href": "noteral://page/" + match[1], "content": []any{}})
	}
	return runs
}

func textRuns(text string) []any {
	return []any{map[string]any{"type": "text", "text": text, "styles": map[string]any{}}}
}

func paragraph(content []any) map[string]any {
	return block("paragraph", nil, content)
}

func block(typ string, props map[string]any, content []any) map[string]any {
	if props == nil {
		props = map[string]any{}
	}
	if content == nil {
		content = []any{}
	}
	return map[string]any{"type": typ, "props": props, "content": content, "children": []any{}}
}

func decodeObject(raw string) (map[string]any, error) {
	var v map[string]any
	err := json.Unmarshal([]byte(raw), &v)
	return v, err
}
