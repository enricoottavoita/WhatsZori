package assets

import (
	"bytes"
	"compress/gzip"
	"errors"
	"io"
	"io/fs"
	"path"
	"sync"
	"time"
)

// Gunzipped serves a gzipped file as itself: "a.js" opens "a.js.gz" unpacked when there is no
// "a.js". The release build gzips the frontend's scripts and styles (scripts/compress-dist.cjs),
// which takes about two megabytes off the exe; each file is unpacked once, on first use.
func Gunzipped(fsys fs.FS) fs.FS { return &gzFS{fsys: fsys, cache: map[string][]byte{}} }

type gzFS struct {
	fsys  fs.FS
	mu    sync.Mutex
	cache map[string][]byte
}

func (g *gzFS) Open(name string) (fs.File, error) {
	f, err := g.fsys.Open(name)
	if err == nil || !errors.Is(err, fs.ErrNotExist) {
		return f, err
	}
	data, gzErr := g.unpacked(name)
	if gzErr != nil {
		// not there either way: the original error
		return nil, err
	}
	return &memFile{name: path.Base(name), r: bytes.NewReader(data), size: int64(len(data))}, nil
}

func (g *gzFS) unpacked(name string) ([]byte, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if b, ok := g.cache[name]; ok {
		return b, nil
	}
	f, err := g.fsys.Open(name + ".gz")
	if err != nil {
		return nil, err
	}
	defer f.Close()
	zr, err := gzip.NewReader(f)
	if err != nil {
		return nil, err
	}
	b, err := io.ReadAll(zr)
	if err != nil {
		return nil, err
	}
	g.cache[name] = b
	return b, nil
}

type memFile struct {
	name string
	r    *bytes.Reader
	size int64
}

func (m *memFile) Stat() (fs.FileInfo, error)                { return memInfo{m.name, m.size}, nil }
func (m *memFile) Read(p []byte) (int, error)                { return m.r.Read(p) }
func (m *memFile) Seek(off int64, whence int) (int64, error) { return m.r.Seek(off, whence) }
func (m *memFile) Close() error                              { return nil }

type memInfo struct {
	name string
	size int64
}

func (i memInfo) Name() string       { return i.name }
func (i memInfo) Size() int64        { return i.size }
func (i memInfo) Mode() fs.FileMode  { return 0o444 }
func (i memInfo) ModTime() time.Time { return time.Time{} }
func (i memInfo) IsDir() bool        { return false }
func (i memInfo) Sys() any           { return nil }
