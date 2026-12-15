package security

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func init() {
	// tests don't need a slow KDF
	defaultKDF = kdf{Time: 1, Memory: 1024, Threads: 1}
}

func TestLock(t *testing.T) {
	path := filepath.Join(t.TempDir(), "security.json")
	g, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if g.State().Enabled || g.Locked() {
		t.Fatal("a fresh install has no lock")
	}
	if err := g.SetPassword("", "ab"); err == nil {
		t.Fatal("a 2-character password was accepted")
	}
	if err := g.SetPassword("", "секрет"); err != nil {
		t.Fatal(err)
	}
	raw, _ := os.ReadFile(path)
	if strings.Contains(string(raw), "секрет") {
		t.Fatal("the password is in the file")
	}
	if err := g.Lock(); err != nil || !g.Locked() {
		t.Fatal("didn't lock")
	}
	if _, err := g.Unlock("wrong"); err != ErrWrongPassword || !g.Locked() {
		t.Fatal("a wrong password unlocked")
	}
	if _, err := g.Unlock("секрет"); err != nil || g.Locked() {
		t.Fatal("the right password didn't unlock")
	}

	// a restart starts locked
	g2, _ := Open(path)
	if !g2.Locked() {
		t.Fatal("started unlocked with a password set")
	}

	// auto-lock
	if err := g.SetAutoLock(5); err != nil {
		t.Fatal(err)
	}
	g.Idle(time.Now().Add(4 * time.Minute))
	if g.Locked() {
		t.Fatal("locked before its time")
	}
	g.Idle(time.Now().Add(6 * time.Minute))
	if !g.Locked() {
		t.Fatal("idle didn't lock")
	}
	g.Unlock("секрет")

	if err := g.Disable("wrong"); err == nil {
		t.Fatal("a wrong password removed the lock")
	}
	if err := g.Disable("секрет"); err != nil || g.State().Enabled {
		t.Fatal("couldn't remove the lock")
	}
}

func TestEncryptionKey(t *testing.T) {
	path := filepath.Join(t.TempDir(), "security.json")
	g, _ := Open(path)
	if _, err := g.BeginEncryption("x"); err != ErrNotEnabled {
		t.Fatal("encryption without a password")
	}
	g.SetPassword("", "first")
	key, err := g.BeginEncryption("first")
	if err != nil || len(key) != 32 {
		t.Fatal(err)
	}
	if err := g.Disable("first"); err != ErrEncrypted {
		t.Fatal("the lock went away while the databases need it")
	}
	// the key comes back with the password, after a restart and after a password change
	g2, _ := Open(path)
	got, err := g2.Unlock("first")
	if err != nil || !bytes.Equal(got, key) {
		t.Fatal("the key didn't come back")
	}
	if err := g2.SetPassword("first", "second"); err != nil {
		t.Fatal(err)
	}
	g3, _ := Open(path)
	if _, err := g3.Unlock("first"); err == nil {
		t.Fatal("the old password still works")
	}
	got, err = g3.Unlock("second")
	if err != nil || !bytes.Equal(got, key) {
		t.Fatal("changing the password lost the key")
	}
	if err := g3.CheckDecryption("second"); err != nil {
		t.Fatal(err)
	}
	if err := g3.EndDecryption(); err != nil || g3.State().Encrypted {
		t.Fatal("still encrypted")
	}
	if k, _ := g3.Unlock("second"); k != nil {
		t.Fatal("a key after decryption")
	}
}

func TestHiddenPassword(t *testing.T) {
	path := filepath.Join(t.TempDir(), "security.json")
	g, _ := Open(path)
	if g.HiddenEnabled() || g.CheckHidden("x") != ErrNotEnabled {
		t.Fatal("a hidden password before one was set")
	}
	if err := g.SetHiddenPassword("", "hide"); err != nil {
		t.Fatal(err)
	}
	// it's not the app lock
	if g.State().Enabled || g.Locked() {
		t.Fatal("the hidden password turned the lock on")
	}
	if g.CheckHidden("nope") != ErrWrongPassword || g.CheckHidden("hide") != nil {
		t.Fatal("check")
	}
	if g.SetHiddenPassword("nope", "other") != ErrWrongPassword {
		t.Fatal("changed with the wrong old password")
	}
	// the app lock coming and going leaves it alone
	if err := g.SetPassword("", "lock"); err != nil {
		t.Fatal(err)
	}
	if err := g.Disable("lock"); err != nil {
		t.Fatal(err)
	}
	g2, _ := Open(path)
	if g2.Locked() || g2.CheckHidden("hide") != nil {
		t.Fatal("lost after the lock was turned off, or locked on start")
	}
	if err := g2.DisableHidden("hide"); err != nil || g2.HiddenEnabled() {
		t.Fatal("not removed")
	}
}
