//go:build !linux || !(amd64 || arm64)

package gstcodecs

import "embed"

// No bundled plugins: other systems' web views have their own codecs.
var bundled embed.FS

const bundledDir = ""
