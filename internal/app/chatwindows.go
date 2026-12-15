package app

import (
	"net/url"
	"strings"
	"sync"

	"github.com/wailsapp/wails/v3/pkg/application"
	wailsevents "github.com/wailsapp/wails/v3/pkg/events"
)

// Chat windows: one chat on its own, next to the main window (the same page with ?window=chat).
// One window per chat; asking again brings it to the front. They close with the app; the page
// closes its own window when the account changes (the chat belongs to the old one).

const (
	chatWindowWidth  = 480
	chatWindowHeight = 720
)

type chatWindows struct {
	a  *App
	mu sync.Mutex
	// chat JID -> its window
	open map[string]*application.WebviewWindow
}

func newChatWindows(a *App) *chatWindows {
	return &chatWindows{a: a, open: map[string]*application.WebviewWindow{}}
}

func windowTitle(name string) string {
	name = strings.TrimSpace(name)
	if name == "" {
		return title
	}
	return name + " — " + title
}

func (c *chatWindows) show(jid, name string) {
	c.mu.Lock()
	w := c.open[jid]
	c.mu.Unlock()
	if w != nil {
		application.InvokeAsync(func() {
			if w.IsMinimised() {
				w.UnMinimise()
			}
			w.Show()
			w.Focus()
		})
		return
	}
	dark := c.a.startDark()
	theme := application.Light
	if dark {
		theme = application.Dark
	}
	application.InvokeSync(func() {
		w = c.a.wails.Window.NewWithOptions(application.WebviewWindowOptions{
			Name:             "chat:" + jid,
			Title:            windowTitle(name),
			Width:            chatWindowWidth,
			Height:           chatWindowHeight,
			MinWidth:         360,
			MinHeight:        420,
			InitialPosition:  application.WindowCentered,
			BackgroundColour: c.a.startBackground(dark),
			URL:              "/?window=chat&jid=" + url.QueryEscape(jid),
			Windows: application.WindowsWindow{
				Permissions: map[application.CoreWebView2PermissionKind]application.CoreWebView2PermissionState{
					application.CoreWebView2PermissionKindMicrophone: application.CoreWebView2PermissionStateAllow,
				},
				Theme: theme,
			},
		})
	})
	c.mu.Lock()
	c.open[jid] = w
	c.mu.Unlock()
	w.OnWindowEvent(wailsevents.Common.WindowClosing, func(*application.WindowEvent) {
		c.mu.Lock()
		if c.open[jid] == w {
			delete(c.open, jid)
		}
		c.mu.Unlock()
	})
}

// retheme matches every chat window's title bar to the app's mode.
func (c *chatWindows) retheme(dark bool, bg application.RGBA, hasBg bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	for _, w := range c.open {
		setNativeDark(w, dark)
		if hasBg {
			w.SetBackgroundColour(bg)
		}
	}
}
