// Package security is the app lock and the databases' key.
//
// The lock is a password (Argon2id, never stored, only a check value). While WhatsZori is locked,
// the Go side refuses every call from the window except the lock's own (see app's middleware), so
// it isn't just a curtain over the page. It locks by hand, on start, and after so many idle
// minutes.
//
// Encryption uses a random 32-byte key for the databases. That key is stored only wrapped
// (AES-GCM) with a key derived from the password, so the password is needed to open them at all:
// with encryption on, WhatsZori can't receive messages until it's unlocked after a start.
// Changing the password rewraps the key; the databases aren't rewritten.
package security

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"sync"
	"time"
	"unicode/utf8"

	"golang.org/x/crypto/argon2"

	"github.com/whatszori/WhatsZori/internal/settings"
)

const (
	// MinPassword is the shortest password, in characters
	MinPassword = 4
	keyLen      = 32
)

var (
	ErrWrongPassword = errors.New("wrong password")
	ErrNotEnabled    = errors.New("no password is set")
	ErrEncrypted     = errors.New("turn off database encryption first")
)

// argon2id cost: ~0.1–0.3 s on a laptop, 64 MiB
type kdf struct {
	Time    uint32 `json:"t"`
	Memory  uint32 `json:"m"`
	Threads uint8  `json:"p"`
}

var defaultKDF = kdf{Time: 3, Memory: 64 * 1024, Threads: 4}

type file struct {
	Salt  []byte `json:"salt,omitempty"`
	KDF   kdf    `json:"kdf"`
	Check []byte `json:"check,omitempty"`
	// minutes of no activity before locking; 0 = never
	AutoLock int `json:"autoLock"`
	// the databases' key, wrapped with the password; set while they're encrypted
	Wrapped   []byte `json:"wrapped,omitempty"`
	Encrypted bool   `json:"encrypted"`
	// the hidden chats' password check value, with its own salt
	HiddenSalt  []byte `json:"hiddenSalt,omitempty"`
	HiddenCheck []byte `json:"hiddenCheck,omitempty"`
	HiddenKDF   kdf    `json:"hiddenKdf"`
}

type State struct {
	// a password is set
	Enabled bool `json:"enabled"`
	Locked  bool `json:"locked"`
	// the databases are encrypted (the password is needed to open them)
	Encrypted bool `json:"encrypted"`
	AutoLock  int  `json:"autoLock"`
}

type Guard struct {
	path string

	mu       sync.Mutex
	f        file
	locked   bool
	last     time.Time
	failures int
	onLock   func()

	hiddenFailures int
}

// Open reads security.json at path. A set password means WhatsZori starts locked.
func Open(path string) (*Guard, error) {
	g := &Guard{path: path, last: time.Now()}
	raw, err := os.ReadFile(path)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, err
	}
	if err == nil {
		if err := json.Unmarshal(raw, &g.f); err != nil {
			return nil, fmt.Errorf("security.json: %w", err)
		}
	}
	g.locked = g.enabled()
	return g, nil
}

func (g *Guard) enabled() bool { return len(g.f.Check) > 0 }

func (g *Guard) save() error {
	raw, err := json.MarshalIndent(g.f, "", "  ")
	if err != nil {
		return err
	}
	return settings.WriteFileAtomic(g.path, raw)
}

// OnLock is called (in its own goroutine) whenever WhatsZori locks.
func (g *Guard) OnLock(fn func()) {
	g.mu.Lock()
	g.onLock = fn
	g.mu.Unlock()
}

func (g *Guard) State() State {
	g.mu.Lock()
	defer g.mu.Unlock()
	return State{Enabled: g.enabled(), Locked: g.locked, Encrypted: g.f.Encrypted, AutoLock: g.f.AutoLock}
}

func (g *Guard) Locked() bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.locked
}

func derive(pw string, salt []byte, k kdf) (check, kek []byte) {
	out := argon2.IDKey([]byte(pw), salt, k.Time, k.Memory, k.Threads, 64)
	sum := sha256.Sum256(out[:32])
	return sum[:], out[32:]
}

// verify checks pw and returns the key-encryption key. Wrong guesses slow down after a few.
func (g *Guard) verifyLocked(pw string) ([]byte, error) {
	if !g.enabled() {
		return nil, ErrNotEnabled
	}
	if g.failures >= 5 {
		g.mu.Unlock()
		time.Sleep(time.Duration(min(g.failures-4, 10)) * time.Second)
		g.mu.Lock()
	}
	check, kek := derive(pw, g.f.Salt, g.f.KDF)
	if subtle.ConstantTimeCompare(check, g.f.Check) != 1 {
		g.failures++
		return nil, ErrWrongPassword
	}
	g.failures = 0
	return kek, nil
}

// Unlock checks the password and unlocks. With encryption on, it returns the databases' key.
func (g *Guard) Unlock(pw string) ([]byte, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	kek, err := g.verifyLocked(pw)
	if err != nil {
		return nil, err
	}
	var key []byte
	if g.f.Encrypted {
		if key, err = unwrap(kek, g.f.Wrapped); err != nil {
			return nil, err
		}
	}
	g.locked = false
	g.last = time.Now()
	return key, nil
}

// Lock locks now (if there's a password).
func (g *Guard) Lock() error {
	g.mu.Lock()
	if !g.enabled() {
		g.mu.Unlock()
		return ErrNotEnabled
	}
	was := g.locked
	g.locked = true
	fn := g.onLock
	g.mu.Unlock()
	if !was && fn != nil {
		go fn()
	}
	return nil
}

// Touch notes activity in the window (it postpones the auto-lock).
func (g *Guard) Touch() {
	g.mu.Lock()
	g.last = time.Now()
	g.mu.Unlock()
}

// Idle locks if the window has been idle for longer than the auto-lock time; call it now and
// then.
func (g *Guard) Idle(now time.Time) {
	g.mu.Lock()
	due := g.enabled() && !g.locked && g.f.AutoLock > 0 && now.Sub(g.last) >= time.Duration(g.f.AutoLock)*time.Minute
	g.mu.Unlock()
	if due {
		_ = g.Lock()
	}
}

// Run checks for idleness every few seconds until stop closes.
func (g *Guard) Run(stop <-chan struct{}) {
	t := time.NewTicker(10 * time.Second)
	defer t.Stop()
	for {
		select {
		case <-stop:
			return
		case now := <-t.C:
			g.Idle(now)
		}
	}
}

func validPassword(pw string) error {
	if utf8.RuneCountInString(pw) < MinPassword {
		return fmt.Errorf("the password needs at least %d characters", MinPassword)
	}
	if len(pw) > 1024 {
		return errors.New("the password is too long")
	}
	return nil
}

// SetPassword sets the first password (old is ignored then) or changes it. With encryption on,
// the databases' key is rewrapped with the new one.
func (g *Guard) SetPassword(old, pw string) error {
	if err := validPassword(pw); err != nil {
		return err
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	var key []byte
	if g.enabled() {
		kek, err := g.verifyLocked(old)
		if err != nil {
			return err
		}
		if g.f.Encrypted {
			if key, err = unwrap(kek, g.f.Wrapped); err != nil {
				return err
			}
		}
	}
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return err
	}
	check, kek := derive(pw, salt, defaultKDF)
	next := g.f
	next.Salt, next.KDF, next.Check = salt, defaultKDF, check
	if key != nil {
		w, err := wrap(kek, key)
		if err != nil {
			return err
		}
		next.Wrapped = w
	}
	prev := g.f
	g.f = next
	if err := g.save(); err != nil {
		g.f = prev
		return err
	}
	g.locked = false
	return nil
}

// Disable removes the password. Not while the databases are encrypted with it.
func (g *Guard) Disable(pw string) error {
	g.mu.Lock()
	defer g.mu.Unlock()
	if _, err := g.verifyLocked(pw); err != nil {
		return err
	}
	if g.f.Encrypted {
		return ErrEncrypted
	}
	// the hidden chats keep their own password
	g.f = file{AutoLock: g.f.AutoLock, HiddenSalt: g.f.HiddenSalt, HiddenCheck: g.f.HiddenCheck, HiddenKDF: g.f.HiddenKDF}
	g.locked = false
	return g.save()
}

func (g *Guard) SetAutoLock(minutes int) error {
	if minutes < 0 || minutes > 24*60 {
		return errors.New("auto-lock must be between 0 and 1440 minutes")
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	g.f.AutoLock = minutes
	g.last = time.Now()
	return g.save()
}

// BeginEncryption checks the password, makes a new databases' key and stores it (wrapped) with
// "encrypted" on, before a single file is rewritten: if WhatsZori stops halfway, the next start
// asks for the password and finishes the job. Then rewrite the databases with the key.
func (g *Guard) BeginEncryption(pw string) ([]byte, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	kek, err := g.verifyLocked(pw)
	if err != nil {
		return nil, err
	}
	if g.f.Encrypted {
		return nil, errors.New("the databases are already encrypted")
	}
	key := make([]byte, keyLen)
	if _, err := rand.Read(key); err != nil {
		return nil, err
	}
	w, err := wrap(kek, key)
	if err != nil {
		return nil, err
	}
	g.f.Wrapped, g.f.Encrypted = w, true
	if err := g.save(); err != nil {
		g.f.Wrapped, g.f.Encrypted = nil, false
		return nil, err
	}
	return key, nil
}

// CheckDecryption checks the password before the databases are rewritten as plain files.
func (g *Guard) CheckDecryption(pw string) error {
	g.mu.Lock()
	defer g.mu.Unlock()
	_, err := g.verifyLocked(pw)
	if err == nil && !g.f.Encrypted {
		return errors.New("the databases aren't encrypted")
	}
	return err
}

// EndDecryption forgets the key once every database is a plain file again.
func (g *Guard) EndDecryption() error {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.f.Wrapped, g.f.Encrypted = nil, false
	return g.save()
}

func wrap(kek, key []byte) ([]byte, error) {
	aead, err := gcm(kek)
	if err != nil {
		return nil, err
	}
	nonce := make([]byte, aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return nil, err
	}
	return aead.Seal(nonce, nonce, key, []byte("whatszori db key")), nil
}

func unwrap(kek, w []byte) ([]byte, error) {
	aead, err := gcm(kek)
	if err != nil {
		return nil, err
	}
	if len(w) < aead.NonceSize() {
		return nil, errors.New("the stored key is damaged")
	}
	key, err := aead.Open(nil, w[:aead.NonceSize()], w[aead.NonceSize():], []byte("whatszori db key"))
	if err != nil {
		return nil, errors.New("the stored key is damaged")
	}
	return key, nil
}

func gcm(k []byte) (cipher.AEAD, error) {
	b, err := aes.NewCipher(k)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(b)
}

// Hidden chats have their own password, kept like the lock's (an Argon2id check value only). It
// shows them in the list; it doesn't encrypt anything.

func (g *Guard) HiddenEnabled() bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	return len(g.f.HiddenCheck) > 0
}

func (g *Guard) checkHiddenLocked(pw string) error {
	if len(g.f.HiddenCheck) == 0 {
		return ErrNotEnabled
	}
	if g.hiddenFailures >= 5 {
		g.mu.Unlock()
		time.Sleep(time.Duration(min(g.hiddenFailures-4, 10)) * time.Second)
		g.mu.Lock()
	}
	check, _ := derive(pw, g.f.HiddenSalt, g.f.HiddenKDF)
	if subtle.ConstantTimeCompare(check, g.f.HiddenCheck) != 1 {
		g.hiddenFailures++
		return ErrWrongPassword
	}
	g.hiddenFailures = 0
	return nil
}

// CheckHidden checks the hidden chats' password.
func (g *Guard) CheckHidden(pw string) error {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.checkHiddenLocked(pw)
}

// SetHiddenPassword sets the hidden chats' password (old is ignored the first time) or changes it.
func (g *Guard) SetHiddenPassword(old, pw string) error {
	if err := validPassword(pw); err != nil {
		return err
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	if len(g.f.HiddenCheck) > 0 {
		if err := g.checkHiddenLocked(old); err != nil {
			return err
		}
	}
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return err
	}
	prev := g.f
	g.f.HiddenSalt = salt
	g.f.HiddenKDF = defaultKDF
	g.f.HiddenCheck, _ = derive(pw, salt, defaultKDF)
	if err := g.save(); err != nil {
		g.f = prev
		return err
	}
	return nil
}

// DisableHidden removes the hidden chats' password (the caller shows the chats again first).
func (g *Guard) DisableHidden(pw string) error {
	g.mu.Lock()
	defer g.mu.Unlock()
	if err := g.checkHiddenLocked(pw); err != nil {
		return err
	}
	prev := g.f
	g.f.HiddenSalt, g.f.HiddenCheck = nil, nil
	if err := g.save(); err != nil {
		g.f = prev
		return err
	}
	return nil
}
