package terminal

import (
	"errors"
	"io"
)

var (
	errEOF = io.EOF
	// ErrNotFound is returned for an unknown session id.
	ErrNotFound = errors.New("terminal: no such session")
	// ErrDisabled is returned when terminals are switched off (server mode).
	ErrDisabled = errors.New("terminal: disabled")
)
