package app

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"github.com/whatszori/WhatsZori/internal/locale"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"

	"github.com/wailsapp/wails/v3/pkg/application"
	wailsevents "github.com/wailsapp/wails/v3/pkg/events"

	"github.com/whatszori/WhatsZori/internal/accounts"
	"github.com/whatszori/WhatsZori/internal/assets"
	"github.com/whatszori/WhatsZori/internal/backup"
	"github.com/whatszori/WhatsZori/internal/boot"
	"github.com/whatszori/WhatsZori/internal/config"
	"github.com/whatszori/WhatsZori/internal/core"
	"github.com/whatszori/WhatsZori/internal/domain"
	"github.com/whatszori/WhatsZori/internal/events"
	"github.com/whatszori/WhatsZori/internal/market"
	"github.com/whatszori/WhatsZori/internal/notify"
	"github.com/whatszori/WhatsZori/internal/security"
	"github.com/whatszori/WhatsZori/internal/services"
	"github.com/whatszori/WhatsZori/internal/settings"
	"github.com/whatszori/WhatsZori/internal/sounds"
	"github.com/whatszori/WhatsZori/internal/systheme"
	"github.com/whatszori/WhatsZori/internal/transcribe"
	"github.com/whatszori/WhatsZori/internal/update"
	"github.com/whatszori/WhatsZori/internal/uploads"
)

// Version is overridden at build time with -ldflags "-X .../internal/app.Version=...".
var Version = "1.4.0-dev"

const (
	appID = "io.github.whatszori.whatszori"
	title = "WhatsZori"

	// --wz-bg-app from tokens.css, used until the frontend reports the real background
	defaultLightBg = "#e9e9eb"
	defaultDarkBg  = "#121214"
)

type App struct {
	cfg      config.Config
	store    *settings.Store
	boot     *boot.Sentinel
	sysTheme *services.SystemTheme

	wails  *application.App
	window *application.WebviewWindow

	accounts *accounts.Manager
	guard    *security.Guard
	notifier notify.Desktop
	toasts   *toastWindow
	chatWins *chatWindows
	sleep    *sleeper
	tray     *tray
	uploads  *uploads.Store
	quitting atomic.Bool
	focused  atomic.Bool
	// started into the tray with the window maximised last time: it maximises when first shown
	maximiseOnShow atomic.Bool

	mu     sync.Mutex
	state  windowState
	normal rect
}

type windowState struct {
	X         int  `json:"x"`
	Y         int  `json:"y"`
	Width     int  `json:"width"`
	Height    int  `json:"height"`
	Maximised bool `json:"maximised"`
	// the "still running in the tray" note was shown once
	TrayNoticed bool   `json:"trayNoticed,omitempty"`
	Dark        *bool  `json:"dark,omitempty"`
	Background  string `json:"background,omitempty"`
}

func New(cfg config.Config, frontend fs.FS) (*App, error) {
	// a backup restored before the restart goes in place before anything is opened
	if aside, err := backup.ApplyPending(cfg.Paths.Root); err != nil {
		slog.Error("restore backup", "error", err)
	} else if aside != "" {
		slog.Info("restored a backup; the previous data is kept", "folder", filepath.Base(aside))
	}
	if err := cfg.Paths.Ensure(); err != nil {
		return nil, err
	}
	store, err := settings.Open(cfg.Paths.SettingsFile())
	if err != nil {
		return nil, err
	}
	a := &App{
		cfg:      cfg,
		store:    store,
		boot:     boot.New(cfg.Paths.BootMarker(), cfg.Flags.SafeMode),
		sysTheme: services.NewSystemTheme(systheme.New(), events.Wails{}),
	}
	store.Decode(services.KeyWindow, &a.state)
	// the tray and notifications speak the language chosen in the window
	locale.Use(func() string {
		var s struct {
			Appearance struct {
				Language string `json:"language"`
			} `json:"appearance"`
		}
		store.Decode(services.KeyApp, &s)
		return s.Appearance.Language
	})

	// the app lock; with encrypted databases nothing opens before the password
	guard, err := security.Open(filepath.Join(cfg.Paths.Root, "security.json"))
	if err != nil {
		return nil, err
	}
	a.guard = guard
	acc, err := accounts.New(context.Background(), accounts.Options{
		Paths:     cfg.Paths,
		Settings:  store,
		Version:   Version,
		NoConnect: cfg.Flags.NoConnect,
		Out:       events.Wails{},
		Setup: func(c *core.Core) {
			c.SetFolderOpener(func(dir string) error { return a.wails.Env.OpenFileManager(dir, false) })
		},
		Deferred: guard.State().Encrypted,
		Hidden:   guard.Locked,
	})
	if err != nil {
		return nil, err
	}
	a.accounts = acc
	guard.OnLock(func() { events.Wails{}.Emit(events.LockChanged, domain.LockChangedEvent{Locked: true}) })
	go guard.Run(make(chan struct{}))
	locked := func() bool { return guard.Locked() || !acc.Opened() }
	// plugins are the app's, not an account's: their grants live in the first account's database
	mainDB := func() *sql.DB {
		if c := acc.Main(); c != nil {
			return c.DB
		}
		return nil
	}
	cur := acc.Current
	// notification sounds and stickers' sounds: the built-in ones and the user's copies
	soundLib, err := sounds.Open(filepath.Join(cfg.Paths.Root, "sounds"))
	if err != nil {
		return nil, err
	}
	sounds.SetDefault(soundLib)
	// files waiting in the attachment preview; emptied on start and on quit
	up, err := uploads.New(filepath.Join(cfg.Paths.Root, "uploads"))
	if err != nil {
		return nil, err
	}
	a.uploads = up
	pluginSvc := services.NewPlugins(cfg.Paths.Plugins, mainDB, a.boot.SafeMode, services.PluginOptions{
		AppVersion:   Version,
		Emit:         events.Wails{},
		Uploads:      up,
		PickSavePath: desktop{a}.PickSavePath,
		Notify: func(title, body string) error {
			if c := acc.Current(); c != nil {
				return c.PluginNotification(title, body)
			}
			return nil
		},
	})
	a.toasts = newToastWindow(a)
	a.chatWins = newChatWindows(a)
	a.sleep = &sleeper{a: a}
	if cfg.Flags.Tray {
		// started with the system into the tray: the page isn't loaded until the window is opened
		a.sleep.sleeping.Store(true)
	}
	// while the page sleeps, Go keeps the unread badge and holds a notification's chat for it
	acc.SetAsleep(a.sleep.asleep)
	acc.OnUnread(func(n int) {
		if a.sleep.asleep() {
			a.SetUnread(n)
		}
	})
	a.tray = newTray(a)
	// Windows (and macOS) go through Wails' toast service; Linux talks the freedesktop spec
	// itself, which GNOME, KDE and the rest share. See internal/notify.
	var toastService []application.Service
	if runtime.GOOS == "linux" {
		a.notifier = notify.NewFreedesktop("WhatsZori", title, "WhatsZori")
	} else {
		w := notify.NewWails()
		a.notifier = w
		toastService = append(toastService, application.NewService(w.NS))
	}
	if cfg.Flags.NoConnect {
		slog.Warn("WhatsApp connection disabled", "env", config.EnvNoConnect)
	}

	systemSvc := services.NewSystem(Version, cfg.Paths, a.boot, shell{a})
	settingsSvc := services.NewSettings(store, events.Wails{})
	settingsSvc.Locked = locked
	windowSvc := services.NewWindow(a)
	lockSvc := services.NewLock(guard, acc, events.Wails{})
	toastsSvc := &Toasts{t: a.toasts}
	// what the lock screen (and the notification window) may still call
	allowed := methodIDs(lockSvc, systemSvc, windowSvc, a.sysTheme, toastsSvc)
	allowed[fnvID("github.com/whatszori/WhatsZori/internal/services.Settings.Get")] = true
	for _, s := range toastService {
		for id := range methodIDs(s.Instance()) {
			allowed[id] = true
		}
	}

	// a second launch exits inside application.New (single instance), so nothing below runs for it
	a.wails = application.New(application.Options{
		// Windows keys toast registration on this name; a second profile gets its own, so its
		// toasts don't re-point the main install's click handler at another exe
		Name:        appName(cfg),
		Description: "Desktop WhatsApp client",
		Services: append(toastService,
			application.NewService(systemSvc),
			application.NewService(lockSvc),
			application.NewService(services.NewVoice(cur, transcribe.New(filepath.Join(cfg.Paths.Root, "whisper")), events.Wails{})),
			application.NewService(services.NewBackup(acc, cfg.Paths.Root, Version, backupDesk{a}, events.Wails{}, a.restart)),
			application.NewService(services.NewUpdates(Version, events.Wails{}, a.quit)),
			application.NewService(services.NewNews(Version)),
			application.NewService(settingsSvc),
			application.NewService(a.sysTheme),
			application.NewService(services.NewThemes(cfg.Paths.Themes, events.Wails{}, filePicker{a})),
			application.NewService(windowSvc),
			application.NewService(services.NewAuth(cur, acc.Start, acc.Stop)),
			application.NewService(services.NewAccounts(acc)),
			application.NewService(services.NewChats(cur)),
			application.NewService(services.NewCalls(cur)),
			application.NewService(services.NewHidden(guard, acc)),
			application.NewService(services.NewMessages(cur, filePicker{a}, up)),
			application.NewService(services.NewProfile(cur)),
			application.NewService(services.NewPrivacy(cur)),
			application.NewService(services.NewContacts(cur)),
			application.NewService(services.NewStatus(cur, filePicker{a}, up)),
			application.NewService(services.NewStickers(cur, cfg.Paths.Stickers)),
			application.NewService(pluginSvc),
			application.NewService(services.NewMarketplace(market.New(cfg.Paths.Plugins, cfg.Paths.Themes, Version), pluginSvc)),
			application.NewService(services.NewMedia(cur, desktop{a})),
			application.NewService(services.NewStorage(cur)),
			application.NewService(services.NewSounds(soundLib, cur)),
			application.NewService(services.NewStartup()),
			application.NewService(services.NewExport(cur, desktop{a})),
			application.NewService(services.NewNotifications(cur)),
			application.NewService(toastsSvc),
		),
		Assets: application.AssetOptions{
			Handler: application.AssetFileServerFS(frontend),
			Middleware: application.ChainMiddleware(lockGuard(locked, allowed, assets.MediaPrefix, assets.AvatarPrefix), assets.Middleware(assets.Options{
				ThemesDir:   cfg.Paths.Themes,
				PluginsDir:  cfg.Paths.Plugins,
				StickersDir: cfg.Paths.Stickers,
				// the active account's files
				Media: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					if c := acc.Current(); c != nil {
						c.Media.Handler(assets.MediaPrefix).ServeHTTP(w, r)
						return
					}
					http.NotFound(w, r)
				}),
				Avatars: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					if c := acc.Current(); c != nil {
						c.Avatars.Handler(assets.AvatarPrefix).ServeHTTP(w, r)
						return
					}
					http.NotFound(w, r)
				}),
				Uploads:   up.Handler(assets.UploadsPrefix),
				Sounds:    sounds.Handler(assets.SoundsPrefix),
				HTMLAttrs: a.htmlAttrs,
				CSP:       pageCSP(),
			})),
		},
		SingleInstance: &application.SingleInstanceOptions{
			UniqueID:               instanceID(cfg),
			OnSecondInstanceLaunch: func(application.SecondInstanceData) { a.focus() },
		},
		Mac: application.MacOptions{
			ApplicationShouldTerminateAfterLastWindowClosed: true,
		},
		Windows: application.WindowsOptions{
			AdditionalBrowserArgs: append(append([]string{}, browserArgs...), debugBrowserArgs()...),
			DisabledFeatures:      disabledFeatures,
		},
		OnShutdown: func() {
			a.saveWindowState()
			a.uploads.Close()
		},
	})

	a.boot.Begin()
	if a.boot.SafeMode() {
		slog.Warn("starting in safe mode", "recovered", a.boot.Recovered())
	}
	a.createWindow()
	a.tray.setup(frontend)
	return a, nil
}

func (a *App) Run() error { return a.wails.Run() }

func (a *App) startDark() bool {
	var s struct {
		Appearance struct {
			Theme string `json:"theme"`
		} `json:"appearance"`
	}
	a.store.Decode(services.KeyApp, &s)
	switch s.Appearance.Theme {
	case "dark":
		return true
	case "light":
		return false
	}
	return a.sysTheme.Current().IsDark()
}

func (a *App) htmlAttrs() map[string]string {
	attrs := map[string]string{"data-wz-shell": "wails"}
	if a.startDark() {
		attrs["data-theme"] = "dark"
	} else {
		attrs["data-theme"] = "light"
	}
	return attrs
}

func (a *App) startBackground(dark bool) application.RGBA {
	hex := defaultLightBg
	if dark {
		hex = defaultDarkBg
	}
	// the saved one includes whatever a theme did to the background, but only if it's for the same mode
	if a.state.Background != "" && a.state.Dark != nil && *a.state.Dark == dark {
		hex = a.state.Background
	}
	r, g, b, ok := systheme.ParseHex(hex)
	if !ok {
		r, g, b, _ = systheme.ParseHex(defaultLightBg)
	}
	return application.NewRGB(r, g, b)
}

func (a *App) createWindow() {
	dark := a.startDark()
	theme := application.Light
	if dark {
		theme = application.Dark
	}
	w, h := a.state.Width, a.state.Height
	if w <= 0 || h <= 0 {
		w, h = DefaultWidth, DefaultHeight
	}
	a.normal = rect{a.state.X, a.state.Y, w, h}

	a.window = a.wails.Window.NewWithOptions(application.WebviewWindowOptions{
		Name:             "main",
		Title:            title,
		Width:            max(w, MinWidth),
		Height:           max(h, MinHeight),
		MinWidth:         MinWidth,
		MinHeight:        MinHeight,
		InitialPosition:  application.WindowCentered,
		BackgroundColour: a.startBackground(dark),
		URL:              a.startURL(),
		// shown once the saved position has been checked against the current screens
		Hidden: true,
		Windows: application.WindowsWindow{
			// voice notes record in the page; without this WebView2 asks every time
			Permissions: map[application.CoreWebView2PermissionKind]application.CoreWebView2PermissionState{
				application.CoreWebView2PermissionKindMicrophone: application.CoreWebView2PermissionStateAllow,
			},
			// set explicitly, not SystemDefault: with SystemDefault Wails would flip the title bar
			// on OS changes even when the app theme is fixed to light or dark
			Theme: theme,
		},
	})

	a.window.OnWindowEvent(wailsevents.Common.WindowDidMove, func(*application.WindowEvent) { a.trackNormal() })
	a.window.OnWindowEvent(wailsevents.Common.WindowDidResize, func(*application.WindowEvent) { a.trackNormal() })
	// a hook, not a listener: it can cancel the close
	a.window.RegisterHook(wailsevents.Common.WindowClosing, func(e *application.WindowEvent) {
		if !a.quitting.Load() && a.tray.available() && a.closeToTray() {
			// keep running (and receiving messages) in the tray
			e.Cancel()
			a.saveWindowState()
			a.window.Hide()
			a.sleep.hidden()
			a.trayNotice()
			return
		}
		a.saveWindowState()
		// the hidden toast window would otherwise keep the process alive with no window to see
		application.InvokeAsync(a.quit)
	})
	a.toasts.create()

	a.window.OnWindowEvent(wailsevents.Common.WindowFocus, func(*application.WindowEvent) {
		a.focused.Store(true)
		// stop the taskbar flash a notification started
		a.window.Flash(false)
	})
	// back from the tray: Windows made the taskbar button anew, without the badge
	a.window.OnWindowEvent(wailsevents.Common.WindowShow, func(*application.WindowEvent) {
		application.InvokeAsync(a.tray.badge.apply)
	})
	// minimised: the webview keeps its memory low until it's back
	a.window.OnWindowEvent(wailsevents.Common.WindowMinimise, func(*application.WindowEvent) {
		application.InvokeAsync(func() { setMemoryTarget(a.window, true) })
	})
	for _, ev := range []wailsevents.WindowEventType{wailsevents.Common.WindowUnMinimise, wailsevents.Common.WindowRestore} {
		a.window.OnWindowEvent(ev, func(*application.WindowEvent) {
			application.InvokeAsync(func() { setMemoryTarget(a.window, false) })
		})
	}
	a.window.OnWindowEvent(wailsevents.Common.WindowLostFocus, func(*application.WindowEvent) { a.focused.Store(false) })

	a.wails.Event.OnApplicationEvent(wailsevents.Common.ApplicationStarted, func(*application.ApplicationEvent) {
		application.InvokeAsync(func() {
			// before the main window shows, so the one moment the toast window grabs focus is
			// while nothing else has it yet
			if a.toasts.win != nil {
				primeToastWindow(a.toasts.win)
			}
			a.placeWindow()
		})
		// D-Bus setup can take a moment; not on the UI thread
		desk := notify.Switch{
			System: a.notifier,
			Custom: a.toasts,
			UseCustom: func() bool {
				if c := a.accounts.Main(); c != nil {
					return c.CustomToasts(runtime.GOOS == "windows")
				}
				return runtime.GOOS == "windows"
			},
		}
		go a.accounts.SetDesktop(context.Background(), flashing{desk, a}, a.focused.Load, a.focus)
	})
}

// startURL: the app, or an empty page when it starts in the tray (see inTray).
func (a *App) startURL() string {
	if a.sleep.asleep() {
		return sleepURL
	}
	return "/"
}

// inTray decides, at startup, whether the window stays in the tray: started that way (with the
// system), there is a tray, and the window wouldn't be needed to sign in or unlock.
func (a *App) inTray() bool {
	if !a.cfg.Flags.Tray {
		return false
	}
	ok := a.tray.available() && a.accounts.Opened()
	if ok {
		c := a.accounts.Main()
		ok = c != nil && c.Mgr.Status().State == domain.AuthLoggedIn
	}
	if !ok {
		a.sleep.wake()
	}
	return ok
}

func (a *App) placeWindow() {
	tray := a.inTray()
	if tray {
		a.sleep.hidden()
	} else {
		defer a.window.Show()
	}

	var screens []rect
	for _, s := range a.wails.Screen.GetAll() {
		screens = append(screens, rect{s.WorkArea.X, s.WorkArea.Y, s.WorkArea.Width, s.WorkArea.Height})
	}

	a.mu.Lock()
	saved := a.state
	a.mu.Unlock()

	w, h := fitSize(saved.Width, saved.Height, screens)
	target := rect{saved.X, saved.Y, w, h}
	if saved.Width > 0 && reachable(target, screens) {
		a.window.SetBounds(application.Rect{X: target.X, Y: target.Y, Width: target.W, Height: target.H})
	} else if w != saved.Width || h != saved.Height {
		a.window.SetSize(w, h)
		a.window.Center()
	}
	if saved.Maximised {
		if tray {
			a.maximiseOnShow.Store(true)
		} else {
			a.window.Maximise()
		}
	}
}

func (a *App) trackNormal() {
	if a.window.IsMaximised() || a.window.IsMinimised() || a.window.IsFullscreen() {
		return
	}
	b := a.window.Bounds()
	if b.Width <= 0 || b.Height <= 0 {
		return
	}
	a.mu.Lock()
	a.normal = rect{b.X, b.Y, b.Width, b.Height}
	a.mu.Unlock()
}

func (a *App) saveWindowState() {
	if a.window == nil {
		return
	}
	maximised := a.window.IsMaximised()
	if !maximised && !a.window.IsMinimised() {
		a.trackNormal()
	}
	a.mu.Lock()
	a.state.X, a.state.Y, a.state.Width, a.state.Height = a.normal.X, a.normal.Y, a.normal.W, a.normal.H
	a.state.Maximised = maximised
	state := a.state
	a.mu.Unlock()
	if err := a.store.Set(services.KeyWindow, state); err != nil {
		slog.Error("save window state", "error", err)
	}
}

// ApplyTheme implements services.ThemeTarget.
func (a *App) ApplyTheme(dark bool, background string) {
	setNativeDark(a.window, dark)
	r, g, b, ok := systheme.ParseHex(background)
	if ok {
		a.window.SetBackgroundColour(application.NewRGB(r, g, b))
	}
	a.chatWins.retheme(dark, application.NewRGB(r, g, b), ok)
	a.mu.Lock()
	a.state.Dark = &dark
	if background != "" {
		a.state.Background = background
	}
	a.mu.Unlock()
}

// OpenChatWindow implements services.ThemeTarget.
func (a *App) OpenChatWindow(jid, name string) { a.chatWins.show(jid, name) }

func (a *App) focus() {
	application.InvokeAsync(func() {
		// a page asleep in the tray loads again first
		a.sleep.wake()
		if a.window.IsMinimised() {
			a.window.UnMinimise()
		}
		a.window.Show()
		if a.maximiseOnShow.Swap(false) {
			a.window.Maximise()
		}
		a.window.Focus()
	})
}

// EnvDebugPort opens the WebView2 DevTools protocol on that port, for driving the real app from
// Playwright. WebView2's own WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS is ignored because Wails always
// passes arguments of its own.
const EnvDebugPort = "WHATSZORI_WEBVIEW_DEBUG_PORT"

func debugBrowserArgs() []string {
	port, err := strconv.Atoi(os.Getenv(EnvDebugPort))
	if err != nil || port <= 0 || port > 65535 {
		return nil
	}
	return []string{"--remote-debugging-port=" + strconv.Itoa(port)}
}

type shell struct{ a *App }

func (s shell) OpenURL(url string) error     { return s.a.wails.Browser.OpenURL(url) }
func (s shell) OpenFolder(path string) error { return s.a.wails.Env.OpenFileManager(path, false) }

type filePicker struct{ a *App }

func (p filePicker) PickFile(title string) (string, error) {
	return p.a.wails.Dialog.OpenFile().SetTitle(title).AttachToWindow(p.a.window).PromptForSingleSelection()
}

func (p filePicker) PickFiles(title string) ([]string, error) {
	return p.a.wails.Dialog.OpenFile().SetTitle(title).AttachToWindow(p.a.window).PromptForMultipleSelection()
}

type desktop struct{ a *App }

func (d desktop) PickSavePath(title, name string) (string, error) {
	return d.a.wails.Dialog.SaveFile().SetMessage(title).SetFilename(name).AttachToWindow(d.a.window).PromptForSingleSelection()
}

func (d desktop) RevealFile(path string) error { return d.a.wails.Env.OpenFileManager(path, true) }

func (d desktop) PickFolder(title string) (string, error) {
	return d.a.wails.Dialog.OpenFile().SetTitle(title).CanChooseDirectories(true).CanChooseFiles(false).
		CanCreateDirectories(true).AttachToWindow(d.a.window).PromptForSingleSelection()
}

// instanceID is per profile: a second launch with the same config folder focuses the running
// window, but WHATSZORI_CONFIG_DIR pointing elsewhere is another account and may run alongside.
func instanceID(cfg config.Config) string {
	if os.Getenv(config.EnvDir) == "" {
		return appID
	}
	sum := sha256.Sum256([]byte(strings.ToLower(filepath.Clean(cfg.Paths.Root))))
	return appID + "." + hex.EncodeToString(sum[:6])
}

func appName(cfg config.Config) string {
	if os.Getenv(config.EnvDir) == "" {
		return title
	}
	sum := sha256.Sum256([]byte(strings.ToLower(filepath.Clean(cfg.Paths.Root))))
	return title + "-" + hex.EncodeToString(sum[:4])
}

// flashing also flashes the taskbar button when a notification arrives while the window is in
// the background, like other messengers do.
type flashing struct {
	notify.Desktop
	a *App
}

func (f flashing) Show(t notify.Toast) error {
	err := f.Desktop.Show(t)
	if !f.a.focused.Load() {
		application.InvokeAsync(func() { f.a.window.Flash(true) })
	}
	return err
}

func (a *App) quit() {
	a.quitting.Store(true)
	a.wails.Quit()
}

// closeToTray is AppSettings.tray.closeToTray, on unless turned off.
func (a *App) closeToTray() bool {
	var s struct {
		Tray struct {
			CloseToTray *bool `json:"closeToTray"`
		} `json:"tray"`
	}
	a.store.Decode(services.KeyApp, &s)
	return s.Tray.CloseToTray == nil || *s.Tray.CloseToTray
}

// trayNotice tells the user, once, that closing the window didn't quit the app.
func (a *App) trayNotice() {
	a.mu.Lock()
	seen := a.state.TrayNoticed
	a.state.TrayNoticed = true
	a.mu.Unlock()
	if seen {
		return
	}
	a.saveWindowState()
	if c := a.accounts.Current(); c != nil {
		c.Notify.Info(locale.T("WhatsZori is still running in the tray and keeps receiving messages. Quit it from the tray icon."))
	}
}

// SetUnread implements services.ThemeTarget: the frontend reports unread chats.
func (a *App) SetUnread(n int) { a.tray.setUnread(max(n, 0)) }

// pageCSP is off under `wails3 dev`: Vite's dev page needs inline scripts and its websocket.
func pageCSP() string {
	if os.Getenv("FRONTEND_DEVSERVER_URL") != "" {
		return ""
	}
	return assets.PageCSP
}

type backupDesk struct{ a *App }

func (b backupDesk) PickSavePath(title, name string) (string, error) {
	return desktop(b).PickSavePath(title, name)
}

func (b backupDesk) PickFile(title string) (string, error) { return filePicker(b).PickFile(title) }

// restart starts WhatsZori again (the new process waits for this one) and quits.
func (a *App) restart() error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	if err := update.Start(exe); err != nil {
		return err
	}
	application.InvokeAsync(a.quit)
	return nil
}
