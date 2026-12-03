package web

import (
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

func TestMirrorAddressRoundTrip(t *testing.T) {
	target, _ := url.Parse("https://react.dev/learn/a%20b?q=1&x=two+words")
	addr := MirrorAddress(target, "http://localhost:8080", "dark")
	r := httptest.NewRequest("GET", "http://localhost:8080"+addr, nil)
	if !IsMirroredFrame(r) {
		t.Fatalf("not mirrored: %s", addr)
	}
	raw, opts, mirrored := frameTarget(r)
	if !mirrored || raw != target.String() {
		t.Fatalf("target = %q (mirrored %v), want %q", raw, mirrored, target.String())
	}
	if opts.Get("scheme") != "dark" || opts.Get("app") != "http://localhost:8080" {
		t.Fatalf("opts = %v", opts)
	}
}

func TestMirrorRejectsBadOrigins(t *testing.T) {
	for _, value := range []string{"o%3Djavascript%253Aalert(1)", "o%3Dhttps%253A%252F%252Fa.test%252Fpath", "x%3D1", "%zz"} {
		r := httptest.NewRequest("GET", "http://localhost:8080/?"+MirrorParam+"="+value, nil)
		if IsMirroredFrame(r) {
			t.Fatalf("%s accepted", value)
		}
	}
	if IsMirroredFrame(httptest.NewRequest("GET", "http://localhost:8080/?url=x", nil)) {
		t.Fatal("plain app address treated as a page")
	}
}

func TestServeMirroredFrame(t *testing.T) {
	site := serve(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/old":
			http.Redirect(w, r, "/new?x=1", http.StatusMovedPermanently)
		case "/new":
			w.Header().Set("Content-Type", "text/html")
			_, _ = io.WriteString(w, `<html><head><style>@media (prefers-color-scheme: dark){body{color:#fff}}</style></head><body>new</body></html>`)
		}
	})
	c := testClient(t)
	get := func(target string) *httptest.ResponseRecorder {
		u, _ := url.Parse(target)
		r := httptest.NewRequest(http.MethodGet, "http://localhost:8080"+MirrorAddress(u, "http://localhost:8080", "dark"), nil)
		w := httptest.NewRecorder()
		c.ServeFrame(w, r)
		return w
	}

	w := get(site.URL + "/old")
	if w.Code != http.StatusFound {
		t.Fatalf("redirect status %d", w.Code)
	}
	newURL, _ := url.Parse(site.URL + "/new?x=1")
	if loc := w.Header().Get("Location"); loc != MirrorAddress(newURL, "http://localhost:8080", "dark") {
		t.Fatalf("redirected to %q", loc)
	}

	w = get(site.URL + "/new?x=1")
	body := w.Body.String()
	if w.Code != http.StatusOK || !strings.Contains(body, `"url":"`+site.URL+`/new?x=1"`) || !strings.Contains(body, `"scheme":"dark"`) || !strings.Contains(body, "@media "+mediaAlways) {
		t.Fatalf("status %d body %s", w.Code, body[:min(600, len(body))])
	}
}
