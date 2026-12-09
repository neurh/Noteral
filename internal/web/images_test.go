package web

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestSearchImagesOpenverse(t *testing.T) {
	var got string
	ov := serve(t, func(w http.ResponseWriter, r *http.Request) {
		got = r.URL.RawQuery
		w.Header().Set("Content-Type", "application/json")
		io.WriteString(w, `{"results":[
			{"title":"Lake","url":"https://img.example/lake.jpg","thumbnail":"https://img.example/t.jpg","width":2000,"height":1000,"foreign_landing_url":"https://flickr.example/1","creator":"Ana","license":"by","license_version":"2.0","source":"flickr"},
			{"title":"Bad","url":"javascript:alert(1)"}]}`)
	})
	c := testClient(t)
	c.openverseURL = ov.URL
	c.commonsAPIURL = "http://127.0.0.1:1/unused"
	resp, err := c.SearchImages(context.Background(), "  misty   lake ", "landscape", 5)
	if err != nil {
		t.Fatal(err)
	}
	if resp.Engine != "openverse" || len(resp.Results) != 1 {
		t.Fatalf("got %+v", resp)
	}
	r := resp.Results[0]
	if r.URL != "https://img.example/lake.jpg" || r.License != "BY 2.0" || r.Creator != "Ana" || r.PageURL != "https://flickr.example/1" {
		t.Fatalf("result = %+v", r)
	}
	if !strings.Contains(got, "aspect_ratio=wide") || !strings.Contains(got, "q=misty+lake") {
		t.Fatalf("query = %s", got)
	}
}

func TestSearchImagesFallsBackToCommons(t *testing.T) {
	ov := serve(t, func(w http.ResponseWriter, r *http.Request) { http.Error(w, "down", http.StatusServiceUnavailable) })
	commons := serve(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		io.WriteString(w, `{"query":{"pages":{
			"2":{"index":2,"title":"File:Second.jpg","imageinfo":[{"url":"https://up.example/2.jpg","width":1200,"height":800,"mime":"image/jpeg","descriptionurl":"https://c.example/2"}]},
			"1":{"index":1,"title":"File:First.jpg","imageinfo":[{"url":"https://up.example/1.jpg","thumburl":"https://up.example/1-1600.jpg","width":4000,"height":2000,"mime":"image/jpeg","descriptionurl":"https://c.example/1","extmetadata":{"Artist":{"value":"<a href=\"x\">Bo</a>"},"LicenseShortName":{"value":"CC BY-SA 4.0"}}}]},
			"3":{"index":3,"title":"File:Tall.jpg","imageinfo":[{"url":"https://up.example/3.jpg","width":500,"height":1000,"mime":"image/jpeg"}]},
			"4":{"index":4,"title":"File:Logo.svg","imageinfo":[{"url":"https://up.example/4.svg","width":1000,"height":500,"mime":"image/svg+xml"}]}}}}`)
	})
	c := testClient(t)
	c.openverseURL, c.commonsAPIURL = ov.URL, commons.URL
	resp, err := c.SearchImages(context.Background(), "lake", "landscape", 5)
	if err != nil {
		t.Fatal(err)
	}
	if resp.Engine != "wikimedia" || len(resp.Results) != 2 {
		t.Fatalf("got %+v", resp)
	}
	first := resp.Results[0]
	if first.Title != "First" || first.URL != "https://up.example/1-1600.jpg" || first.Creator != "Bo" || first.License != "CC BY-SA 4.0" {
		t.Fatalf("first = %+v", first)
	}
	if resp.Results[1].Title != "Second" {
		t.Fatalf("order = %+v", resp.Results)
	}
}

func TestDownloadImage(t *testing.T) {
	png := []byte("\x89PNG\r\n\x1a\n" + strings.Repeat("\x00", 32))
	srv := serve(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/photos/My%20Lake.png", "/photos/My Lake.png":
			w.Header().Set("Content-Type", "application/octet-stream")
			w.Write(png)
		case "/page":
			w.Header().Set("Content-Type", "text/html")
			io.WriteString(w, "<html><body>hi</body></html>")
		default:
			http.NotFound(w, r)
		}
	})
	c := testClient(t)
	img, err := c.DownloadImage(context.Background(), srv.URL+"/photos/My%20Lake.png")
	if err != nil {
		t.Fatal(err)
	}
	if img.ContentType != "image/png" || img.Filename != "My Lake.png" || len(img.Data) != len(png) {
		t.Fatalf("img = %+v", img)
	}
	if _, err := c.DownloadImage(context.Background(), srv.URL+"/page"); err == nil || !strings.Contains(err.Error(), "not an image") {
		t.Fatalf("html err = %v", err)
	}
	if _, err := c.DownloadImage(context.Background(), srv.URL+"/missing"); err == nil {
		t.Fatal("want error for 404")
	}
}
