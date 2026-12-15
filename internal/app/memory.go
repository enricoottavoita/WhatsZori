package app

import (
	"os"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// Keeping the webview small. The window is a whole Chromium; most of what it holds is the page
// (scripts, DOM, decoded pictures), so:
//   - after a while in the tray the main window's page is swapped for an empty one (?window=sleep)
//     and loaded again when the window comes back; Go keeps receiving and notifying meanwhile, and
//     keeps the unread badge itself;
//   - a hidden or minimised window asks WebView2 to keep its memory low (setMemoryTarget);
//   - every window shares one renderer process, and Chromium's background extras are off.

// how long the window sits in the tray before its page is put to sleep
const sleepAfter = 5 * time.Minute

// the empty page the window holds while asleep
const sleepURL = "/?window=sleep"

// EnvSleepAfter shortens that (in seconds), for trying it out.
const EnvSleepAfter = "WHATSZORI_SLEEP_AFTER"

func sleepDelay() time.Duration {
	if s, err := strconv.Atoi(os.Getenv(EnvSleepAfter)); err == nil && s > 0 {
		return time.Duration(s) * time.Second
	}
	return sleepAfter
}

// browser-wide WebView2 switches (they apply to every window)
var browserArgs = []string{
	// the main window, notifications and chat windows are one site: one renderer process for all
	"--renderer-process-limit=1",
	// no component updates, variations or other fetching nobody asked for
	"--disable-background-networking",
	"--disable-component-update",
	"--disable-sync",
	"--no-first-run",
}

// features of the browser the app never uses
var disabledFeatures = []string{
	"Translate",
	"msEdgeTranslate",
	"AutofillServerCommunication",
	"OptimizationHints",
	"MediaRouter",
	"SpareRendererForSitePerProcess",
	"msWebOOUI",
	"msPdfOOUI",
	"msEdgeShopping",
	"msImplicitSignin",
}

type sleeper struct {
	a        *App
	mu       sync.Mutex
	timer    *time.Timer
	sleeping atomic.Bool
}

// hidden: the window went to the tray; its page sleeps if it stays there.
func (s *sleeper) hidden() {
	application.InvokeAsync(func() { setMemoryTarget(s.a.window, true) })
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.timer != nil {
		s.timer.Stop()
	}
	s.timer = time.AfterFunc(sleepDelay(), func() { application.InvokeAsync(s.sleep) })
}

// main thread
func (s *sleeper) sleep() {
	w := s.a.window
	if w == nil || w.IsVisible() || s.sleeping.Load() {
		return
	}
	s.sleeping.Store(true)
	w.SetURL(sleepURL)
	setMemoryTarget(w, true)
}

// wake loads the app again if it slept; main thread. Reports whether it did (the page starts
// over, so a chat to open has to wait for it: see accounts' pending).
func (s *sleeper) wake() bool {
	s.mu.Lock()
	if s.timer != nil {
		s.timer.Stop()
		s.timer = nil
	}
	s.mu.Unlock()
	setMemoryTarget(s.a.window, false)
	if !s.sleeping.Swap(false) {
		return false
	}
	s.a.window.SetURL("/")
	return true
}

func (s *sleeper) asleep() bool { return s.sleeping.Load() }
