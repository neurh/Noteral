//go:build linux && amd64

package gstcodecs

import "embed"

//go:embed plugins/linux_amd64/*.so
var bundled embed.FS

const bundledDir = "plugins/linux_amd64"
