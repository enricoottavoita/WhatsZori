package media

import (
	"bytes"
	"image"
	"image/jpeg"
	"image/png"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"sync"

	_ "image/gif"

	_ "golang.org/x/image/webp"

	"github.com/whatszori/WhatsZori/internal/assets"
	"github.com/whatszori/WhatsZori/internal/imgscale"
	"github.com/whatszori/WhatsZori/internal/settings"
	"github.com/whatszori/WhatsZori/internal/store/repo"
)

// Photos in the chat are drawn about 300 px wide, but a phone's photo is 1600 px or more, and the
// webview keeps every picture it decoded at full size (4 bytes a pixel). So bubbles ask for a
// copy their size (/wz-media/<pk>?w=640) and only the viewer loads the original. Copies are
// made once and kept in <media>/.sized next to the originals' content-hashed names.

const sizedDir = ".sized"

// the widths copies are made in; a request is rounded up to one of these
var sizedWidths = []int{320, 480, 640, 960, 1280}

// SizedWidth rounds a requested width up to one copies are made in (0: no copy).
func SizedWidth(w int) int {
	if w <= 0 {
		return 0
	}
	for _, s := range sizedWidths {
		if w <= s {
			return s
		}
	}
	return 0
}

var (
	sizedLocks sync.Map
	// making copies is CPU work; a chat full of photos shouldn't make them all at once
	sizedSlots = make(chan struct{}, 2)
)

// sizedName is the copy's path relative to the media folder.
func sizedName(rel string, width int) string {
	base := strings.TrimSuffix(path.Base(rel), path.Ext(rel))
	return sizedDir + "/" + base + "-w" + strconv.Itoa(width)
}

// sized returns the copy of rel at width (made now if needed) and its type; ok false means the
// original is small enough or can't be read as a picture, so the original should be served.
func (s *Store) sized(rel string, width int) (string, string, bool) {
	name := sizedName(rel, width)
	for _, ext := range []string{".jpg", ".png"} {
		if s.exists(name + ext) {
			return name + ext, typeOf(ext), true
		}
	}
	mu, _ := sizedLocks.LoadOrStore(name, &sync.Mutex{})
	mu.(*sync.Mutex).Lock()
	defer mu.(*sync.Mutex).Unlock()
	for _, ext := range []string{".jpg", ".png"} {
		if s.exists(name + ext) {
			return name + ext, typeOf(ext), true
		}
	}
	sizedSlots <- struct{}{}
	defer func() { <-sizedSlots }()

	data, err := os.ReadFile(filepath.Join(s.dir, filepath.FromSlash(rel)))
	if err != nil {
		return "", "", false
	}
	cfg, _, err := image.DecodeConfig(bytes.NewReader(data))
	// already small, or an animation (a GIF's first frame would lose the rest)
	if err != nil || cfg.Width <= width*11/10 || isGIF(data) {
		return "", "", false
	}
	img, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return "", "", false
	}
	b := img.Bounds()
	h := max(1, b.Dy()*width/b.Dx())
	dst := image.NewNRGBA(image.Rect(0, 0, width, h))
	opaque := isOpaque(img)
	if opaque {
		for i := range dst.Pix {
			dst.Pix[i] = 0xff
		}
	}
	imgscale.Scale(dst, dst.Bounds(), img)
	var buf bytes.Buffer
	ext := ".jpg"
	if opaque {
		err = jpeg.Encode(&buf, dst, &jpeg.Options{Quality: 85})
	} else {
		ext = ".png"
		err = png.Encode(&buf, dst)
	}
	if err != nil {
		return "", "", false
	}
	full := filepath.Join(s.dir, filepath.FromSlash(name+ext))
	if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
		return "", "", false
	}
	if err := settings.WriteFileAtomic(full, buf.Bytes()); err != nil {
		return "", "", false
	}
	return name + ext, typeOf(ext), true
}

func typeOf(ext string) string {
	if ext == ".png" {
		return "image/png"
	}
	return "image/jpeg"
}

func isGIF(b []byte) bool { return len(b) > 6 && string(b[:4]) == "GIF8" }

func isOpaque(img image.Image) bool {
	if o, ok := img.(interface{ Opaque() bool }); ok {
		return o.Opaque()
	}
	return false
}

// removeSized deletes the copies of rel (the original went away).
func (s *Store) removeSized(rel string) {
	base := strings.TrimSuffix(path.Base(rel), path.Ext(rel))
	matches, _ := filepath.Glob(filepath.Join(s.dir, sizedDir, base+"-w*"))
	for _, m := range matches {
		_ = os.Remove(m)
	}
}

// serveSized writes a copy made by sized.
func (s *Store) serveSized(w http.ResponseWriter, r *http.Request, name, ctype string) {
	rel, err := assets.SafeRel(name)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	f, err := os.Open(filepath.Join(s.dir, filepath.FromSlash(rel)))
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", ctype)
	w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	http.ServeContent(w, r, "", st.ModTime(), f)
}

// SizedBytes is how much the copies take, for Settings → Storage.
func (s *Store) SizedBytes() int64 {
	var n int64
	entries, _ := os.ReadDir(filepath.Join(s.dir, sizedDir))
	for _, e := range entries {
		if info, err := e.Info(); err == nil && !e.IsDir() {
			n += info.Size()
		}
	}
	return n
}

// the bubble asks for this when ?w= is given; only photos have copies
func wantsSized(r *http.Request, row repo.MediaRow) int {
	if row.MediaType != "image" || strings.Contains(row.Mime, "webp") {
		// stickers (WebP, 512 px) are small already
		return 0
	}
	w, _ := strconv.Atoi(r.URL.Query().Get("w"))
	return SizedWidth(w)
}
