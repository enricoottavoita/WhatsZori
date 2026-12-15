package accounts

import (
	"context"
	"sync"

	"github.com/whatszori/WhatsZori/internal/domain"
	"github.com/whatszori/WhatsZori/internal/events"
	"github.com/whatszori/WhatsZori/internal/notify"
)

// mux shares the one desktop notifier between accounts: each account shows its notifications
// through its own view of it (named after the account when there are several), and a click or
// reply goes back to the account the notification came from.
type mux struct {
	m *Manager

	mu       sync.Mutex
	d        notify.Desktop
	focused  func() bool
	show     func()
	handlers map[string]func(notify.Response)
	// chat -> the account that last notified about it
	from map[string]string
}

func newMux(m *Manager) *mux {
	return &mux{m: m, handlers: map[string]func(notify.Response){}, from: map[string]string{}}
}

func (x *mux) set(d notify.Desktop, focused func() bool, show func()) {
	x.mu.Lock()
	x.d, x.focused, x.show = d, focused, show
	x.mu.Unlock()
}

func (x *mux) get() (notify.Desktop, func() bool, func()) {
	x.mu.Lock()
	defer x.mu.Unlock()
	return x.d, x.focused, x.show
}

func (x *mux) forAccount(id string) notify.Desktop { return &view{x: x, id: id} }

func (x *mux) dispatch(r notify.Response) {
	x.mu.Lock()
	id, ok := x.from[r.Chat]
	show := x.show
	x.mu.Unlock()
	if !ok {
		id = x.m.activeID()
	}
	x.mu.Lock()
	h := x.handlers[id]
	x.mu.Unlock()
	opens := r.Action == notify.ActionOpen || (r.Action == notify.ActionReply && r.Text == "")
	if opens && !x.m.isActive(id) {
		// another account's chat: switch to it; the reloaded page opens the chat
		x.m.mu.Lock()
		x.m.pending = &domain.NotificationOpenEvent{ChatJID: r.Chat, PK: r.PK, Reply: r.Action == notify.ActionReply}
		x.m.mu.Unlock()
		if err := x.m.Switch(id); err == nil {
			if show != nil {
				show()
			}
			x.m.o.Out.Emit(events.AccountSwitched, domain.AccountSwitchedEvent{ID: id})
			return
		}
	}
	if opens && x.m.pageAsleep() {
		// the page loads again when the window shows: it takes the chat from here
		x.m.mu.Lock()
		x.m.pending = &domain.NotificationOpenEvent{ChatJID: r.Chat, PK: r.PK, Reply: r.Action == notify.ActionReply}
		x.m.mu.Unlock()
	}
	if h != nil {
		h(r)
	}
}

// view is one account's side of the shared notifier.
type view struct {
	x  *mux
	id string
}

func (v *view) Start(context.Context) error { return nil }

func (v *view) Show(t notify.Toast) error {
	d, _, _ := v.x.get()
	if d == nil {
		return nil
	}
	if t.Chat != "" {
		v.x.mu.Lock()
		v.x.from[t.Chat] = v.id
		v.x.mu.Unlock()
	}
	if l := v.x.m.label(v.id); l != "" {
		t.Title = t.Title + " · " + l
	}
	return d.Show(t)
}

func (v *view) Withdraw(chat string) {
	if d, _, _ := v.x.get(); d != nil {
		d.Withdraw(chat)
	}
}

func (v *view) OnResponse(fn func(notify.Response)) {
	v.x.mu.Lock()
	v.x.handlers[v.id] = fn
	v.x.mu.Unlock()
}

func (v *view) Available() bool {
	d, _, _ := v.x.get()
	return d != nil && d.Available()
}

// the shared one is closed by the app
func (v *view) Close() {}
