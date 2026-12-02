package service

import (
	"strings"
	"testing"
)

func TestInlineAssets(t *testing.T) {
	files := map[string][]byte{
		"assets/2026/01/abc-photo one.png": []byte("PNG"),
		"assets/2026/01/doc.pdf":           []byte("PDF"),
	}
	var asked []string
	read := func(rel string) ([]byte, string, bool) {
		asked = append(asked, rel)
		data, ok := files[rel]
		if !ok {
			return nil, "", false
		}
		mime := "image/png"
		if strings.HasSuffix(rel, ".pdf") {
			mime = "application/pdf"
		}
		return data, mime, true
	}
	cases := []struct {
		name, in, want string
	}{
		{
			"workspace asset url",
			`<p>x</p><img alt="a" src="/__assets/ws1/assets/2026/01/abc-photo%20one.png" width="300">`,
			`<p>x</p><img alt="a" src="data:image/png;base64,UE5H" width="300">`,
		},
		{"relative path", `<img src="./assets/2026/01/abc-photo one.png">`, `<img src="data:image/png;base64,UE5H">`},
		{"single quotes", `<IMG SRC='assets/2026/01/abc-photo one.png'>`, `<IMG SRC="data:image/png;base64,UE5H">`},
		{"unquoted", `<img src=assets/2026/01/abc-photo%20one.png>`, `<img src="data:image/png;base64,UE5H">`},
		{"web image untouched", `<img src="https://example.com/a.png">`, `<img src="https://example.com/a.png">`},
		{"data uri untouched", `<img src="data:image/gif;base64,R0lG">`, `<img src="data:image/gif;base64,R0lG">`},
		{"missing untouched", `<img src="/__assets/ws1/assets/nope.png">`, `<img src="/__assets/ws1/assets/nope.png">`},
		{"other workspace untouched", `<img src="/__assets/ws2/assets/2026/01/abc-photo%20one.png">`, `<img src="/__assets/ws2/assets/2026/01/abc-photo%20one.png">`},
		{"traversal rejected", `<img src="../secret.png">`, `<img src="../secret.png">`},
		{"escaped traversal rejected", `<img src="/__assets/ws1/assets/%2e%2e/x.png">`, `<img src="/__assets/ws1/assets/%2e%2e/x.png">`},
		{"non-image untouched", `<img src="assets/2026/01/doc.pdf">`, `<img src="assets/2026/01/doc.pdf">`},
		{"not an img", `<a href="assets/2026/01/doc.pdf">doc</a>`, `<a href="assets/2026/01/doc.pdf">doc</a>`},
		{"page link loses href", `<a target="_blank" href="noteral://page/p1#b2">Plan</a>`, `<a target="_blank">Plan</a>`},
		{"web link kept", `<a href="https://noteral.app">site</a>`, `<a href="https://noteral.app">site</a>`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := inlineAssets(tc.in, read, "ws1"); got != tc.want {
				t.Fatalf("inlineAssets(%q)\n got %q\nwant %q", tc.in, got, tc.want)
			}
		})
	}
	for _, rel := range asked {
		if strings.Contains(rel, "..") || strings.HasPrefix(rel, "/") {
			t.Fatalf("read was asked for unsafe path %q", rel)
		}
	}
}

func TestHTMLDocument(t *testing.T) {
	doc := htmlDocument(`Q&A <script>`, "<p>Body</p>")
	if !strings.HasPrefix(doc, "<!doctype html>") {
		t.Fatalf("missing doctype: %q", doc[:40])
	}
	for _, want := range []string{
		`<meta charset="utf-8">`,
		"<title>Q&amp;A &lt;script&gt;</title>",
		`<h1 class="page-title">Q&amp;A &lt;script&gt;</h1>`,
		"<p>Body</p>",
		"@media print",
	} {
		if !strings.Contains(doc, want) {
			t.Fatalf("document lacks %q", want)
		}
	}
	if strings.Contains(doc, "<script>") {
		t.Fatal("title was not escaped")
	}
}

func TestWithPatternExt(t *testing.T) {
	cases := map[[2]string]string{
		{"/tmp/a", "*.csv"}:      "/tmp/a.csv",
		{"/tmp/a.CSV", "*.csv"}:  "/tmp/a.CSV",
		{"/tmp/a.txt", "*.csv"}:  "/tmp/a.txt.csv",
		{"/tmp/a", "*"}:          "/tmp/a",
		{"/tmp/a", "*.md;*.txt"}: "/tmp/a",
	}
	for in, want := range cases {
		if got := withPatternExt(in[0], in[1]); got != want {
			t.Fatalf("withPatternExt(%q, %q) = %q, want %q", in[0], in[1], got, want)
		}
	}
}
