package services

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"time"

	"github.com/whatszori/WhatsZori/internal/core"
	"github.com/whatszori/WhatsZori/internal/domain"
	"github.com/whatszori/WhatsZori/internal/sounds"
	"github.com/whatszori/WhatsZori/internal/store/repo"
)

// Storage is Settings → Storage: how much space the chats take on this computer, and clearing
// downloaded files without deleting the messages.
type Storage struct {
	c func() *core.Core
}

func NewStorage(c func() *core.Core) *Storage { return &Storage{c: c} }

// the chats listed, biggest first
const storageChats = 100

func fileSize(path string) int64 {
	st, err := os.Stat(path)
	if err != nil || !st.Mode().IsRegular() {
		return 0
	}
	return st.Size()
}

func dirSize(dir string) int64 {
	var n int64
	_ = filepath.WalkDir(dir, func(_ string, d fs.DirEntry, err error) error {
		if err == nil && !d.IsDir() {
			if info, err := d.Info(); err == nil {
				n += info.Size()
			}
		}
		return nil
	})
	return n
}

// Usage measures the files (it reads their sizes from disk, so it takes a moment with many).
func (s *Storage) Usage() (domain.StorageUsage, error) {
	c := s.c()
	if c == nil {
		return domain.StorageUsage{}, errors.New("not signed in")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	files, err := repo.StoredFiles(ctx, c.DB)
	if err != nil {
		return domain.StorageUsage{}, err
	}
	out := domain.StorageUsage{Kinds: map[string]int64{}, Chats: []domain.ChatStorage{}}
	sizes := map[string]int64{}
	per := map[string]*domain.ChatStorage{}
	for _, f := range files {
		size, seen := sizes[f.Path]
		if !seen {
			size = fileSize(filepath.Join(c.Paths.Media, filepath.FromSlash(f.Path)))
			sizes[f.Path] = size
			out.Media += size
			out.Kinds[f.Kind] += size
		}
		ch := per[f.ChatJID]
		if ch == nil {
			ch = &domain.ChatStorage{JID: f.ChatJID, Kinds: map[string]int64{}}
			per[f.ChatJID] = ch
		}
		ch.Bytes += size
		ch.Files++
		ch.Kinds[f.Kind] += size
	}
	// the chat-size copies of photos count as photos
	if c.Media != nil {
		sized := c.Media.SizedBytes()
		out.Media += sized
		out.Kinds["photos"] += sized
	}
	for _, suffix := range []string{"", "-wal", "-shm"} {
		out.Database += fileSize(c.Paths.DataDB() + suffix)
	}
	out.Avatars = dirSize(c.Paths.Avatars)
	if l := sounds.Default(); l != nil {
		out.Sounds = l.Bytes()
	}

	list := make([]*domain.ChatStorage, 0, len(per))
	for _, ch := range per {
		if ch.Bytes > 0 {
			list = append(list, ch)
		}
	}
	sort.Slice(list, func(i, j int) bool { return list[i].Bytes > list[j].Bytes })
	if len(list) > storageChats {
		list = list[:storageChats]
	}
	v := c.View(ctx)
	for _, ch := range list {
		if row, err := repo.GetChat(ctx, c.DB, ch.JID); err == nil {
			if dto, err := v.Chat(ctx, c.DB, row); err == nil {
				// hidden chats count, but under no name
				if dto.Hidden {
					continue
				}
				ch.Name, ch.IsGroup = dto.Name, dto.IsGroup
			}
		}
		if ch.Name == "" {
			ch.Name = repo.FallbackName(ch.JID)
		}
		out.Chats = append(out.Chats, *ch)
	}
	return out, nil
}

// Clear removes downloaded files of a chat (jid "" = every chat) from messages older than
// olderThanDays (0 = all), of these kinds (photos, videos, audio, documents, stickers; none =
// all). The messages stay; it returns the bytes freed. The user's sounds go only when "sounds"
// is asked for by name, for every chat at once (they aren't a chat's).
func (s *Storage) Clear(jid string, olderThanDays int, kinds []string) (int64, error) {
	c := s.c()
	if c == nil {
		return 0, errors.New("not signed in")
	}
	if olderThanDays < 0 {
		return 0, errors.New("bad age")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	var before int64
	if olderThanDays > 0 {
		before = time.Now().Add(-time.Duration(olderThanDays) * 24 * time.Hour).UnixMilli()
	}
	var freed int64
	if jid == "" && slices.Contains(kinds, "sounds") {
		if l := sounds.Default(); l != nil {
			freed += l.Bytes()
			if err := l.ClearBefore(before); err != nil {
				return 0, err
			}
			freed -= l.Bytes()
		}
		if kinds = slices.DeleteFunc(slices.Clone(kinds), func(k string) bool { return k == "sounds" }); len(kinds) == 0 {
			return freed, nil
		}
	}
	files, err := repo.ClearMedia(ctx, c.DB, jid, before, kinds)
	if err != nil {
		return 0, err
	}
	done := map[string]bool{}
	for _, rel := range files {
		if done[rel] {
			continue
		}
		done[rel] = true
		if used, err := repo.FileInUse(ctx, c.DB, rel); err != nil || used {
			continue
		}
		freed += fileSize(filepath.Join(c.Paths.Media, filepath.FromSlash(rel)))
		c.Media.Remove(rel)
	}
	return freed, nil
}
