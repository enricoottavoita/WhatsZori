package services

import (
	"encoding/base64"
	"errors"

	"github.com/whatszori/WhatsZori/internal/core"
	"github.com/whatszori/WhatsZori/internal/domain"
	"github.com/whatszori/WhatsZori/internal/sounds"
	"github.com/whatszori/WhatsZori/internal/store/repo"
)

// Sounds is the notification sounds: WhatsZori's own, the user's copies, which one each chat
// plays, and the sounds given to stickers.
type Sounds struct {
	lib *sounds.Library
	c   func() *core.Core
}

func NewSounds(lib *sounds.Library, c func() *core.Core) *Sounds { return &Sounds{lib: lib, c: c} }

func soundInfo(i sounds.Info) domain.SoundInfo {
	return domain.SoundInfo{ID: i.ID, Name: i.Name, Builtin: i.Builtin, Size: i.Size, Duration: i.Duration, Added: i.Added}
}

// List is every sound to choose from and the stickers' sounds.
func (s *Sounds) List() domain.SoundLibrary {
	out := domain.SoundLibrary{Sounds: []domain.SoundInfo{}, Stickers: s.lib.StickerSounds()}
	for _, i := range s.lib.List() {
		out.Sounds = append(out.Sounds, soundInfo(i))
	}
	return out
}

// Add keeps a copy of a sound: data is a 16-bit PCM WAV, base64 (the page converts whatever the
// user picked).
func (s *Sounds) Add(name, data string) (domain.SoundInfo, error) {
	if base64.StdEncoding.DecodedLen(len(data)) > sounds.MaxBytes+16 {
		return domain.SoundInfo{}, sounds.ErrTooBig
	}
	wav, err := base64.StdEncoding.DecodeString(data)
	if err != nil {
		return domain.SoundInfo{}, errors.New("bad sound data")
	}
	i, err := s.lib.Add(name, wav)
	return soundInfo(i), err
}

func (s *Sounds) Rename(id, name string) error { return s.lib.Rename(id, name) }

// Remove deletes one of the user's sounds; chats that had it play the default one.
func (s *Sounds) Remove(id string) error { return s.lib.Remove(id) }

// Preview plays a sound the way a notification would ("system": the system's).
func (s *Sounds) Preview(id string) {
	if !sounds.Play(id) {
		sounds.PlaySystem()
	}
}

// SetStickerSound gives a sticker (by its content hash) a sound; "" gives it back its own.
func (s *Sounds) SetStickerSound(key, id string) error { return s.lib.SetStickerSound(key, id) }

// SetChatSound gives a chat its own notification sound ("" = the default).
func (s *Sounds) SetChatSound(jid, id string) error {
	if id != "" && id != sounds.System && !s.lib.Has(id) {
		return sounds.ErrNotFound
	}
	c := s.c()
	if c == nil {
		return errors.New("not signed in")
	}
	ctx, cancel := call()
	defer cancel()
	if err := repo.SetSound(ctx, c.DB, jid, id); err != nil {
		return err
	}
	emitChat(ctx, c, jid)
	return nil
}
