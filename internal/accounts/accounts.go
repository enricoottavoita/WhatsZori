// Package accounts runs several WhatsApp accounts side by side. Each one is a core.Core with its
// own session, database, media and avatars; all of them stay connected, so messages and
// notifications arrive for every account. The window shows one at a time (the active one):
// only its events reach the frontend, and switching reloads the page onto another core.
//
// The first account lives in the config folder itself, where WhatsZori always kept its data, so
// nothing moves for people who had it before; the others get accounts/<id>/. Themes, plugins,
// stickers and settings are shared.
package accounts

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"strconv"
	"sync"
	"time"

	"github.com/whatszori/WhatsZori/internal/config"
	"github.com/whatszori/WhatsZori/internal/core"
	"github.com/whatszori/WhatsZori/internal/domain"
	"github.com/whatszori/WhatsZori/internal/events"
	"github.com/whatszori/WhatsZori/internal/notify"
	"github.com/whatszori/WhatsZori/internal/settings"
	"github.com/whatszori/WhatsZori/internal/store"
	"github.com/whatszori/WhatsZori/internal/store/repo"
)

const (
	KeyAccounts = "accounts"
	MainID      = "main"
	// the most accounts at once; each is a live connection
	MaxAccounts = 20
)

type entry struct {
	ID    string `json:"id"`
	Label string `json:"label,omitempty"`
}

type saved struct {
	List   []entry `json:"list"`
	Active string  `json:"active"`
}

type Options struct {
	Paths     config.Paths
	Settings  *settings.Store
	Version   string
	NoConnect bool
	Out       events.Emitter
	Log       *slog.Logger
	// called with each new core (folder opener and the like)
	Setup func(*core.Core)
	// don't open the accounts yet: their databases are encrypted and the key comes with the
	// password (Open)
	Deferred bool
	// true while WhatsZori is locked (notifications hide the text)
	Hidden func() bool
}

type Manager struct {
	o Options

	mu      sync.Mutex
	list    []entry
	cores   map[string]*core.Core
	active  string
	started bool
	ctx     context.Context
	// a notification click that switched accounts, for the reloaded page to open
	pending *domain.NotificationOpenEvent
	// the window's page is unloaded (asleep in the tray)
	asleep func() bool
	// every account's unread chats together, after a change
	onUnread func(total int)

	desk *mux
	// unread counts of the other accounts changed; coalesced
	poke chan struct{}

	// the databases' key (nil: plain files) and whether the accounts are open yet
	key     []byte
	opened  bool
	deskCtx context.Context
}

func New(ctx context.Context, o Options) (*Manager, error) {
	if o.Log == nil {
		o.Log = slog.Default()
	}
	m := &Manager{o: o, cores: map[string]*core.Core{}, poke: make(chan struct{}, 1)}
	m.desk = newMux(m)
	if !o.Deferred {
		if err := m.Open(ctx, nil); err != nil {
			return nil, err
		}
	}
	go m.unreadLoop()
	return m, nil
}

// Opened reports whether the accounts are open (they wait for the password when encrypted).
func (m *Manager) Opened() bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.opened
}

// Open opens every account's databases with key (nil: plain), then connects them if Start was
// already called and gives them the desktop's notifications.
func (m *Manager) Open(ctx context.Context, key []byte) error {
	m.mu.Lock()
	if m.opened {
		m.mu.Unlock()
		return nil
	}
	m.key = key
	m.list = nil
	m.mu.Unlock()
	o := m.o
	var s saved
	o.Settings.Decode(KeyAccounts, &s)
	if len(s.List) == 0 || s.List[0].ID != MainID {
		s.List = append([]entry{{ID: MainID}}, s.List...)
	}
	seen := map[string]bool{}
	for _, e := range s.List {
		if seen[e.ID] || !validID(e.ID) {
			continue
		}
		seen[e.ID] = true
		if _, err := m.open(ctx, e.ID); err != nil {
			if e.ID == MainID {
				m.closeAll()
				return err
			}
			o.Log.Error("open account", "error", err)
			continue
		}
		m.mu.Lock()
		m.list = append(m.list, e)
		m.mu.Unlock()
	}
	m.mu.Lock()
	m.active = MainID
	if s.Active != "" && m.cores[s.Active] != nil {
		m.active = s.Active
	}
	m.opened = true
	started, sctx, dctx := m.started, m.ctx, m.deskCtx
	m.mu.Unlock()
	if d, focused, show := m.desk.get(); d != nil {
		for _, e := range m.entries() {
			if c := m.core(e.ID); c != nil {
				c.SetDesktop(dctx, m.desk.forAccount(e.ID), focused, show)
			}
		}
	}
	if started {
		var errs []error
		for _, c := range m.all() {
			if err := c.Start(sctx); err != nil {
				errs = append(errs, err)
			}
		}
		return errors.Join(errs...)
	}
	return nil
}

// closeAll stops every open core and forgets them (a failed Open, or before a rekey).
func (m *Manager) closeAll() {
	m.mu.Lock()
	cores := m.cores
	m.cores = map[string]*core.Core{}
	m.opened = false
	m.mu.Unlock()
	for _, c := range cores {
		c.Stop()
	}
}

// Rekey rewrites every account's databases from the current key to another (nil decrypts
// them): the accounts are closed, rewritten one file at a time and opened again.
func (m *Manager) Rekey(ctx context.Context, key []byte) error {
	m.mu.Lock()
	from := m.key
	ids := make([]string, 0, len(m.list))
	for _, e := range m.list {
		ids = append(ids, e.ID)
	}
	m.mu.Unlock()
	m.closeAll()
	var errs []error
	for _, id := range ids {
		p := m.paths(id)
		for _, f := range []string{p.DataDB(), p.SessionDB()} {
			if err := store.Rekey(ctx, f, from, key); err != nil {
				errs = append(errs, err)
			}
		}
	}
	if err := errors.Join(errs...); err != nil {
		// whatever was rewritten opens with the new key, the rest with the old one; reopen
		// with the old key so the first account (rewritten first) tells
		m.o.Log.Error("rekey", "error", err)
		if oerr := m.Open(ctx, from); oerr != nil {
			return errors.Join(err, oerr)
		}
		return err
	}
	return m.Open(ctx, key)
}

// Snapshot writes plain copies of every account's databases under dir, laid out like the
// config folder (the first account at the top, the others in accounts/<id>/).
func (m *Manager) Snapshot(ctx context.Context, dir string) error {
	for _, e := range m.entries() {
		c := m.core(e.ID)
		if c == nil {
			continue
		}
		sub := dir
		if e.ID != MainID {
			sub = filepath.Join(dir, "accounts", e.ID)
		}
		if err := os.MkdirAll(sub, 0o755); err != nil {
			return err
		}
		if err := c.Snapshot(ctx, sub); err != nil {
			return err
		}
	}
	return nil
}

// Dirs are the folders an account keeps files in, by id (for backups).
func (m *Manager) Dirs() map[string]config.Paths {
	out := map[string]config.Paths{}
	for _, e := range m.entries() {
		out[e.ID] = m.paths(e.ID)
	}
	return out
}

func validID(id string) bool {
	if id == MainID {
		return true
	}
	_, err := strconv.ParseInt(id, 10, 64)
	return err == nil
}

func (m *Manager) paths(id string) config.Paths {
	p := m.o.Paths
	if id == MainID {
		return p
	}
	dir := filepath.Join(p.Root, "accounts", id)
	p.Root = dir
	p.Media = filepath.Join(dir, "media")
	p.Avatars = filepath.Join(dir, "avatars")
	return p
}

func (m *Manager) open(ctx context.Context, id string) (*core.Core, error) {
	p := m.paths(id)
	for _, d := range []string{p.Root, p.Media, p.Avatars} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			return nil, err
		}
	}
	// a file still plain while the rest are encrypted: an encryption that stopped halfway (or a
	// decryption, which is then undone); finish it before opening
	if m.key != nil {
		for _, f := range []string{p.DataDB(), p.SessionDB()} {
			if store.IsPlain(f) {
				if err := store.Rekey(ctx, f, nil, m.key); err != nil {
					return nil, err
				}
			}
		}
	}
	c, err := core.New(ctx, core.Options{
		Paths: p, Settings: m.o.Settings, Version: m.o.Version, NoConnect: m.o.NoConnect,
		Out: gate{m: m, id: id, out: m.o.Out}, Log: m.o.Log.With("account", id),
		PrivacyKey: PrivacyKey(id), Key: m.key, Hidden: m.o.Hidden,
	})
	if err != nil {
		return nil, fmt.Errorf("account %s: %w", id, err)
	}
	if m.o.Setup != nil {
		m.o.Setup(c)
	}
	m.mu.Lock()
	m.cores[id] = c
	m.mu.Unlock()
	return c, nil
}

// Current is the active account's core: what the window shows and the services act on.
// PrivacyKey is where an account keeps its own ghost mode: each number has its own.
func PrivacyKey(id string) string {
	if id == MainID {
		return core.KeyPrivacy
	}
	return core.KeyPrivacy + "@" + id
}

func (m *Manager) Current() *core.Core {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.cores[m.active]
}

// Main is the first account's core (plugin grants and the like live in its database).
func (m *Manager) Main() *core.Core {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.cores[MainID]
}

func (m *Manager) activeID() string {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.active
}

func (m *Manager) isActive(id string) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.active == id
}

// All is every open account.
func (m *Manager) All() []*core.Core { return m.all() }

func (m *Manager) all() []*core.Core {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make([]*core.Core, 0, len(m.list))
	for _, e := range m.list {
		if c := m.cores[e.ID]; c != nil {
			out = append(out, c)
		}
	}
	return out
}

// Start connects every account.
func (m *Manager) Start(ctx context.Context) error {
	m.mu.Lock()
	m.ctx, m.started = ctx, true
	m.mu.Unlock()
	var errs []error
	for _, c := range m.all() {
		if err := c.Start(ctx); err != nil {
			errs = append(errs, err)
		}
	}
	return errors.Join(errs...)
}

func (m *Manager) Stop() {
	for _, c := range m.all() {
		c.Stop()
	}
}

// SetDesktop gives every account (and those added later) the desktop's notifications, through
// a switchboard that sends a click to the account it came from.
func (m *Manager) SetDesktop(ctx context.Context, d notify.Desktop, focused func() bool, show func()) {
	m.mu.Lock()
	m.deskCtx = ctx
	m.mu.Unlock()
	m.desk.set(d, focused, show)
	if err := d.Start(ctx); err != nil {
		m.o.Log.Warn("desktop notifications unavailable", "error", err)
	}
	d.OnResponse(m.desk.dispatch)
	for _, e := range m.entries() {
		if c := m.core(e.ID); c != nil {
			c.SetDesktop(ctx, m.desk.forAccount(e.ID), focused, show)
		}
	}
}

// Core is one account's core (nil if there's no such account, or it isn't open).
func (m *Manager) Core(id string) *core.Core { return m.core(id) }

// Others are the ids of the accounts the window isn't showing, with their labels.
func (m *Manager) Others() []string {
	m.mu.Lock()
	defer m.mu.Unlock()
	var out []string
	for _, e := range m.list {
		if e.ID != m.active && m.cores[e.ID] != nil {
			out = append(out, e.ID)
		}
	}
	return out
}

// Label is how the window names an account: its label, else its name or number.
func (m *Manager) Label(id string) string {
	m.mu.Lock()
	var l string
	for _, e := range m.list {
		if e.ID == id {
			l = e.Label
		}
	}
	c := m.cores[id]
	m.mu.Unlock()
	if l != "" || c == nil {
		return l
	}
	if st := c.Mgr.Status(); st.Me != nil {
		if st.Me.Name != "" {
			return st.Me.Name
		}
		return st.Me.Phone
	}
	return ""
}

func (m *Manager) entries() []entry {
	m.mu.Lock()
	defer m.mu.Unlock()
	return append([]entry(nil), m.list...)
}

func (m *Manager) core(id string) *core.Core {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.cores[id]
}

func (m *Manager) save() error {
	m.mu.Lock()
	s := saved{List: append([]entry(nil), m.list...), Active: m.active}
	m.mu.Unlock()
	return m.o.Settings.Set(KeyAccounts, s)
}

// Add makes a new account (logged out: the window shows the QR code once it's switched to).
func (m *Manager) Add(ctx context.Context) (string, error) {
	m.mu.Lock()
	if len(m.list) >= MaxAccounts {
		m.mu.Unlock()
		return "", fmt.Errorf("at most %d accounts", MaxAccounts)
	}
	id := strconv.FormatInt(time.Now().UnixMilli(), 10)
	started, sctx := m.started, m.ctx
	m.mu.Unlock()
	c, err := m.open(ctx, id)
	if err != nil {
		return "", err
	}
	m.mu.Lock()
	m.list = append(m.list, entry{ID: id})
	m.mu.Unlock()
	if d, focused, show := m.desk.get(); d != nil {
		c.SetDesktop(sctx, m.desk.forAccount(id), focused, show)
	}
	if started {
		if err := c.Start(sctx); err != nil {
			return "", err
		}
	}
	return id, m.save()
}

// Switch makes another account the one the window shows. The page reloads after this.
func (m *Manager) Switch(id string) error {
	m.mu.Lock()
	if m.cores[id] == nil {
		m.mu.Unlock()
		return errors.New("no such account")
	}
	m.active = id
	m.mu.Unlock()
	return m.save()
}

// Rename sets an account's label ("" goes back to its name or number).
func (m *Manager) Rename(id, label string) error {
	m.mu.Lock()
	found := false
	for i := range m.list {
		if m.list[i].ID == id {
			m.list[i].Label = label
			found = true
		}
	}
	m.mu.Unlock()
	if !found {
		return errors.New("no such account")
	}
	m.changed()
	return m.save()
}

// Remove logs an account out and deletes its data from this computer. The first account can't
// be removed (its data is the config folder itself); it can be logged out instead.
func (m *Manager) Remove(ctx context.Context, id string) error {
	if id == MainID {
		return errors.New("the first account can be logged out, not removed")
	}
	c := m.core(id)
	if c == nil {
		return errors.New("no such account")
	}
	// best effort: offline, the phone still lists this device until it's removed there
	if c.Mgr.Status().State == domain.AuthLoggedIn {
		lctx, cancel := context.WithTimeout(ctx, 20*time.Second)
		_ = c.Mgr.Logout(lctx)
		cancel()
	}
	c.Stop()
	m.mu.Lock()
	delete(m.cores, id)
	list := m.list[:0]
	for _, e := range m.list {
		if e.ID != id {
			list = append(list, e)
		}
	}
	m.list = list
	if m.active == id {
		m.active = MainID
	}
	m.mu.Unlock()
	if err := os.RemoveAll(m.paths(id).Root); err != nil {
		m.o.Log.Warn("remove account folder", "error", err)
	}
	_ = m.o.Settings.Delete(PrivacyKey(id))
	m.changed()
	return m.save()
}

// List says who each account is, whether it's connected and how many chats are unread.
func (m *Manager) List(ctx context.Context) []domain.Account {
	m.mu.Lock()
	list := append([]entry(nil), m.list...)
	active := m.active
	m.mu.Unlock()
	out := make([]domain.Account, 0, len(list))
	for _, e := range list {
		c := m.core(e.ID)
		if c == nil {
			continue
		}
		st := c.Mgr.Status()
		a := domain.Account{ID: e.ID, Label: e.Label, Active: e.ID == active, State: st.State, Conn: c.Mgr.Conn()}
		if st.Me != nil {
			a.Name, a.Phone, a.JID = st.Me.Name, st.Me.Phone, st.Me.JID
		}
		a.Unread, _ = repo.UnreadChats(ctx, c.DB)
		out = append(out, a)
	}
	return out
}

// SetAsleep tells the manager how to know the window's page is unloaded (asleep in the tray): a
// notification clicked then keeps its chat for the page to take when it's loaded again.
func (m *Manager) SetAsleep(fn func() bool) {
	m.mu.Lock()
	m.asleep = fn
	m.mu.Unlock()
}

// OnUnread is told the unread chats of every account together whenever they may have changed.
func (m *Manager) OnUnread(fn func(total int)) {
	m.mu.Lock()
	m.onUnread = fn
	m.mu.Unlock()
}

func (m *Manager) pageAsleep() bool {
	m.mu.Lock()
	fn := m.asleep
	m.mu.Unlock()
	return fn != nil && fn()
}

// TakePending is the chat a notification click asked for before the page reloaded.
func (m *Manager) TakePending() *domain.NotificationOpenEvent {
	m.mu.Lock()
	defer m.mu.Unlock()
	p := m.pending
	m.pending = nil
	return p
}

// label is how notifications name an account (only when there's more than one).
func (m *Manager) label(id string) string {
	m.mu.Lock()
	n := len(m.list)
	var l string
	for _, e := range m.list {
		if e.ID == id {
			l = e.Label
		}
	}
	c := m.cores[id]
	m.mu.Unlock()
	if n < 2 || c == nil {
		return ""
	}
	if l != "" {
		return l
	}
	if st := c.Mgr.Status(); st.Me != nil {
		if st.Me.Name != "" {
			return st.Me.Name
		}
		return st.Me.Phone
	}
	return ""
}

// Changed asks for the accounts list to be sent again (unread counts moved).
func (m *Manager) Changed() { m.changed() }

func (m *Manager) changed() {
	select {
	case m.poke <- struct{}{}:
	default:
	}
}

// unreadLoop tells the window, at most every second or so, that the accounts list changed
// (unread counts of the accounts it isn't showing, mostly).
func (m *Manager) unreadLoop() {
	for range m.poke {
		time.Sleep(800 * time.Millisecond)
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		list := m.List(ctx)
		cancel()
		m.o.Out.Emit(events.AccountsChanged, domain.AccountsChangedEvent{Accounts: list})
		m.mu.Lock()
		fn := m.onUnread
		m.mu.Unlock()
		if fn != nil {
			total := 0
			for _, a := range list {
				if a.State == domain.AuthLoggedIn {
					total += a.Unread
				}
			}
			fn(total)
		}
	}
}

// gate passes an account's events to the window only while it's the active one; the others
// just nudge the accounts list (their unread counts).
type gate struct {
	m   *Manager
	id  string
	out events.Emitter
}

func (g gate) Emit(name string, data any) {
	if g.m.isActive(g.id) {
		g.out.Emit(name, data)
		if name == events.AuthState || name == events.ChatUpdate {
			g.m.changed()
		}
		return
	}
	switch name {
	case events.ChatUpdate, events.AuthState, events.ConnState, events.MsgBatch:
		g.m.changed()
	}
}
