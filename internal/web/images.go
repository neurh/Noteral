package web

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"mime"
	"net/http"
	"net/url"
	"path"
	"strconv"
	"strings"
)

const (
	defaultImageLimit = 8
	maxImageLimit     = 30
	// MaxImageDownload is the largest image DownloadImage accepts.
	MaxImageDownload = 15 << 20
)

// ImageResult is one image found by SearchImages. URL is the full image,
// Thumbnail a smaller copy for previews, PageURL the page that describes it
// (credit and license).
type ImageResult struct {
	Title     string `json:"title"`
	URL       string `json:"url"`
	Thumbnail string `json:"thumbnail"`
	Width     int    `json:"width"`
	Height    int    `json:"height"`
	PageURL   string `json:"pageUrl"`
	Creator   string `json:"creator"`
	License   string `json:"license"`
	Source    string `json:"source"`
}

// ImageSearchResponse is the outcome of SearchImages. Engine is "openverse"
// or "wikimedia".
type ImageSearchResponse struct {
	Query   string        `json:"query"`
	Engine  string        `json:"engine"`
	Results []ImageResult `json:"results"`
}

// SearchImages finds openly licensed photos for a query, keyless: Openverse
// first, then Wikimedia Commons. orientation is "", "landscape", "portrait"
// or "square"; landscape suits page covers.
func (c *Client) SearchImages(ctx context.Context, query, orientation string, limit int) (ImageSearchResponse, error) {
	query = strings.Join(strings.Fields(query), " ")
	resp := ImageSearchResponse{Query: query, Results: []ImageResult{}}
	if query == "" {
		return resp, errors.New("empty search query")
	}
	limit = clampInt(limit, defaultImageLimit, maxImageLimit)
	engines := []struct {
		name string
		run  func(context.Context, string, string, int) ([]ImageResult, error)
	}{
		{"openverse", c.searchOpenverse},
		{"wikimedia", c.searchCommons},
	}
	var failures []string
	for _, e := range engines {
		if err := ctx.Err(); err != nil {
			return resp, humanize(ctx, err)
		}
		results, err := e.run(ctx, query, orientation, limit)
		if err != nil {
			if ctx.Err() != nil {
				return resp, humanize(ctx, err)
			}
			failures = append(failures, e.name+": "+err.Error())
			continue
		}
		if len(results) > 0 {
			if len(results) > limit {
				results = results[:limit]
			}
			resp.Results = results
			resp.Engine = e.name
			return resp, nil
		}
		if resp.Engine == "" {
			resp.Engine = e.name
		}
	}
	if resp.Engine != "" {
		return resp, nil
	}
	return resp, errors.New("image search failed (" + strings.Join(failures, "; ") + ")")
}

func (c *Client) getJSON(ctx context.Context, endpoint string, out any) error {
	ctx, cancel := context.WithTimeout(ctx, searchTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", appUserAgent)
	req.Header.Set("Accept", "application/json")
	res, err := c.http.Do(req)
	if err != nil {
		return humanize(ctx, err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("HTTP %d", res.StatusCode)
	}
	body, _, err := readLimited(res.Body, maxSearchBody)
	if err != nil {
		return humanize(ctx, err)
	}
	if err := json.Unmarshal(body, out); err != nil {
		return errors.New("invalid response")
	}
	return nil
}

func (c *Client) searchOpenverse(ctx context.Context, query, orientation string, limit int) ([]ImageResult, error) {
	params := url.Values{
		"q":         {query},
		"page_size": {strconv.Itoa(limit)},
		"mature":    {"false"},
	}
	switch orientation {
	case "landscape":
		params.Set("aspect_ratio", "wide")
	case "portrait":
		params.Set("aspect_ratio", "tall")
	case "square":
		params.Set("aspect_ratio", "square")
	}
	var payload struct {
		Results []struct {
			Title          string `json:"title"`
			URL            string `json:"url"`
			Thumbnail      string `json:"thumbnail"`
			Width          int    `json:"width"`
			Height         int    `json:"height"`
			ForeignLanding string `json:"foreign_landing_url"`
			Creator        string `json:"creator"`
			License        string `json:"license"`
			LicenseVersion string `json:"license_version"`
			Source         string `json:"source"`
		} `json:"results"`
	}
	if err := c.getJSON(ctx, c.openverseURL+"?"+params.Encode(), &payload); err != nil {
		return nil, err
	}
	out := make([]ImageResult, 0, len(payload.Results))
	for _, r := range payload.Results {
		if !isHTTPURL(r.URL) {
			continue
		}
		license := strings.ToUpper(strings.TrimSpace(r.License))
		if license != "" && r.LicenseVersion != "" {
			license += " " + r.LicenseVersion
		}
		out = append(out, ImageResult{
			Title:     strings.TrimSpace(r.Title),
			URL:       r.URL,
			Thumbnail: r.Thumbnail,
			Width:     r.Width,
			Height:    r.Height,
			PageURL:   r.ForeignLanding,
			Creator:   strings.TrimSpace(r.Creator),
			License:   license,
			Source:    r.Source,
		})
	}
	return out, nil
}

func (c *Client) searchCommons(ctx context.Context, query, orientation string, limit int) ([]ImageResult, error) {
	params := url.Values{
		"action":              {"query"},
		"format":              {"json"},
		"generator":           {"search"},
		"gsrnamespace":        {"6"},
		"gsrsearch":           {"filetype:bitmap " + query},
		"gsrlimit":            {strconv.Itoa(min(limit*2, 50))},
		"prop":                {"imageinfo"},
		"iiprop":              {"url|size|extmetadata|mime"},
		"iiurlwidth":          {"1600"},
		"iiextmetadatafilter": {"Artist|LicenseShortName|ObjectName"},
	}
	var payload struct {
		Query struct {
			Pages map[string]struct {
				Index     int    `json:"index"`
				Title     string `json:"title"`
				ImageInfo []struct {
					URL            string `json:"url"`
					ThumbURL       string `json:"thumburl"`
					Width          int    `json:"width"`
					Height         int    `json:"height"`
					Mime           string `json:"mime"`
					DescriptionURL string `json:"descriptionurl"`
					Ext            map[string]struct {
						Value string `json:"value"`
					} `json:"extmetadata"`
				} `json:"imageinfo"`
			} `json:"pages"`
		} `json:"query"`
	}
	if err := c.getJSON(ctx, c.commonsAPIURL+"?"+params.Encode(), &payload); err != nil {
		return nil, err
	}
	type ranked struct {
		index int
		item  ImageResult
	}
	var hits []ranked
	for _, p := range payload.Query.Pages {
		if len(p.ImageInfo) == 0 {
			continue
		}
		info := p.ImageInfo[0]
		if !strings.HasPrefix(info.Mime, "image/") || info.Mime == "image/svg+xml" || !isHTTPURL(info.URL) {
			continue
		}
		if !matchesOrientation(info.Width, info.Height, orientation) {
			continue
		}
		title := strings.TrimSpace(stripTags(info.Ext["ObjectName"].Value))
		if title == "" {
			title = strings.TrimSuffix(strings.TrimPrefix(p.Title, "File:"), path.Ext(p.Title))
		}
		full := info.URL
		if info.ThumbURL != "" && info.Width > 1600 {
			// A 1600px copy is plenty for a cover and far smaller than the original.
			full = info.ThumbURL
		}
		hits = append(hits, ranked{p.Index, ImageResult{
			Title:     title,
			URL:       full,
			Thumbnail: info.ThumbURL,
			Width:     info.Width,
			Height:    info.Height,
			PageURL:   info.DescriptionURL,
			Creator:   strings.TrimSpace(stripTags(info.Ext["Artist"].Value)),
			License:   strings.TrimSpace(info.Ext["LicenseShortName"].Value),
			Source:    "wikimedia",
		}})
	}
	// Pages come back keyed by id; the search rank is in index.
	for i := 1; i < len(hits); i++ {
		for j := i; j > 0 && hits[j].index < hits[j-1].index; j-- {
			hits[j], hits[j-1] = hits[j-1], hits[j]
		}
	}
	out := make([]ImageResult, 0, len(hits))
	for _, h := range hits {
		out = append(out, h.item)
	}
	return out, nil
}

func matchesOrientation(w, h int, orientation string) bool {
	if w <= 0 || h <= 0 {
		return orientation == ""
	}
	ratio := float64(w) / float64(h)
	switch orientation {
	case "landscape":
		return ratio >= 1.2
	case "portrait":
		return ratio <= 0.85
	case "square":
		return ratio > 0.85 && ratio < 1.2
	}
	return true
}

func isHTTPURL(raw string) bool {
	u, err := url.Parse(raw)
	return err == nil && (u.Scheme == "http" || u.Scheme == "https") && u.Host != ""
}

// DownloadedImage is an image fetched by DownloadImage.
type DownloadedImage struct {
	Data        []byte
	ContentType string
	// Filename is a name for saving it, with an extension that matches the type.
	Filename string
}

var imageExtensions = map[string]string{
	"image/jpeg": ".jpg", "image/png": ".png", "image/gif": ".gif", "image/webp": ".webp",
	"image/avif": ".avif", "image/bmp": ".bmp", "image/svg+xml": ".svg",
}

// DownloadImage fetches an image (at most MaxImageDownload bytes), refusing
// anything that isn't one.
func (c *Client) DownloadImage(ctx context.Context, rawURL string) (DownloadedImage, error) {
	u, err := parseHTTPURL(rawURL)
	if err != nil {
		return DownloadedImage{}, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return DownloadedImage{}, errors.New("invalid request")
	}
	req.Header.Set("User-Agent", appUserAgent)
	req.Header.Set("Accept", "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8")
	res, err := c.http.Do(req)
	if err != nil {
		return DownloadedImage{}, humanize(ctx, err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return DownloadedImage{}, fmt.Errorf("the image could not be downloaded (HTTP %d)", res.StatusCode)
	}
	data, truncated, err := readLimited(res.Body, MaxImageDownload)
	if err != nil {
		return DownloadedImage{}, humanize(ctx, err)
	}
	if truncated {
		return DownloadedImage{}, fmt.Errorf("the image is larger than %d MB", MaxImageDownload>>20)
	}
	mediaType, _, _ := mime.ParseMediaType(res.Header.Get("Content-Type"))
	if _, ok := imageExtensions[mediaType]; !ok {
		mediaType = http.DetectContentType(data)
		if i := strings.Index(mediaType, ";"); i >= 0 {
			mediaType = mediaType[:i]
		}
	}
	ext, ok := imageExtensions[mediaType]
	if !ok {
		return DownloadedImage{}, fmt.Errorf("that address is not an image (%s)", firstNonEmpty(mediaType, "unknown type"))
	}
	name := path.Base(res.Request.URL.Path)
	if name == "" || name == "/" || name == "." {
		name = "image"
	}
	name = strings.TrimSuffix(name, path.Ext(name))
	if unescaped, err := url.PathUnescape(name); err == nil {
		name = unescaped
	}
	if len(name) > 80 {
		name = name[:80]
	}
	return DownloadedImage{Data: data, ContentType: mediaType, Filename: name + ext}, nil
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if v != "" {
			return v
		}
	}
	return ""
}
