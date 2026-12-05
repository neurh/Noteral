//go:build server

package updates

// Supported is false in the browser (server) build, which has no installed
// copy to replace.
const Supported = false
