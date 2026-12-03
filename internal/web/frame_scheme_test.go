package web

import (
	"net/http"
	"net/url"
	"strings"
	"testing"
)

func TestForceColorScheme(t *testing.T) {
	css := `@media (prefers-color-scheme: dark){a{color:white}}@media (prefers-color-scheme:light){a{color:black}}:root{color-scheme: light dark}`
	dark := string(forceColorScheme([]byte(css), "dark"))
	if !strings.Contains(dark, "@media "+mediaAlways+"{a{color:white}}") || !strings.Contains(dark, "@media "+mediaNever+"{a{color:black}}") {
		t.Fatalf("dark: %s", dark)
	}
	if !strings.Contains(dark, "color-scheme: dark}") {
		t.Fatalf("color-scheme not forced: %s", dark)
	}
	if got := string(forceColorScheme([]byte(css), "")); got != css {
		t.Fatalf("no scheme changed css: %s", got)
	}
}

func TestForceMarkupColorScheme(t *testing.T) {
	in := `<meta name="color-scheme" content="light dark"><meta name="theme-color" media="(prefers-color-scheme: dark)" content="#000">` +
		`<style>@media (prefers-color-scheme: dark){body{background:#000}}</style>` +
		`<link rel="stylesheet" media="(prefers-color-scheme: dark)" href="d.css">` +
		`<p>Use (prefers-color-scheme: dark) in CSS.</p>`
	out := string(forceMarkupColorScheme([]byte(in), "light"))
	for _, want := range []string{
		`<meta name="color-scheme" content="light">`,
		`media="` + mediaNever + `" content="#000"`,
		`@media ` + mediaNever + `{body{background:#000}}`,
		`media="` + mediaNever + `" href="d.css"`,
		`<p>Use (prefers-color-scheme: dark) in CSS.</p>`,
	} {
		if !strings.Contains(out, want) {
			t.Fatalf("missing %q in %s", want, out)
		}
	}
}

func TestPageCookieJarHidesHttpOnly(t *testing.T) {
	jar := newPageCookieJar()
	u, _ := url.Parse("https://www.example.com/")
	jar.SetCookies(u, []*http.Cookie{
		{Name: "session", Value: "s", HttpOnly: true, Domain: "example.com"},
		{Name: "csrf", Value: "c"},
	})
	if got := jar.ScriptCookies(u); got != "csrf=c" {
		t.Fatalf("script cookies = %q", got)
	}
	if n := len(jar.Cookies(u)); n != 2 {
		t.Fatalf("requests carry %d cookies, want 2", n)
	}
}

func TestRewriteMarkupProxiesInlineStyleURLs(t *testing.T) {
	base, _ := url.Parse("https://site.test/docs/page")
	in := `<style>.i{mask-image:url(/static/icon.svg)}.d{background:url(data:image/png;base64,AA)}</style><p style="x">url(/static/text.svg)</p>`
	out := string(rewriteMarkup([]byte(in), base, "http://localhost:8080", ""))
	if !strings.Contains(out, `mask-image:url(http://localhost:8080`+ResourceURL("https://site.test/static/icon.svg")+`)`) {
		t.Fatalf("style url not proxied: %s", out)
	}
	if !strings.Contains(out, "url(data:image/png;base64,AA)") || !strings.Contains(out, "<p style=\"x\">url(/static/text.svg)</p>") {
		t.Fatalf("touched what it should not: %s", out)
	}
}
