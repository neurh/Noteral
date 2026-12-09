//go:build !linux || android || server

package desktop

// EnableSpellChecking is a no-op off Linux: WebView2 and WKWebView check
// spelling on their own, and the server build has no web view.
func EnableSpellChecking() {}
