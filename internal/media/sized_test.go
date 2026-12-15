package media

import (
	"bytes"
	"image"
	"image/color"
	"image/jpeg"
	"os"
	"path/filepath"
	"strconv"
	"testing"

	"github.com/whatszori/WhatsZori/internal/store/repo"
)

func photo(t *testing.T, w, h int) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.Set(x, y, color.RGBA{uint8(x), uint8(y), 120, 255})
		}
	}
	var b bytes.Buffer
	if err := jpeg.Encode(&b, img, nil); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func TestSizedCopies(t *testing.T) {
	e := newEnv(t)
	big, err := e.s.Save(photo(t, 1600, 1200), nil, "image/jpeg", "")
	if err != nil {
		t.Fatal(err)
	}
	pk := e.addMedia(t, "BIG", repo.MediaRow{MediaType: "image", Mime: "image/jpeg", LocalPath: big, State: repo.MediaLocal})
	url := "/wz-media/" + strconv.FormatInt(pk, 10)

	res := e.get(url+"?w=600", nil)
	cfg, err := jpeg.DecodeConfig(bytes.NewReader(res.Body.Bytes()))
	if res.Code != 200 || err != nil || cfg.Width != 640 || cfg.Height != 480 {
		t.Fatalf("copy: %d %v %dx%d", res.Code, err, cfg.Width, cfg.Height)
	}
	// the original without ?w
	full := e.get(url, nil)
	if cfg, _ := jpeg.DecodeConfig(bytes.NewReader(full.Body.Bytes())); cfg.Width != 1600 {
		t.Errorf("original is %d wide", cfg.Width)
	}
	copies, _ := filepath.Glob(filepath.Join(e.dir, sizedDir, "*"))
	if len(copies) != 1 {
		t.Fatalf("copies %v", copies)
	}
	// asked again: the same file, not made twice
	before, _ := os.Stat(copies[0])
	e.get(url+"?w=640", nil)
	after, _ := os.Stat(copies[0])
	if !after.ModTime().Equal(before.ModTime()) {
		t.Error("made again")
	}
	// a photo smaller than the bubble is served as it is
	small, _ := e.s.Save(photo(t, 400, 300), nil, "image/jpeg", "")
	spk := e.addMedia(t, "SMALL", repo.MediaRow{MediaType: "image", Mime: "image/jpeg", LocalPath: small, State: repo.MediaLocal})
	sres := e.get("/wz-media/"+strconv.FormatInt(spk, 10)+"?w=640", nil)
	if cfg, _ := jpeg.DecodeConfig(bytes.NewReader(sres.Body.Bytes())); cfg.Width != 400 {
		t.Errorf("small photo came back %d wide", cfg.Width)
	}
	// removing the original takes its copies too
	e.s.Remove(big)
	if left, _ := filepath.Glob(filepath.Join(e.dir, sizedDir, "*")); len(left) != 0 {
		t.Errorf("copies left: %v", left)
	}
}

func TestSizedWidth(t *testing.T) {
	for in, want := range map[int]int{0: 0, 1: 320, 300: 320, 321: 480, 600: 640, 1280: 1280, 4000: 0} {
		if got := SizedWidth(in); got != want {
			t.Errorf("%d → %d, want %d", in, got, want)
		}
	}
}
