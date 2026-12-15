package app

import (
	"log/slog"
	"sync"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/w32"
)

// taskbarBadge puts the unread count on the main window's taskbar button (ITaskbarList3).
type taskbarBadge struct {
	a  *App
	mu sync.Mutex
	n  int

	// main thread only
	tb     *w32.ITaskbarList3
	failed bool
}

func newTaskbarBadge(a *App) *taskbarBadge { return &taskbarBadge{a: a} }

// set shows n (0 clears it); any goroutine.
func (b *taskbarBadge) set(n int) {
	b.mu.Lock()
	b.n = n
	b.mu.Unlock()
	application.InvokeAsync(b.apply)
}

// apply puts the last count on again: also after the window comes back from the tray, when
// Windows has made the button anew without it.
func (b *taskbarBadge) apply() {
	b.mu.Lock()
	n := b.n
	b.mu.Unlock()
	w := b.a.window
	if w == nil {
		return
	}
	hwnd := uintptr(w.NativeWindow())
	if hwnd == 0 {
		return
	}
	if b.tb == nil {
		if b.failed {
			return
		}
		tb, err := w32.NewTaskbarList3()
		if err != nil {
			b.failed = true
			slog.Warn("taskbar badge unavailable", "error", err)
			return
		}
		b.tb = tb
	}
	if n <= 0 {
		_ = b.tb.SetOverlayIcon(hwnd, 0, nil)
		return
	}
	icon, err := w32.CreateSmallHIconFromImage(badgePNG(n))
	if err != nil {
		return
	}
	defer w32.DestroyIcon(icon)
	_ = b.tb.SetOverlayIcon(hwnd, icon, nil)
}
