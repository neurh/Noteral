package store

import (
	"encoding/json"
	"time"
)

// UpdatePrefs holds how Noteral looks for new versions of itself.
type UpdatePrefs struct {
	// AutoCheck is nil until the user chooses, so the default can differ
	// between release and development builds.
	AutoCheck *bool `json:"autoCheck,omitempty"`
	// LastChecked is when a check last reached the release server.
	LastChecked time.Time `json:"lastChecked,omitempty"`
	// Skipped is a version the user chose not to be told about again.
	Skipped string `json:"skipped,omitempty"`
}

const updatePrefsKey = "updates"

// UpdatePrefs returns the saved update preferences, or zero values.
func (s *Store) UpdatePrefs() UpdatePrefs {
	s.appMu.Lock()
	defer s.appMu.Unlock()
	var raw string
	var p UpdatePrefs
	if err := s.appDB.QueryRow(`SELECT value FROM app_settings WHERE key=?`, updatePrefsKey).Scan(&raw); err != nil {
		return p
	}
	_ = json.Unmarshal([]byte(raw), &p)
	return p
}

// SetUpdatePrefs saves the update preferences.
func (s *Store) SetUpdatePrefs(p UpdatePrefs) error {
	raw, err := json.Marshal(p)
	if err != nil {
		return err
	}
	s.appMu.Lock()
	defer s.appMu.Unlock()
	_, err = s.appDB.Exec(`INSERT INTO app_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, updatePrefsKey, string(raw))
	return err
}
