// Package embedhost serves video and media players (YouTube, Vimeo, Loom,
// Spotify, Figma) from a loopback HTTP origin.
//
// The desktop app's pages load from a custom scheme (wails://localhost). Browsers
// never send a Referer from such a page, and YouTube refuses to play an embed
// without one ("Video player configuration error", error 153). A player page
// served from http://127.0.0.1:<port> sends an ordinary referrer, so the app
// frames that page and the page frames the provider's player.
package embedhost

import (
	"html/template"
	"net"
	"net/http"
	"net/url"
	"strings"
)

// Path is where the player page is served.
const Path = "/embed"

// allowedHosts are the player hosts a page may frame (https only).
var allowedHosts = map[string]bool{
	"www.youtube-nocookie.com": true,
	"www.youtube.com":          true,
	"player.vimeo.com":         true,
	"www.loom.com":             true,
	"open.spotify.com":         true,
	"www.figma.com":            true,
	"embed.figma.com":          true,
}

// Allowed reports whether src is a player URL the page will frame.
func Allowed(src string) bool {
	u, err := url.Parse(src)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Port() != "" {
		return false
	}
	return allowedHosts[u.Hostname()]
}

// Server is a running loopback player server.
type Server struct {
	base     string
	listener net.Listener
}

// Start listens on a free loopback port and serves player pages until Close.
func Start() (*Server, error) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	s := &Server{base: "http://" + listener.Addr().String(), listener: listener}
	srv := &http.Server{Handler: s.handler()}
	go func() { _ = srv.Serve(listener) }()
	return s, nil
}

// Base is the server's origin, e.g. "http://127.0.0.1:43123". Empty for a nil server.
func (s *Server) Base() string {
	if s == nil {
		return ""
	}
	return s.base
}

// Close stops the server.
func (s *Server) Close() error {
	if s == nil {
		return nil
	}
	return s.listener.Close()
}

func (s *Server) handler() http.Handler {
	host := strings.TrimPrefix(s.base, "http://")
	mux := http.NewServeMux()
	mux.HandleFunc(Path, func(w http.ResponseWriter, r *http.Request) {
		// Only answer requests addressed to this origin (no DNS rebinding).
		if r.Host != host {
			http.Error(w, "not found", http.StatusNotFound)
			return
		}
		Handle(w, r)
	})
	return mux
}

var page = template.Must(template.New("embed").Parse(`<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>{{.Title}}</title>
<style>html,body{margin:0;height:100%;overflow:hidden;background:#000}iframe{display:block;width:100%;height:100%;border:0}</style>
</head><body><iframe src="{{.Src}}" title="{{.Title}}" allow="autoplay; clipboard-write; encrypted-media; picture-in-picture; fullscreen; web-share" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></body></html>
`))

// Handle serves the player page for ?src=<player url>&title=<text>.
func Handle(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	src := r.URL.Query().Get("src")
	if !Allowed(src) {
		http.Error(w, "this player is not allowed", http.StatusBadRequest)
		return
	}
	title := r.URL.Query().Get("title")
	if len(title) > 200 {
		title = title[:200]
	}
	if title == "" {
		title = "Player"
	}
	frames := make([]string, 0, len(allowedHosts))
	for h := range allowedHosts {
		frames = append(frames, "https://"+h)
	}
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; frame-src "+strings.Join(frames, " ")+"; base-uri 'none'; form-action 'none'")
	h.Set("Referrer-Policy", "strict-origin-when-cross-origin")
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Cache-Control", "no-store")
	_ = page.Execute(w, struct{ Src, Title string }{src, title})
}
