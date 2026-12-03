package store

import (
	"encoding/json"
	"fmt"
)

// WindowGeometry is the main window's last size, position and maximised state.
// X and Y are only meaningful when the window was not maximised.
type WindowGeometry struct {
	X         int  `json:"x"`
	Y         int  `json:"y"`
	Width     int  `json:"width"`
	Height    int  `json:"height"`
	Maximised bool `json:"maximised"`
}

// WindowGeometry returns the saved window geometry. ok is false when nothing
// usable was saved yet.
func (s *Store) WindowGeometry() (WindowGeometry, bool) {
	s.appMu.Lock()
	defer s.appMu.Unlock()
	var raw string
	if err := s.appDB.QueryRow(`SELECT value FROM app_settings WHERE key='window'`).Scan(&raw); err != nil {
		return WindowGeometry{}, false
	}
	var g WindowGeometry
	if err := json.Unmarshal([]byte(raw), &g); err != nil {
		return WindowGeometry{}, false
	}
	if g.Width <= 0 || g.Height <= 0 {
		return WindowGeometry{}, false
	}
	return g, true
}

// SetWindowGeometry saves the window geometry for the next launch.
func (s *Store) SetWindowGeometry(g WindowGeometry) error {
	if g.Width <= 0 || g.Height <= 0 {
		return fmt.Errorf("window size must be positive")
	}
	raw, err := json.Marshal(g)
	if err != nil {
		return err
	}
	s.appMu.Lock()
	defer s.appMu.Unlock()
	_, err = s.appDB.Exec(`INSERT INTO app_settings(key,value) VALUES('window',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, string(raw))
	return err
}
