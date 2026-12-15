package services

import (
	"github.com/whatszori/WhatsZori/internal/autostart"
	"github.com/whatszori/WhatsZori/internal/domain"
)

// Startup is starting WhatsZori with the system and the desktop shortcut.
type Startup struct{}

func NewStartup() *Startup { return &Startup{} }

func (*Startup) Get() domain.StartupState {
	st := autostart.Get()
	return domain.StartupState{Supported: st.Supported, Enabled: st.Enabled, Tray: st.Tray,
		ShortcutSupported: st.ShortcutSupported, ShortcutExists: st.ShortcutExists}
}

// SetAutostart starts WhatsZori with the system (tray: in the tray, without its window) or stops that.
func (*Startup) SetAutostart(on, tray bool) error { return autostart.Set(on, tray) }

// CreateShortcut puts a WhatsZori shortcut on the desktop.
func (*Startup) CreateShortcut() error { return autostart.CreateShortcut() }
