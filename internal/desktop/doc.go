// Package desktop holds the fixes and settings for Noteral's desktop window
// and its web view: zoom below 100%, cross-origin frames and direct-frame
// links on WebKitGTK, spell checking, undo/redo keys the GTK window would
// swallow, and restoring the window's size and position on screen.
//
// Platform-specific pieces live in _linux / _windows / _other files; the
// server build gets the no-op versions.
package desktop
