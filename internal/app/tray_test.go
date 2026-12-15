package app

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"testing"
)

func TestTrayIcon(t *testing.T) {
	src := image.NewNRGBA(image.Rect(0, 0, 192, 192))
	for i := range src.Pix {
		src.Pix[i] = 0x80
	}
	for _, dot := range []bool{false, true} {
		img, err := png.Decode(bytes.NewReader(encodeIcon(src, dot)))
		if err != nil {
			t.Fatal(err)
		}
		if b := img.Bounds(); b.Dx() != trayIconSize || b.Dy() != trayIconSize {
			t.Fatalf("size %v", b)
		}
		r, _, _, _ := img.At(24, 24).RGBA()
		red := color.NRGBAModel.Convert(img.At(24, 24)).(color.NRGBA).R == 0xd9
		if dot != red {
			t.Errorf("dot=%v but centre pixel red=%v (r=%d)", dot, red, r)
		}
	}
}

func TestBadgePNG(t *testing.T) {
	for n, want := range map[int]string{1: "1", 42: "42", 100: "99+", 5000: "99+"} {
		if got := badgeLabel(n); got != want {
			t.Errorf("label(%d) = %q", n, got)
		}
		img, err := png.Decode(bytes.NewReader(badgePNG(n)))
		if err != nil || img.Bounds().Dx() != 32 {
			t.Fatalf("%d: %v", n, err)
		}
		// red at the rim, white somewhere in the middle (the digits)
		if r, _, _, _ := img.At(16, 2).RGBA(); r>>8 < 200 {
			t.Errorf("%d: no red disc", n)
		}
		white := false
		for x := 4; x < 28 && !white; x++ {
			for y := 8; y < 24; y++ {
				if r, g, b, a := img.At(x, y).RGBA(); r>>8 == 255 && g>>8 == 255 && b>>8 == 255 && a>>8 == 255 {
					white = true
					break
				}
			}
		}
		if !white {
			t.Errorf("%d: no digits", n)
		}
	}
}
