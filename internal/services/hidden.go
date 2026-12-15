package services

import (
	"context"
	"errors"

	"github.com/whatszori/WhatsZori/internal/accounts"
	"github.com/whatszori/WhatsZori/internal/core"
	"github.com/whatszori/WhatsZori/internal/domain"
	"github.com/whatszori/WhatsZori/internal/events"
	"github.com/whatszori/WhatsZori/internal/security"
	"github.com/whatszori/WhatsZori/internal/store/repo"
)

// Hidden is hidden chats: chats left out of the list, the unread badge and notifications until
// their password is typed. Only in WhatsZori; the phone still shows them. The password is the
// app's (one for every account), separate from the app lock.
type Hidden struct {
	g   *security.Guard
	acc *accounts.Manager
}

func NewHidden(g *security.Guard, acc *accounts.Manager) *Hidden { return &Hidden{g: g, acc: acc} }

// HasPassword reports whether a hidden chats password is set.
func (h *Hidden) HasPassword() bool { return h.g.HiddenEnabled() }

// SetPassword sets the password (old is ignored the first time) or changes it.
func (h *Hidden) SetPassword(old, password string) error { return h.g.SetHiddenPassword(old, password) }

// Check is the password typed to show the hidden chats.
func (h *Hidden) Check(password string) error { return h.g.CheckHidden(password) }

// SetHidden hides a chat or shows it again. Hiding needs a password set first.
func (h *Hidden) SetHidden(jid string, hidden bool) error {
	if hidden && !h.g.HiddenEnabled() {
		return errors.New("set a password for hidden chats first")
	}
	c := h.acc.Current()
	if c == nil {
		return errors.New("not signed in")
	}
	ctx, cancel := call()
	defer cancel()
	if err := repo.SetHidden(ctx, c.DB, jid, hidden); err != nil {
		return err
	}
	emitChat(ctx, c, jid)
	return nil
}

// TurnOff shows every hidden chat again, in every account, and removes the password.
func (h *Hidden) TurnOff(password string) error {
	if err := h.g.CheckHidden(password); err != nil {
		return err
	}
	ctx, cancel := call()
	defer cancel()
	for _, c := range h.acc.All() {
		if err := unhideAll(ctx, c); err != nil {
			return err
		}
	}
	return h.g.DisableHidden(password)
}

func unhideAll(ctx context.Context, c *core.Core) error {
	jids, err := repo.HiddenChats(ctx, c.DB)
	if err != nil {
		return err
	}
	for jid := range jids {
		if err := repo.SetHidden(ctx, c.DB, jid, false); err != nil {
			return err
		}
		emitChat(ctx, c, jid)
	}
	return nil
}

func emitChat(ctx context.Context, c *core.Core, jid string) {
	row, err := repo.GetChat(ctx, c.DB, jid)
	if err != nil {
		return
	}
	if dto, err := c.View(ctx).Chat(ctx, c.DB, row); err == nil {
		c.Emit.Emit(events.ChatUpdate, domain.ChatUpdateEvent{Chat: dto})
	}
}
