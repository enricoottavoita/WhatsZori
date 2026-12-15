package imgscale

import (
	"image"
	"image/color"
	"testing"
)

func fill(w, h int, c color.NRGBA) *image.NRGBA {
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	for i := 0; i < len(img.Pix); i += 4 {
		img.Pix[i], img.Pix[i+1], img.Pix[i+2], img.Pix[i+3] = c.R, c.G, c.B, c.A
	}
	return img
}

func near(a, b uint8) bool { return a-b <= 1 || b-a <= 1 }

func TestSolidStaysSolid(t *testing.T) {
	c := color.NRGBA{200, 40, 90, 255}
	for _, size := range [][4]int{{640, 480, 64, 48}, {10, 10, 512, 512}, {3, 7, 2, 9}} {
		dst := image.NewNRGBA(image.Rect(0, 0, size[2], size[3]))
		Scale(dst, dst.Bounds(), fill(size[0], size[1], c))
		for _, p := range []image.Point{{0, 0}, {size[2] - 1, size[3] - 1}, {size[2] / 2, size[3] / 2}} {
			got := dst.NRGBAAt(p.X, p.Y)
			if !near(got.R, c.R) || !near(got.G, c.G) || !near(got.B, c.B) || got.A != 255 {
				t.Fatalf("%v at %v: %v", size, p, got)
			}
		}
	}
}

func TestShrinkAverages(t *testing.T) {
	src := image.NewNRGBA(image.Rect(0, 0, 4, 4))
	for y := range 4 {
		for x := range 4 {
			v := uint8(0)
			if (x+y)%2 == 0 {
				v = 255
			}
			src.SetNRGBA(x, y, color.NRGBA{v, v, v, 255})
		}
	}
	dst := image.NewNRGBA(image.Rect(0, 0, 2, 2))
	Scale(dst, dst.Bounds(), src)
	if g := dst.NRGBAAt(0, 0).R; g < 110 || g > 145 {
		t.Errorf("checkerboard shrunk to %d, want grey", g)
	}
}

// a red shape on a transparent background keeps red edges, not dark ones
func TestNoDarkFringe(t *testing.T) {
	src := image.NewNRGBA(image.Rect(0, 0, 8, 1))
	for x := range 4 {
		src.SetNRGBA(x, 0, color.NRGBA{255, 0, 0, 255})
	}
	dst := image.NewNRGBA(image.Rect(0, 0, 4, 1))
	Scale(dst, dst.Bounds(), src)
	edge := dst.NRGBAAt(2, 0)
	if edge.A == 0 || edge.A == 255 || edge.R < 250 {
		t.Errorf("edge %v", edge)
	}
	if far := dst.NRGBAAt(3, 0); far.A > 40 {
		t.Errorf("transparent side %v", far)
	}
}

func TestOverAndOffset(t *testing.T) {
	dst := fill(10, 10, color.NRGBA{255, 255, 255, 255})
	Scale(dst, image.Rect(2, 2, 6, 6), fill(20, 20, color.NRGBA{0, 0, 0, 128}))
	if c := dst.NRGBAAt(4, 4); c.A != 255 || c.R < 120 || c.R > 135 {
		t.Errorf("half black over white = %v", c)
	}
	if c := dst.NRGBAAt(0, 0); c.R != 255 {
		t.Errorf("outside the rectangle changed: %v", c)
	}
	// YCbCr (a JPEG) reads too
	y := image.NewYCbCr(image.Rect(0, 0, 16, 16), image.YCbCrSubsampleRatio420)
	for i := range y.Y {
		y.Y[i] = 255
	}
	for i := range y.Cb {
		y.Cb[i], y.Cr[i] = 128, 128
	}
	out := image.NewNRGBA(image.Rect(0, 0, 4, 4))
	Scale(out, out.Bounds(), y)
	if c := out.NRGBAAt(1, 1); c.R < 250 || c.A != 255 {
		t.Errorf("jpeg white = %v", c)
	}
}
