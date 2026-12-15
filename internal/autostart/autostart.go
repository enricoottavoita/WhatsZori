// Package autostart starts WhatsZori with the system (optionally straight into the tray) and puts
// a shortcut on the desktop.
package autostart

import (
	"errors"
	"os"
	"path/filepath"
)

// TrayFlag starts WhatsZori in the tray, without its window.
const TrayFlag = "--tray"

// ErrUnsupported: not on this system.
var ErrUnsupported = errors.New("not available on this system")

// State is what's set up now.
type State struct {
	Supported bool
	Enabled   bool
	// starts in the tray
	Tray bool
	// a desktop shortcut can be made here
	ShortcutSupported bool
	ShortcutExists    bool
}

// Get reads what's set up for the running executable.
func Get() State {
	st := State{Supported: supported(), ShortcutSupported: shortcutSupported()}
	if st.Supported {
		st.Enabled, st.Tray = enabled()
	}
	if st.ShortcutSupported {
		st.ShortcutExists = shortcutExists()
	}
	return st
}

// Set turns starting with the system on or off; tray starts it without the window.
func Set(on, tray bool) error {
	if !supported() {
		return ErrUnsupported
	}
	if !on {
		return disable()
	}
	exe, err := executable()
	if err != nil {
		return err
	}
	return enable(exe, tray)
}

// CreateShortcut puts a WhatsZori shortcut on the desktop (replacing one that's there).
func CreateShortcut() error {
	if !shortcutSupported() {
		return ErrUnsupported
	}
	exe, err := executable()
	if err != nil {
		return err
	}
	return createShortcut(exe)
}

func executable() (string, error) {
	exe, err := os.Executable()
	if err != nil {
		return "", err
	}
	if p, err := filepath.EvalSymlinks(exe); err == nil {
		exe = p
	}
	return exe, nil
}
