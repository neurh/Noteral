package terminal

import (
	"time"
	"unicode/utf8"
)

// Coalescing bounds. A keystroke echo arriving on an idle terminal is flushed
// at once (leading edge), so typing never waits on the timer. Under a burst of
// output, reads are merged for up to FlushWindow or FlushBytes, whichever
// comes first, so a flood becomes a few hundred frames a second instead of
// tens of thousands.
const (
	FlushWindow = 4 * time.Millisecond
	FlushBytes  = 32 * 1024
)

// Coalesce reads chunks from in and calls emit with merged frames until in is
// closed, then flushes what is left and returns. emit owns the slice it is
// given. A multi-byte UTF-8 character split across reads is held back until its
// remaining bytes arrive (or the window ends), so frames never end inside a
// character.
func Coalesce(in <-chan []byte, window time.Duration, maxBytes int, emit func([]byte)) {
	var (
		buf       []byte
		timer     *time.Timer
		timerC    <-chan time.Time
		lastFlush time.Time
		held      bool // buf is a split character already held for one window
	)
	flush := func(force bool) {
		if len(buf) == 0 {
			return
		}
		out := buf
		var tail []byte
		if !force {
			out, tail = splitUTF8Tail(buf)
			if len(out) == 0 {
				return
			}
		}
		emit(out)
		lastFlush = time.Now()
		buf = nil
		if len(tail) > 0 {
			buf = append(make([]byte, 0, len(tail)+4096), tail...)
		}
	}
	stopTimer := func() {
		if timer != nil {
			timer.Stop()
		}
		timerC = nil
	}
	for {
		select {
		case chunk, ok := <-in:
			if !ok {
				stopTimer()
				flush(true)
				return
			}
			buf = append(buf, chunk...)
			held = false
			switch {
			case len(buf) >= maxBytes:
				stopTimer()
				flush(false)
				if len(buf) > 0 {
					timerC = resetTimer(&timer, window)
				}
			case timerC == nil && time.Since(lastFlush) >= window:
				// Idle: send immediately so echo has no added latency, then
				// open a window to gather whatever follows.
				flush(false)
				timerC = resetTimer(&timer, window)
			case timerC == nil:
				timerC = resetTimer(&timer, window)
			}
		case <-timerC:
			timerC = nil
			// A split character is held for one more window at most.
			flush(held)
			held = false
			if len(buf) > 0 {
				held = true
				timerC = resetTimer(&timer, window)
			}
		}
	}
}

func resetTimer(t **time.Timer, d time.Duration) <-chan time.Time {
	if *t == nil {
		*t = time.NewTimer(d)
	} else {
		(*t).Reset(d)
	}
	return (*t).C
}

// splitUTF8Tail splits b into the part that ends on a character boundary and a
// trailing incomplete multi-byte sequence (at most 3 bytes). Invalid bytes are
// not held back: only a genuine, unfinished lead sequence is.
func splitUTF8Tail(b []byte) (complete, tail []byte) {
	n := len(b)
	for i := 1; i <= utf8.UTFMax-1 && i <= n; i++ {
		c := b[n-i]
		if c < 0x80 {
			return b, nil // ASCII: boundary
		}
		if utf8.RuneStart(c) {
			need := 0
			switch {
			case c&0xE0 == 0xC0:
				need = 2
			case c&0xF0 == 0xE0:
				need = 3
			case c&0xF8 == 0xF0:
				need = 4
			default:
				return b, nil
			}
			if i < need {
				return b[:n-i], b[n-i:]
			}
			return b, nil
		}
	}
	return b, nil
}
