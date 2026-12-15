package store

import (
	"context"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"path/filepath"

	"github.com/ncruces/go-sqlite3"
	_ "github.com/ncruces/go-sqlite3/driver"
	"github.com/ncruces/go-sqlite3/ext/fts5"
	_ "github.com/ncruces/go-sqlite3/vfs/adiantum"
)

// Encrypted databases: ncruces/go-sqlite3's "adiantum" VFS encrypts every page on disk (the WAL
// too) with a 32-byte key; without it the file is noise. Plain files use the same driver with
// its ordinary VFS (there used to be a second SQLite, modernc, for those: one is enough, and it
// was an eighth of the binary). FTS5 is registered by hand.

const encDriver = Driver

// KeyLen is the size of a database key.
const KeyLen = 32

func init() {
	sqlite3.AutoExtension(fts5.Register)
}

var pragmas = []string{"journal_mode(WAL)", "foreign_keys(1)", "busy_timeout(5000)", "synchronous(NORMAL)", "temp_store(memory)"}

// Conn says which driver and DSN open path: the plain one without a key, the encrypting one
// with it.
func Conn(path string, key []byte) (driver, dsn string) {
	if key == nil {
		return Driver, DSN(path)
	}
	q := url.Values{}
	q.Set("vfs", "adiantum")
	q.Set("hexkey", hex.EncodeToString(key))
	for _, p := range pragmas {
		q.Add("_pragma", p)
	}
	q.Set("_txlock", "immediate")
	return encDriver, "file:" + filepath.ToSlash(path) + "?" + q.Encode()
}

// SQL opens path (encrypted when key is set) and checks it can be read: a wrong key fails here
// with "file is not a database".
func SQL(ctx context.Context, path string, key []byte) (*sql.DB, error) {
	driver, dsn := Conn(path, key)
	db, err := sql.Open(driver, dsn)
	if err != nil {
		return nil, err
	}
	var n int
	if err := db.QueryRowContext(ctx, "SELECT count(*) FROM sqlite_master").Scan(&n); err != nil {
		db.Close()
		return nil, fmt.Errorf("open %s: %w", filepath.Base(path), err)
	}
	return db, nil
}

// OpenKey is Open for an encrypted whatszori.db (nil key: a plain one).
func OpenKey(ctx context.Context, path string, key []byte) (*sql.DB, error) {
	if key == nil {
		return Open(ctx, path)
	}
	db, err := SQL(ctx, path, key)
	if err != nil {
		return nil, err
	}
	if err := Migrate(ctx, db); err != nil {
		db.Close()
		return nil, err
	}
	return db, nil
}

// Rekey rewrites the database at path from one key to another: nil → key encrypts it, key → nil
// decrypts it. The copy is made with VACUUM INTO next to it and only then put in place, so a
// crash leaves the old file whole. The database must not be open elsewhere.
func Rekey(ctx context.Context, path string, from, to []byte) error {
	if _, err := os.Stat(path); errors.Is(err, os.ErrNotExist) {
		return nil
	}
	// already where it should be (a rewrite that stopped halfway, run again)
	if plain := IsPlain(path); (to == nil) == plain {
		return nil
	}
	// ncruces reads both kinds: no key means its plain VFS
	src, err := sql.Open(encDriver, srcDSN(path, from))
	if err != nil {
		return err
	}
	defer src.Close()
	src.SetMaxOpenConns(1)
	tmp := path + ".rekey"
	removeDB(tmp)
	target := "file:" + filepath.ToSlash(tmp)
	if to != nil {
		target += "?vfs=adiantum&hexkey=" + hex.EncodeToString(to)
	} else {
		// an encrypted source would otherwise hand its VFS on to the copy
		target += "?vfs=os"
	}
	if _, err := src.ExecContext(ctx, "PRAGMA wal_checkpoint(TRUNCATE)"); err != nil {
		return fmt.Errorf("checkpoint %s: %w", filepath.Base(path), err)
	}
	if _, err := src.ExecContext(ctx, "VACUUM INTO ?", target); err != nil {
		removeDB(tmp)
		return fmt.Errorf("rewrite %s: %w", filepath.Base(path), err)
	}
	src.Close()
	// the new file must open with the new key before the old one goes
	chk, err := SQL(ctx, tmp, to)
	if err != nil {
		removeDB(tmp)
		return err
	}
	chk.Close()
	for _, sfx := range []string{"-wal", "-shm"} {
		_ = os.Remove(path + sfx)
	}
	if err := os.Rename(tmp, path); err != nil {
		removeDB(tmp)
		return err
	}
	return nil
}

const sqliteHeader = "SQLite format 3\x00"

// IsPlain reports whether the file at path is an unencrypted SQLite database (or empty).
func IsPlain(path string) bool {
	f, err := os.Open(path)
	if err != nil {
		return true
	}
	defer f.Close()
	head := make([]byte, 16)
	n, _ := io.ReadFull(f, head)
	return n == 0 || string(head[:n]) == sqliteHeader[:n]
}

func srcDSN(path string, key []byte) string {
	if key == nil {
		return "file:" + filepath.ToSlash(path)
	}
	return "file:" + filepath.ToSlash(path) + "?vfs=adiantum&hexkey=" + hex.EncodeToString(key)
}

func removeDB(path string) {
	for _, sfx := range []string{"", "-wal", "-shm", "-journal"} {
		_ = os.Remove(path + sfx)
	}
}

// Snapshot writes a plain, consistent copy of a live database to dst (for backups). encrypted
// says whether db was opened with a key (its driver then needs the plain VFS named).
func Snapshot(ctx context.Context, db *sql.DB, dst string, encrypted bool) error {
	removeDB(dst)
	target := "file:" + filepath.ToSlash(dst)
	if encrypted {
		target += "?vfs=os"
	}
	_, err := db.ExecContext(ctx, "VACUUM INTO ?", target)
	return err
}
