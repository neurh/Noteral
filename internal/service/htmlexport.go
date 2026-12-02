package service

import (
	"encoding/base64"
	"html"
	"net/url"
	"os"
	"path"
	"regexp"
	"strings"

	"noteral/internal/assets"
)

// maxInlineAsset is the largest image an HTML export embeds; bigger files keep
// their original reference rather than bloating the page.
const maxInlineAsset = 25 << 20

// ExportPageHTML saves a page as one self-contained HTML file. bodyHTML is the
// page body the renderer built from the editor; workspace images in it are
// embedded as data: URIs so the file opens anywhere.
func (s *AppService) ExportPageHTML(workspaceID, pageID, bodyHTML string) (ExportResult, error) {
	doc, err := s.store.LoadPageForExport(workspaceID, pageID)
	if err != nil {
		return ExportResult{}, err
	}
	title := strings.TrimSpace(doc.Title)
	if title == "" {
		title = "Untitled"
	}
	file, err := s.saveDialog("Export page as HTML", title+".html", "HTML", "*.html")
	if err != nil || file == "" {
		return ExportResult{Path: file}, err
	}
	file = withPatternExt(file, "*.html")
	body := inlineAssets(bodyHTML, func(rel string) ([]byte, string, bool) {
		return s.readAssetForInline(workspaceID, rel)
	}, workspaceID)
	if err := os.WriteFile(file, []byte(htmlDocument(title, body)), 0o644); err != nil {
		return ExportResult{}, err
	}
	return ExportResult{Path: file}, nil
}

func (s *AppService) readAssetForInline(workspaceID, rel string) ([]byte, string, bool) {
	abs, err := s.assets.Resolve(workspaceID, rel)
	if err != nil {
		return nil, "", false
	}
	info, err := os.Stat(abs)
	if err != nil || info.Size() > maxInlineAsset {
		return nil, "", false
	}
	data, err := os.ReadFile(abs)
	if err != nil {
		return nil, "", false
	}
	return data, assets.ContentType(path.Ext(abs)), true
}

var (
	imgSrcPattern  = regexp.MustCompile(`(?is)(<img\b[^>]*?\ssrc\s*=\s*)("[^"]*"|'[^']*'|[^\s>]+)`)
	appLinkPattern = regexp.MustCompile(`(?is)(<a\b[^>]*?)\s+href\s*=\s*("noteral(?:-page)?://[^"]*"|'noteral(?:-page)?://[^']*')`)
)

// inlineAssets replaces the src of each <img> that points at a workspace asset
// with a data: URI. read returns an asset's bytes and media type by its
// workspace-relative path. Web, data: and unreadable references are left as
// they are. Links to other Noteral pages lose their href (they mean nothing
// outside the app) but keep their text.
func inlineAssets(body string, read func(rel string) ([]byte, string, bool), workspaceID string) string {
	body = imgSrcPattern.ReplaceAllStringFunc(body, func(tag string) string {
		m := imgSrcPattern.FindStringSubmatch(tag)
		raw := strings.Trim(m[2], `"'`)
		rel, ok := assetPathFromSrc(html.UnescapeString(raw), workspaceID)
		if !ok {
			return tag
		}
		data, mime, ok := read(rel)
		if !ok || !strings.HasPrefix(mime, "image/") {
			return tag
		}
		uri := "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(data)
		return m[1] + `"` + uri + `"`
	})
	return appLinkPattern.ReplaceAllString(body, "$1")
}

// assetPathFromSrc turns an image src from the editor ("/__assets/<ws>/assets/…",
// "./assets/…" or "assets/…") into a workspace-relative asset path.
func assetPathFromSrc(src, workspaceID string) (string, bool) {
	src = strings.TrimSpace(src)
	if src == "" || strings.Contains(src, "://") || strings.HasPrefix(src, "data:") || strings.HasPrefix(src, "blob:") || strings.HasPrefix(src, "//") {
		return "", false
	}
	if i := strings.IndexAny(src, "?#"); i >= 0 {
		src = src[:i]
	}
	escaped := strings.HasPrefix(src, "/__assets/")
	if escaped {
		prefix := "/__assets/" + url.PathEscape(workspaceID) + "/"
		if !strings.HasPrefix(src, prefix) {
			return "", false
		}
		src = strings.TrimPrefix(src, prefix)
	}
	if escaped || strings.Contains(src, "%") {
		unescaped, err := url.PathUnescape(src)
		if err != nil {
			return "", false
		}
		src = unescaped
	}
	src = strings.TrimPrefix(src, "./")
	if strings.HasPrefix(src, "/") || src == "" {
		return "", false
	}
	for _, part := range strings.Split(src, "/") {
		if part == ".." {
			return "", false
		}
	}
	return src, true
}

// htmlDocument wraps an exported page body in a standalone document with a
// small reading stylesheet that also prints well.
func htmlDocument(title, body string) string {
	var b strings.Builder
	b.WriteString("<!doctype html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n")
	b.WriteString("<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n")
	b.WriteString("<meta name=\"generator\" content=\"Noteral\">\n")
	b.WriteString("<title>" + html.EscapeString(title) + "</title>\n")
	b.WriteString("<style>\n" + exportCSS + "</style>\n</head>\n<body>\n<main>\n")
	b.WriteString("<h1 class=\"page-title\">" + html.EscapeString(title) + "</h1>\n")
	b.WriteString(body)
	b.WriteString("\n</main>\n</body>\n</html>\n")
	return b.String()
}

const exportCSS = `:root { color-scheme: light dark; --text: #2c2822; --muted: #8b8174; --line: #e4dcd0; --soft: #efe9df; --accent: #b1533d; --bg: #f7f3ec; }
@media (prefers-color-scheme: dark) { :root { --text: #eee8de; --muted: #928878; --line: #332f29; --soft: #171512; --accent: #d4765c; --bg: #1d1b18; } }
* { box-sizing: border-box; }
body { margin: 0; color: var(--text); background: var(--bg); font: 17px/1.7 "Newsreader", Georgia, "Times New Roman", serif; }
main { max-width: 760px; margin: 0 auto; padding: 56px 24px 96px; overflow-wrap: break-word; }
h1, h2, h3, th, figcaption { font-family: "Inter", system-ui, -apple-system, "Segoe UI", sans-serif; }
.page-title { font-size: 2.25em; line-height: 1.2; margin: 0 0 0.6em; }
h1, h2, h3 { line-height: 1.3; margin: 1.4em 0 0.4em; }
p { margin: 0.35em 0; }
a { color: var(--accent); }
img, video { max-width: 100%; height: auto; border-radius: 4px; }
figure { margin: 1em 0; }
figcaption { color: var(--muted); font-size: 0.875em; }
blockquote { margin: 0.6em 0; padding: 0 0 0 1em; border-left: 3px solid var(--line); color: var(--muted); }
code { font: 0.875em/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; background: var(--soft); padding: 0.1em 0.3em; border-radius: 4px; }
pre { background: var(--soft); padding: 14px 16px; border-radius: 6px; overflow-x: auto; }
pre code { background: none; padding: 0; }
table { border-collapse: collapse; margin: 1em 0; display: block; overflow-x: auto; }
th, td { border: 1px solid var(--line); padding: 6px 10px; text-align: left; vertical-align: top; }
th { background: var(--soft); }
hr { border: 0; border-top: 1px solid var(--line); margin: 1.5em 0; }
ul, ol { padding-left: 1.6em; }
input[type="checkbox"] { margin-right: 0.45em; }
[data-content-type="callout"], .callout { background: var(--soft); border-radius: 6px; padding: 12px 16px; margin: 0.6em 0; }
@media print { body { background: #fff; color: #000; } main { max-width: none; padding: 0; } a { color: inherit; } pre, table, img, blockquote { break-inside: avoid; } }
`
