package services

import (
	"context"
	"errors"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/whatszori/WhatsZori/internal/accounts"
	"github.com/whatszori/WhatsZori/internal/core"
	"github.com/whatszori/WhatsZori/internal/domain"
)

// Accounts: several WhatsApp numbers in one WhatsZori. All stay connected; the window shows one.
type Accounts struct{ m *accounts.Manager }

func NewAccounts(m *accounts.Manager) *Accounts { return &Accounts{m: m} }

func (s *Accounts) List() []domain.Account {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	return s.m.List(ctx)
}

// Add makes a new account and switches to it; the page reloads onto its QR code.
func (s *Accounts) Add() (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	id, err := s.m.Add(ctx)
	if err != nil {
		return "", err
	}
	return id, s.m.Switch(id)
}

// Switch shows another account; the page reloads after this.
func (s *Accounts) Switch(id string) error { return s.m.Switch(id) }

func (s *Accounts) Rename(id, label string) error {
	label = strings.TrimSpace(label)
	if utf8.RuneCountInString(label) > 40 {
		label = string([]rune(label)[:40])
	}
	return s.m.Rename(id, label)
}

// Remove logs an account out and deletes its chats and media from this computer.
func (s *Accounts) Remove(id string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	return s.m.Remove(ctx, id)
}

// TakePending is the chat a notification of another account asked to open; once.
func (s *Accounts) TakePending() *domain.NotificationOpenEvent { return s.m.TakePending() }

// The "All numbers" list: the other accounts' chats, read and answered without switching.

var errNoAccount = errors.New("no such account")

func (s *Accounts) at(id string) (*core.Core, error) {
	c := s.m.Core(id)
	if c == nil {
		return nil, errNoAccount
	}
	return c, nil
}

// Feed is the chats of every account the window isn't showing (newest first per account; the
// window merges them with its own).
func (s *Accounts) Feed() ([]domain.FeedChat, error) {
	ctx, cancel := call()
	defer cancel()
	out := []domain.FeedChat{}
	for _, id := range s.m.Others() {
		c := s.m.Core(id)
		if c == nil {
			continue
		}
		chats, err := c.View(ctx).Chats(ctx, c.DB)
		if err != nil {
			return nil, err
		}
		label := s.m.Label(id)
		for i, ch := range chats {
			if i >= 300 {
				break
			}
			if ch.Archived || ch.Hidden {
				continue
			}
			out = append(out, domain.FeedChat{AccountID: id, AccountLabel: label, Chat: ch})
		}
	}
	return out, nil
}

// Messages is a page of another account's chat.
func (s *Accounts) Messages(id, jid, beforePk string, limit int) (domain.MessagePage, error) {
	c, err := s.at(id)
	if err != nil {
		return domain.MessagePage{}, err
	}
	return (&Messages{c: func() *core.Core { return c }}).GetMessages(jid, beforePk, limit)
}

// SendText answers in another account's chat, through that account (its own rate limit and
// ghost mode).
func (s *Accounts) SendText(id, jid, text string) (domain.Message, error) {
	c, err := s.at(id)
	if err != nil {
		return domain.Message{}, err
	}
	m, err := (&Messages{c: func() *core.Core { return c }}).SendText(jid, text, "", nil)
	if err == nil {
		s.m.Changed()
	}
	return m, err
}

// ReadChat marks another account's chat read; core.MarkChatRead goes through that account's
// privacy gate, so its ghost mode decides whether blue ticks go out.
func (s *Accounts) ReadChat(id, jid string) error {
	c, err := s.at(id)
	if err != nil {
		return err
	}
	ctx, cancel := call()
	defer cancel()
	err = c.MarkChatRead(ctx, jid)
	if err == nil {
		s.m.Changed()
	}
	return err
}
