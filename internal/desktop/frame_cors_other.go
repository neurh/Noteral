//go:build !linux || android || server

package desktop

// EnableFrameCORS is only needed on WebKitGTK; the other webviews let a
// custom scheme answer cross-origin requests with ordinary CORS headers.
func EnableFrameCORS() {}
