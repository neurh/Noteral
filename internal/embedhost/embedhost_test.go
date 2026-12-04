package embedhost

import (
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

func TestAllowed(t *testing.T) {
	ok := []string{
		"https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ?rel=0&autoplay=1",
		"https://player.vimeo.com/video/76979871",
		"https://open.spotify.com/embed/track/4uLU6hMCjMI75M1A2tKUQC",
	}
	for _, src := range ok {
		if !Allowed(src) {
			t.Errorf("Allowed(%q) = false", src)
		}
	}
	bad := []string{
		"",
		"http://www.youtube-nocookie.com/embed/x",
		"https://evil.example/embed",
		"https://www.youtube.com.evil.example/embed/x",
		"https://user@www.youtube.com/embed/x",
		"https://www.youtube.com:8443/embed/x",
		"javascript:alert(1)",
	}
	for _, src := range bad {
		if Allowed(src) {
			t.Errorf("Allowed(%q) = true", src)
		}
	}
}

func TestHandleServesPlayerWithReferrer(t *testing.T) {
	src := "https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ?rel=0&autoplay=1"
	rec := httptest.NewRecorder()
	Handle(rec, httptest.NewRequest(http.MethodGet, Path+"?src="+url.QueryEscape(src)+"&title="+url.QueryEscape(`Big "Bunny" <b>`), nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d", rec.Code)
	}
	body := rec.Body.String()
	if !strings.Contains(body, `src="https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ?rel=0&amp;autoplay=1"`) {
		t.Errorf("player src missing:\n%s", body)
	}
	if strings.Contains(body, "<b>") {
		t.Errorf("title not escaped:\n%s", body)
	}
	if got := rec.Header().Get("Referrer-Policy"); got != "strict-origin-when-cross-origin" {
		t.Errorf("Referrer-Policy = %q", got)
	}
	if !strings.Contains(rec.Header().Get("Content-Security-Policy"), "https://www.youtube-nocookie.com") {
		t.Errorf("CSP does not allow the player: %q", rec.Header().Get("Content-Security-Policy"))
	}
}

func TestHandleRejects(t *testing.T) {
	rec := httptest.NewRecorder()
	Handle(rec, httptest.NewRequest(http.MethodGet, Path+"?src="+url.QueryEscape("https://evil.example/x"), nil))
	if rec.Code != http.StatusBadRequest {
		t.Errorf("foreign src: status %d", rec.Code)
	}
	rec = httptest.NewRecorder()
	Handle(rec, httptest.NewRequest(http.MethodPost, Path, nil))
	if rec.Code != http.StatusMethodNotAllowed {
		t.Errorf("POST: status %d", rec.Code)
	}
}

func TestServerChecksHost(t *testing.T) {
	s, err := Start()
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if !strings.HasPrefix(s.Base(), "http://127.0.0.1:") {
		t.Fatalf("Base = %q", s.Base())
	}
	q := "?src=" + url.QueryEscape("https://player.vimeo.com/video/76979871")
	res, err := http.Get(s.Base() + Path + q)
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if res.StatusCode != http.StatusOK || !strings.Contains(string(body), "player.vimeo.com") {
		t.Fatalf("status %d body %s", res.StatusCode, body)
	}
	req, _ := http.NewRequest(http.MethodGet, s.Base()+Path+q, nil)
	req.Host = "attacker.example"
	res, err = http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusNotFound {
		t.Errorf("foreign Host: status %d", res.StatusCode)
	}
}
