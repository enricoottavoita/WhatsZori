package services

import (
	"fmt"

	"go.mau.fi/whatsmeow/types"

	"github.com/whatszori/WhatsZori/internal/systheme"
)

// ThemeTarget is the main window as far as theming goes; the app implements it.
type ThemeTarget interface {
	ApplyTheme(dark bool, background string)
	// unread chats, for the tray icon and the taskbar badge
	SetUnread(n int)
	// a chat in a window of its own (brought to the front if it's open already)
	OpenChatWindow(jid, name string)
}

type Window struct {
	target ThemeTarget
}

func NewWindow(target ThemeTarget) *Window { return &Window{target: target} }

// SetTheme is called by the frontend whenever the resolved theme changes. The background is the
// page's actual background, so the native window (resize gaps, next startup) matches it.
func (w *Window) SetTheme(dark bool, background string) error {
	if background != "" {
		if _, _, _, ok := systheme.ParseHex(background); !ok {
			return fmt.Errorf("background must be #rrggbb, got %q", background)
		}
	}
	w.target.ApplyTheme(dark, background)
	return nil
}

// OpenChat opens the chat in a window of its own; name is its title.
func (w *Window) OpenChat(jid, name string) error {
	j, err := types.ParseJID(jid)
	if err != nil || j.User == "" {
		return fmt.Errorf("bad chat %q", jid)
	}
	w.target.OpenChatWindow(jid, name)
	return nil
}

// SetUnread is the number of chats with unread messages, as the chat list counts them.
func (w *Window) SetUnread(n int) { w.target.SetUnread(n) }
