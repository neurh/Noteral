package terminal

import "unicode/utf8"

// Ring keeps the most recent output of a session so a view that attaches later
// (after a reload, or a tab that was closed and reopened) can redraw the
// screen. It is a plain byte ring: writes overwrite the oldest bytes.
type Ring struct {
	buf  []byte
	head int  // next write position
	full bool // buf has wrapped at least once
}

// NewRing returns a ring that keeps the last size bytes.
func NewRing(size int) *Ring {
	if size < 1 {
		size = 1
	}
	return &Ring{buf: make([]byte, size)}
}

// Write appends p, dropping the oldest bytes once the ring is full.
func (r *Ring) Write(p []byte) {
	n := len(r.buf)
	if len(p) >= n {
		copy(r.buf, p[len(p)-n:])
		r.head = 0
		r.full = true
		return
	}
	c := copy(r.buf[r.head:], p)
	if c < len(p) {
		copy(r.buf, p[c:])
		r.full = true
	}
	r.head = (r.head + len(p)) % n
	if r.head == 0 && len(p) > 0 {
		r.full = true
	}
}

// Len is the number of bytes held.
func (r *Ring) Len() int {
	if r.full {
		return len(r.buf)
	}
	return r.head
}

// Bytes returns a copy of the held bytes, oldest first. Once the ring has
// wrapped, the start is moved to just after the first newline (or, failing
// that, to the first whole UTF-8 character) so a replay never begins in the
// middle of a line, an escape sequence's text or a multi-byte character.
func (r *Ring) Bytes() []byte {
	if !r.full {
		out := make([]byte, r.head)
		copy(out, r.buf[:r.head])
		return out
	}
	out := make([]byte, len(r.buf))
	c := copy(out, r.buf[r.head:])
	copy(out[c:], r.buf[:r.head])
	return trimPartialStart(out)
}

// trimPartialStart drops the leading partial line of a wrapped buffer. It only
// looks a short way in: a buffer of one enormous line is kept whole, minus
// any leading UTF-8 continuation bytes.
func trimPartialStart(b []byte) []byte {
	limit := len(b)
	if limit > 4096 {
		limit = 4096
	}
	for i := 0; i < limit; i++ {
		if b[i] == '\n' {
			return b[i+1:]
		}
	}
	i := 0
	for i < len(b) && i < utf8.UTFMax && !utf8.RuneStart(b[i]) {
		i++
	}
	return b[i:]
}
