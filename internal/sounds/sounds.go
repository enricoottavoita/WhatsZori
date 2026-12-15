// Package sounds keeps the notification sounds: a few built in (synthesized, nothing shipped) and
// the user's own, copied into <config>/sounds so they stay when the original file goes. It also
// remembers which sound the user gave a sticker.
package sounds

import (
	"bytes"
	"crypto/rand"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/whatszori/WhatsZori/internal/settings"
)

// System is the sound Windows plays for messages (the user's sound scheme): the default.
const System = "system"

// MaxBytes caps an uploaded sound (a 16-bit WAV; about 30 s of mono at 44.1 kHz).
const MaxBytes = 3 << 20

// Info is one sound in the list.
type Info struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Builtin bool   `json:"builtin"`
	Size    int64  `json:"size"`
	// ms
	Duration int   `json:"duration"`
	Added    int64 `json:"added,omitempty"`
}

type index struct {
	Sounds []Info `json:"sounds"`
	// sticker content hash (hex) -> sound id
	Stickers map[string]string `json:"stickers,omitempty"`
}

type Library struct {
	dir string
	mu  sync.Mutex
	idx index
}

var (
	ErrNotFound = errors.New("no such sound")
	ErrFormat   = errors.New("not a sound WhatsZori can play (16-bit PCM WAV expected)")
	ErrTooBig   = errors.New("the sound is too long")
)

// Open loads the library in dir (created when missing).
func Open(dir string) (*Library, error) {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	l := &Library{dir: dir}
	if b, err := os.ReadFile(l.indexPath()); err == nil {
		_ = json.Unmarshal(b, &l.idx)
	}
	// files that went missing aren't offered any more
	kept := l.idx.Sounds[:0]
	for _, s := range l.idx.Sounds {
		if _, err := os.Stat(l.file(s.ID)); err == nil {
			kept = append(kept, s)
		}
	}
	l.idx.Sounds = kept
	return l, nil
}

func (l *Library) indexPath() string { return filepath.Join(l.dir, "sounds.json") }

func (l *Library) file(id string) string { return filepath.Join(l.dir, id+".wav") }

func (l *Library) save() error {
	b, err := json.MarshalIndent(l.idx, "", "  ")
	if err != nil {
		return err
	}
	return settings.WriteFileAtomic(l.indexPath(), b)
}

// List is the built-in sounds, then the user's in the order they were added.
func (l *Library) List() []Info {
	out := Builtins()
	l.mu.Lock()
	defer l.mu.Unlock()
	user := append([]Info(nil), l.idx.Sounds...)
	sort.SliceStable(user, func(i, j int) bool { return user[i].Added < user[j].Added })
	return append(out, user...)
}

// Add keeps a copy of a WAV under name.
func (l *Library) Add(name string, wav []byte) (Info, error) {
	if len(wav) > MaxBytes {
		return Info{}, ErrTooBig
	}
	f, err := parseWAV(wav)
	if err != nil {
		return Info{}, err
	}
	name = strings.TrimSpace(name)
	if name == "" {
		name = "Sound"
	}
	if utf8.RuneCountInString(name) > 60 {
		name = string([]rune(name)[:60])
	}
	b := make([]byte, 6)
	_, _ = rand.Read(b)
	id := "u" + hex.EncodeToString(b)
	if err := settings.WriteFileAtomic(l.file(id), wav); err != nil {
		return Info{}, err
	}
	info := Info{ID: id, Name: name, Size: int64(len(wav)), Duration: f.durationMS(), Added: time.Now().UnixMilli()}
	l.mu.Lock()
	defer l.mu.Unlock()
	l.idx.Sounds = append(l.idx.Sounds, info)
	if err := l.save(); err != nil {
		_ = os.Remove(l.file(id))
		l.idx.Sounds = l.idx.Sounds[:len(l.idx.Sounds)-1]
		return Info{}, err
	}
	return info, nil
}

// Rename changes the name a sound of the user's is listed under.
func (l *Library) Rename(id, name string) error {
	name = strings.TrimSpace(name)
	if name == "" {
		return errors.New("the sound needs a name")
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	for i := range l.idx.Sounds {
		if l.idx.Sounds[i].ID == id {
			l.idx.Sounds[i].Name = name
			return l.save()
		}
	}
	return ErrNotFound
}

// Remove deletes a sound of the user's; stickers that had it go back to their own.
func (l *Library) Remove(id string) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.remove(id)
}

func (l *Library) remove(id string) error {
	i := l.find(id)
	if i < 0 {
		return ErrNotFound
	}
	l.idx.Sounds = append(l.idx.Sounds[:i], l.idx.Sounds[i+1:]...)
	for k, v := range l.idx.Stickers {
		if v == id {
			delete(l.idx.Stickers, k)
		}
	}
	if err := l.save(); err != nil {
		return err
	}
	_ = os.Remove(l.file(id))
	return nil
}

// ClearBefore deletes the user's sounds added before (ms; 0 = all of them), for Settings → Storage.
func (l *Library) ClearBefore(before int64) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	var ids []string
	for _, s := range l.idx.Sounds {
		if before == 0 || s.Added < before {
			ids = append(ids, s.ID)
		}
	}
	for _, id := range ids {
		if err := l.remove(id); err != nil {
			return err
		}
	}
	return nil
}

// Bytes is how much the user's sounds take on disk.
func (l *Library) Bytes() int64 {
	l.mu.Lock()
	defer l.mu.Unlock()
	var n int64
	for _, s := range l.idx.Sounds {
		n += s.Size
	}
	return n
}

func (l *Library) find(id string) int {
	for i, s := range l.idx.Sounds {
		if s.ID == id {
			return i
		}
	}
	return -1
}

// Has reports whether id names a sound that can be played.
func (l *Library) Has(id string) bool {
	if _, ok := builtinByID(id); ok {
		return true
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.find(id) >= 0
}

// WAV is the sound's file.
func (l *Library) WAV(id string) ([]byte, error) {
	if b, ok := builtinByID(id); ok {
		return b.wav(), nil
	}
	l.mu.Lock()
	known := l.find(id) >= 0
	l.mu.Unlock()
	if !known {
		return nil, ErrNotFound
	}
	return os.ReadFile(l.file(id))
}

// StickerSounds is which sound each sticker was given (sticker hash -> sound id).
func (l *Library) StickerSounds() map[string]string {
	l.mu.Lock()
	defer l.mu.Unlock()
	out := make(map[string]string, len(l.idx.Stickers))
	for k, v := range l.idx.Stickers {
		out[k] = v
	}
	return out
}

// SetStickerSound gives a sticker a sound; "" gives it back its own (or none).
func (l *Library) SetStickerSound(key, id string) error {
	if _, err := hex.DecodeString(key); err != nil || key == "" {
		return errors.New("bad sticker")
	}
	if id != "" && !l.Has(id) {
		return ErrNotFound
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.idx.Stickers == nil {
		l.idx.Stickers = map[string]string{}
	}
	if id == "" {
		delete(l.idx.Stickers, key)
	} else {
		l.idx.Stickers[key] = id
	}
	return l.save()
}

// wavFormat is what we need from a WAV header.
type wavFormat struct {
	channels, rate, bits int
	dataLen              int
}

func (f wavFormat) durationMS() int {
	if f.rate == 0 || f.channels == 0 || f.bits == 0 {
		return 0
	}
	return f.dataLen * 1000 / (f.rate * f.channels * f.bits / 8)
}

// parseWAV checks for a plain PCM WAV, the one format every player here takes.
func parseWAV(b []byte) (wavFormat, error) {
	var f wavFormat
	if len(b) < 44 || string(b[0:4]) != "RIFF" || string(b[8:12]) != "WAVE" {
		return f, ErrFormat
	}
	gotFmt := false
	for p := 12; p+8 <= len(b); {
		id := string(b[p : p+4])
		size := int(binary.LittleEndian.Uint32(b[p+4 : p+8]))
		body := p + 8
		if size < 0 || body+size > len(b) {
			size = len(b) - body
		}
		switch id {
		case "fmt ":
			if size < 16 {
				return f, ErrFormat
			}
			if tag := binary.LittleEndian.Uint16(b[body:]); tag != 1 {
				return f, ErrFormat
			}
			f.channels = int(binary.LittleEndian.Uint16(b[body+2:]))
			f.rate = int(binary.LittleEndian.Uint32(b[body+4:]))
			f.bits = int(binary.LittleEndian.Uint16(b[body+14:]))
			gotFmt = true
		case "data":
			f.dataLen = size
			if !gotFmt || f.bits != 16 || f.channels < 1 || f.channels > 2 || f.rate < 8000 || f.rate > 96000 || f.dataLen == 0 {
				return f, ErrFormat
			}
			return f, nil
		}
		p = body + size + size%2
	}
	return f, ErrFormat
}

// encodeWAV writes 16-bit mono PCM.
func encodeWAV(samples []float64, rate int) []byte {
	var buf bytes.Buffer
	n := len(samples) * 2
	w := func(v any) { _ = binary.Write(&buf, binary.LittleEndian, v) }
	buf.WriteString("RIFF")
	w(uint32(36 + n))
	buf.WriteString("WAVEfmt ")
	w(uint32(16))
	w(uint16(1))
	w(uint16(1))
	w(uint32(rate))
	w(uint32(rate * 2))
	w(uint16(2))
	w(uint16(16))
	buf.WriteString("data")
	w(uint32(n))
	for _, s := range samples {
		s = max(-1, min(1, s))
		w(int16(s * 32767))
	}
	return buf.Bytes()
}
