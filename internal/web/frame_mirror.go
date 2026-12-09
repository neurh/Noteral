package web

import (
	"net/http"
	"net/url"
	"strings"
)

// MirrorParam marks a browser page loaded at the site's own path on the
// app's origin: /learn?q=1&__noteral=o%3Dhttps%253A%252F%252Freact.dev
// loads https://react.dev/learn?q=1.
//
// Pages run in an opaque origin, where the History API can change the query
// and fragment but not the path. Single-page sites read location.pathname
// when they start, so a page served at FramePath would route to "/__browse"
// and show its own "Not Found". Served at its own path, it starts on the
// right route, and later client-side navigation keeps working.
//
// The parameter's value is a query string: o (the site's origin), app (the
// app's origin) and scheme (dark|light).
const MirrorParam = "__noteral"

// IsMirroredFrame reports whether r asks for a browser page at its own path.
func IsMirroredFrame(r *http.Request) bool {
	if !strings.Contains(r.URL.RawQuery, MirrorParam+"=") {
		return false
	}
	_, _, ok := mirrorTarget(r.URL)
	return ok
}

// IsFrameURL reports whether u, an address on the app's own origin, is a
// browser page: the frame handler, a proxied resource or a mirrored page.
func IsFrameURL(u *url.URL) bool {
	if u.Path == FramePath || strings.HasPrefix(u.Path, ResourcePath) {
		return true
	}
	if !strings.Contains(u.RawQuery, MirrorParam+"=") {
		return false
	}
	_, _, ok := mirrorTarget(u)
	return ok
}

// mirrorTarget splits a mirrored address into the site address and the
// frame's options.
func mirrorTarget(u *url.URL) (string, url.Values, bool) {
	var kept []string
	var raw string
	found := false
	for _, pair := range strings.Split(u.RawQuery, "&") {
		key, value, _ := strings.Cut(pair, "=")
		if key == MirrorParam {
			// A second marker (a script that copied the query) is dropped too.
			if !found {
				raw, found = value, true
			}
			continue
		}
		if pair != "" {
			kept = append(kept, pair)
		}
	}
	if !found {
		return "", nil, false
	}
	decoded, err := url.QueryUnescape(raw)
	if err != nil {
		return "", nil, false
	}
	opts, err := url.ParseQuery(decoded)
	if err != nil {
		return "", nil, false
	}
	origin, err := url.Parse(opts.Get("o"))
	if err != nil || (origin.Scheme != "http" && origin.Scheme != "https") || origin.Host == "" || (origin.Path != "" && origin.Path != "/") {
		return "", nil, false
	}
	target := origin.Scheme + "://" + origin.Host + u.EscapedPath()
	if len(kept) > 0 {
		target += "?" + strings.Join(kept, "&")
	}
	return target, opts, true
}

// MirrorAddress is the app-relative address that loads target in the frame.
func MirrorAddress(target *url.URL, app, scheme string) string {
	opts := url.Values{"o": {target.Scheme + "://" + target.Host}}
	if app != "" {
		opts.Set("app", app)
	}
	if scheme != "" {
		opts.Set("scheme", scheme)
	}
	path := target.EscapedPath()
	if path == "" {
		path = "/"
	}
	query := target.RawQuery
	if query != "" {
		query += "&"
	}
	return path + "?" + query + MirrorParam + "=" + url.QueryEscape(opts.Encode())
}

// frameTarget is the site address a frame request asks for and the
// options that came with it, from either address form.
func frameTarget(r *http.Request) (raw string, opts url.Values, mirrored bool) {
	if target, opts, ok := mirrorTarget(r.URL); ok {
		return target, opts, true
	}
	q := r.URL.Query()
	return q.Get("url"), q, false
}
