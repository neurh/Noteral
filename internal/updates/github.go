package updates

import (
	"bufio"
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/wailsapp/wails/v3/pkg/updater"
)

// Repository is where Noteral releases are published.
const Repository = "neurh/Noteral"

// ChecksumAsset lists the SHA-256 of every file in a release.
const ChecksumAsset = "SHA256SUMS.txt"

// Metadata keys set on a release found by GitHub.
const (
	metaPageURL     = "pageURL"
	metaInstallable = "installable"
	metaAssetURL    = "assetURL"
)

// UpdateAsset names the release file the app installs itself from. Each one
// holds exactly one entry, the thing that replaces the running copy: the
// binary on Linux and Windows, Noteral.app on macOS.
func UpdateAsset(goos, goarch string) string {
	switch goos {
	case "darwin":
		return "noteral-macos-universal-update.tar.gz"
	case "windows":
		return "noteral-windows-" + goarch + "-update.zip"
	case "linux":
		return "noteral-linux-" + goarch + "-update.tar.gz"
	}
	return ""
}

// GitHub finds the newest release of a repository and downloads its update
// asset. It implements updater.Provider.
type GitHub struct {
	Repository string
	// BaseURL is the API root, "https://api.github.com" when empty. Tests
	// point it at a local server.
	BaseURL string
	Client  *http.Client
	// OnProgress, when set, also receives download progress.
	OnProgress func(written, total int64)
}

func (g *GitHub) Name() string { return "github" }

type ghRelease struct {
	TagName     string    `json:"tag_name"`
	Name        string    `json:"name"`
	Body        string    `json:"body"`
	HTMLURL     string    `json:"html_url"`
	Draft       bool      `json:"draft"`
	Prerelease  bool      `json:"prerelease"`
	PublishedAt time.Time `json:"published_at"`
	Assets      []ghAsset `json:"assets"`
}

type ghAsset struct {
	Name string `json:"name"`
	Size int64  `json:"size"`
	URL  string `json:"browser_download_url"`
}

func (g *GitHub) client() *http.Client {
	if g.Client != nil {
		return g.Client
	}
	return &http.Client{Timeout: 30 * time.Second}
}

func (g *GitHub) api() string {
	if g.BaseURL != "" {
		return strings.TrimRight(g.BaseURL, "/")
	}
	return "https://api.github.com"
}

func (g *GitHub) get(ctx context.Context, url, accept string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Noteral-Updater")
	if accept != "" {
		req.Header.Set("Accept", accept)
	}
	return g.client().Do(req)
}

// Check returns the latest release when it is newer than req.CurrentVersion,
// or nil when the running copy is current. A newer release that this copy
// cannot install by itself (no update asset for this platform, or no
// checksum for it) is still returned, with Metadata["installable"] false, so
// the app can point to the download page.
func (g *GitHub) Check(ctx context.Context, req updater.CheckRequest) (*updater.Release, error) {
	resp, err := g.get(ctx, g.api()+"/repos/"+g.Repository+"/releases/latest", "application/vnd.github+json")
	if err != nil {
		return nil, fmt.Errorf("could not reach GitHub: %w", err)
	}
	defer resp.Body.Close()
	switch {
	case resp.StatusCode == http.StatusNotFound:
		return nil, nil // no published release yet
	case resp.StatusCode == http.StatusForbidden || resp.StatusCode == http.StatusTooManyRequests:
		return nil, errors.New("GitHub is limiting requests right now, try again later")
	case resp.StatusCode != http.StatusOK:
		return nil, fmt.Errorf("GitHub answered %s", resp.Status)
	}
	var rel ghRelease
	if err := json.NewDecoder(io.LimitReader(resp.Body, 4<<20)).Decode(&rel); err != nil {
		return nil, fmt.Errorf("could not read the release: %w", err)
	}
	latest := NormalizeVersion(rel.TagName)
	if rel.Draft || rel.Prerelease || CompareVersions(latest, req.CurrentVersion) <= 0 {
		return nil, nil
	}

	out := &updater.Release{
		Version:     latest,
		Name:        rel.Name,
		Notes:       releaseNotes(rel.Body),
		PublishedAt: rel.PublishedAt,
		Metadata: map[string]any{
			metaPageURL:     rel.HTMLURL,
			metaInstallable: false,
		},
	}
	name := UpdateAsset(req.Platform, req.Arch)
	asset, ok := findAsset(rel.Assets, name)
	sums, sumsOK := findAsset(rel.Assets, ChecksumAsset)
	if !ok || !sumsOK {
		return out, nil
	}
	digest, err := g.checksum(ctx, sums.URL, name)
	if err != nil {
		return nil, err
	}
	if digest == nil {
		return out, nil
	}
	out.Artifact = updater.Artifact{Filename: name, Size: asset.Size, Platform: req.Platform, Arch: req.Arch}
	out.Verification = &updater.Verification{DigestAlgo: "sha256", Digest: digest}
	out.Metadata[metaInstallable] = true
	out.Metadata[metaAssetURL] = asset.URL
	return out, nil
}

func findAsset(assets []ghAsset, name string) (ghAsset, bool) {
	if name == "" {
		return ghAsset{}, false
	}
	for _, a := range assets {
		if a.Name == name && a.URL != "" {
			return a, true
		}
	}
	return ghAsset{}, false
}

// checksum reads the SHA-256 of name from a sha256sum listing. It returns nil
// when the listing has no line for name.
func (g *GitHub) checksum(ctx context.Context, url, name string) ([]byte, error) {
	resp, err := g.get(ctx, url, "")
	if err != nil {
		return nil, fmt.Errorf("could not download the checksums: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("could not download the checksums: %s", resp.Status)
	}
	return parseChecksums(io.LimitReader(resp.Body, 1<<20), name)
}

func parseChecksums(r io.Reader, name string) ([]byte, error) {
	sc := bufio.NewScanner(r)
	for sc.Scan() {
		fields := strings.Fields(sc.Text())
		if len(fields) != 2 || strings.TrimPrefix(fields[1], "*") != name {
			continue
		}
		sum, err := hex.DecodeString(fields[0])
		if err != nil || len(sum) != 32 {
			return nil, fmt.Errorf("the checksum for %s is malformed", name)
		}
		return sum, nil
	}
	return nil, sc.Err()
}

// Download streams the update asset into dst.
func (g *GitHub) Download(ctx context.Context, rel *updater.Release, dst io.Writer, onProgress func(written, total int64)) error {
	url, _ := rel.Metadata[metaAssetURL].(string)
	if url == "" {
		return errors.New("this release has no update file for this computer")
	}
	// No overall timeout: a large file on a slow line may take minutes. The
	// context cancels it.
	client := *g.client()
	client.Timeout = 0
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", "Noteral-Updater")
	resp, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("download failed: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("download failed: %s", resp.Status)
	}
	total := resp.ContentLength
	if total <= 0 {
		total = rel.Artifact.Size
	}
	var written int64
	buf := make([]byte, 64<<10)
	for {
		n, rerr := resp.Body.Read(buf)
		if n > 0 {
			if _, werr := dst.Write(buf[:n]); werr != nil {
				return werr
			}
			written += int64(n)
			if onProgress != nil {
				onProgress(written, total)
			}
			if g.OnProgress != nil {
				g.OnProgress(written, total)
			}
		}
		if rerr == io.EOF {
			break
		}
		if rerr != nil {
			return fmt.Errorf("download interrupted: %w", rerr)
		}
	}
	if total > 0 && written != total {
		return fmt.Errorf("download incomplete: got %d of %d bytes", written, total)
	}
	return nil
}

// releaseNotes drops the install instructions every release body starts with,
// which say nothing about what changed.
func releaseNotes(body string) string {
	body = strings.ReplaceAll(body, "\r\n", "\n")
	lines := strings.Split(body, "\n")
	var out []string
	skipping := false
	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "## ") || strings.HasPrefix(trimmed, "# ") {
			skipping = strings.EqualFold(strings.TrimSpace(strings.TrimLeft(trimmed, "# ")), "install")
			if skipping {
				continue
			}
		}
		if !skipping {
			out = append(out, line)
		}
	}
	return strings.TrimSpace(strings.Join(out, "\n"))
}
