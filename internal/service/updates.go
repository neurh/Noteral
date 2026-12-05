package service

import (
	"context"
	"errors"

	"noteral/internal/updates"
)

// UpdateStatusEvent carries every change to the update status.
const UpdateStatusEvent = "noteral:update-status"

// SetUpdates connects the update manager. Like WaitForFlush it is a
// function, not a method, so it is not bound to the webview. A nil manager
// means this build does not update itself.
func SetUpdates(s *AppService, m *updates.Manager) {
	s.updatesMu.Lock()
	defer s.updatesMu.Unlock()
	s.updates = m
}

func (s *AppService) updateManager() *updates.Manager {
	s.updatesMu.Lock()
	defer s.updatesMu.Unlock()
	return s.updates
}

func (s *AppService) unsupportedUpdates() updates.Status {
	return updates.Unsupported(Version)
}

// GetUpdateStatus returns what the app knows about newer versions.
func (s *AppService) GetUpdateStatus() updates.Status {
	if m := s.updateManager(); m != nil {
		return m.Status()
	}
	return s.unsupportedUpdates()
}

// CheckForUpdates asks GitHub for a newer version now.
func (s *AppService) CheckForUpdates() updates.Status {
	if m := s.updateManager(); m != nil {
		return m.Check(context.Background(), true)
	}
	return s.unsupportedUpdates()
}

// DownloadUpdate starts downloading the newer version. Progress arrives as
// update status events.
func (s *AppService) DownloadUpdate() (updates.Status, error) {
	m := s.updateManager()
	if m == nil {
		return s.unsupportedUpdates(), errors.New("this copy of Noteral does not update itself")
	}
	return m.Download(context.Background())
}

// CancelUpdateDownload stops a download in progress.
func (s *AppService) CancelUpdateDownload() updates.Status {
	if m := s.updateManager(); m != nil {
		return m.CancelDownload()
	}
	return s.unsupportedUpdates()
}

// RestartToUpdate saves open pages, quits and installs the downloaded
// version, which then opens by itself.
func (s *AppService) RestartToUpdate() error {
	m := s.updateManager()
	if m == nil {
		return errors.New("this copy of Noteral does not update itself")
	}
	return m.Restart(context.Background())
}

// SkipUpdate stops reminders about version until a newer one comes out.
func (s *AppService) SkipUpdate(version string) updates.Status {
	if m := s.updateManager(); m != nil {
		return m.Skip(version)
	}
	return s.unsupportedUpdates()
}

// SetAutoUpdateCheck turns the twice-daily background check on or off.
func (s *AppService) SetAutoUpdateCheck(on bool) updates.Status {
	if m := s.updateManager(); m != nil {
		return m.SetAutoCheck(on)
	}
	return s.unsupportedUpdates()
}
