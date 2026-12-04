//go:build linux && arm64

package gstcodecs

import "embed"

//go:embed plugins/linux_arm64/*.so
var bundled embed.FS

const bundledDir = "plugins/linux_arm64"
