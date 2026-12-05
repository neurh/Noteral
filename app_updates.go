package main

import (
	"context"
	"errors"
	"log"
	"os"
	"runtime"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/updater"

	"noteral/internal/datadir"
	"noteral/internal/service"
	"noteral/internal/store"
	"noteral/internal/updates"
)

// beforeRestartEvent asks the renderer to save every open page before the app
// quits to install an update. Unlike a close, a page that cannot be saved
// stops the restart instead of asking to close anyway.
const beforeRestartEvent = "noteral:before-restart"

// errUnsaved stops an update restart that would lose edits.
var errUnsaved = errors.New("Some changes could not be saved, so Noteral did not restart. Save or copy them, then try again.")

// setupUpdates connects the in-app updater: a check shortly after launch and
// twice a day, a download the user starts, and a restart that swaps the new
// version in and reopens it. prepareQuit saves open work and lets the window
// close without asking again; abortQuit undoes that when the restart fails.
func setupUpdates(app *application.App, svc *service.AppService, st *store.Store, info datadir.Info, prepareQuit func() error, abortQuit func()) {
	if !updates.Supported {
		return
	}
	exe, err := os.Executable()
	if err != nil {
		log.Printf("Noteral updates are off: %v", err)
		return
	}
	install := updates.DetectInstall(exe, runtime.GOOS, updates.ReleaseBuild, os.Getenv)
	if install.CanSelfUpdate() {
		// Tidy downloads an earlier session never installed, and keep the
		// Windows "Installed apps" entry on the version that now runs.
		updates.CleanStaging(install.Target, time.Now())
		updates.SyncInstalledVersion(exe, service.Version)
	}

	provider := &updates.GitHub{Repository: updates.Repository}
	if err := app.Updater.Init(updater.Config{
		CurrentVersion: service.Version,
		Providers:      []updater.Provider{provider},
		Window:         updater.WindowNone,
	}); err != nil {
		log.Printf("Noteral updates are off: %v", err)
		return
	}

	manager := updates.NewManager(updates.Config{
		CurrentVersion: service.Version,
		Engine:         app.Updater,
		Install:        install,
		Prefs:          st,
		Emit: func(s updates.Status) {
			app.Event.Emit(service.UpdateStatusEvent, s)
		},
		BeforeRestart: func() error {
			if err := prepareQuit(); err != nil {
				return err
			}
			// The new version is started without this launch's arguments; a
			// data folder given with --data-dir reaches it through the
			// environment instead.
			if info.Source == "flag" {
				_ = os.Setenv("NOTERAL_DATA_DIR", info.Root)
			}
			return nil
		},
		RestartFailed:    abortQuit,
		AutoCheckDefault: install.Kind != updates.KindDev,
	})
	provider.OnProgress = manager.OnProgress
	service.SetUpdates(svc, manager)
	go manager.Start(context.Background())
}
