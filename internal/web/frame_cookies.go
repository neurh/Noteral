package web

import (
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"strings"
	"sync"
)

// pageCookieJar is the in-app browser's cookie jar. It works like any jar for
// requests, and also remembers which cookies the sites marked HttpOnly, which
// a plain jar forgets, so a page's scripts can be given the others (pages run
// in an opaque origin, where document.cookie is a stand-in the bridge fills).
type pageCookieJar struct {
	jar *cookiejar.Jar
	mu  sync.Mutex
	// httpOnly holds "domain\x00name" for cookies scripts must not see.
	httpOnly map[string]bool
}

func newPageCookieJar() *pageCookieJar {
	jar, _ := cookiejar.New(nil)
	return &pageCookieJar{jar: jar, httpOnly: map[string]bool{}}
}

func (j *pageCookieJar) SetCookies(u *url.URL, cookies []*http.Cookie) {
	j.jar.SetCookies(u, cookies)
	j.mu.Lock()
	defer j.mu.Unlock()
	for _, cookie := range cookies {
		key := cookieDomain(u, cookie) + "\x00" + cookie.Name
		if cookie.HttpOnly {
			j.httpOnly[key] = true
		} else {
			delete(j.httpOnly, key)
		}
	}
}

func (j *pageCookieJar) Cookies(u *url.URL) []*http.Cookie {
	return j.jar.Cookies(u)
}

// ScriptCookies is what document.cookie reads on a page at u: the cookies
// sent to it, less the HttpOnly ones.
func (j *pageCookieJar) ScriptCookies(u *url.URL) string {
	cookies := j.jar.Cookies(u)
	if len(cookies) == 0 {
		return ""
	}
	host := strings.ToLower(u.Hostname())
	j.mu.Lock()
	defer j.mu.Unlock()
	var parts []string
	for _, cookie := range cookies {
		if j.hidden(host, cookie.Name) {
			continue
		}
		parts = append(parts, cookie.Name+"="+cookie.Value)
	}
	return strings.Join(parts, "; ")
}

// hidden reports whether a cookie by this name that reaches host was set
// HttpOnly, for host itself or a domain above it.
func (j *pageCookieJar) hidden(host, name string) bool {
	for domain := host; domain != ""; {
		if j.httpOnly[domain+"\x00"+name] {
			return true
		}
		_, rest, ok := strings.Cut(domain, ".")
		if !ok {
			break
		}
		domain = rest
	}
	return false
}

func cookieDomain(u *url.URL, cookie *http.Cookie) string {
	if domain := strings.TrimPrefix(strings.ToLower(cookie.Domain), "."); domain != "" {
		return domain
	}
	return strings.ToLower(u.Hostname())
}
