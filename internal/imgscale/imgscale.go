// Package imgscale resizes pictures for stickers, link previews and the tray icon. It replaces
// golang.org/x/image/draw, which brought a lot of code for the one scaler we used.
//
// The filter is a tent whose width follows the scale: shrinking averages every source pixel an
// output pixel covers (no aliasing), enlarging interpolates between neighbours (bilinear). It
// works in premultiplied alpha, so transparent edges don't turn dark, and in two passes (rows,
// then columns), so a big photo is never held as floats whole.
package imgscale

import (
	"image"
	"image/color"
	"math"
)

type tap struct {
	from    int
	weights []float32
}

// taps says which source pixels make each of n output pixels, from a line of size pixels.
func taps(size, n int) []tap {
	scale := float64(size) / float64(n)
	support := math.Max(1, scale)
	out := make([]tap, n)
	for i := range out {
		c := (float64(i)+0.5)*scale - 0.5
		lo := int(math.Floor(c-support)) + 1
		hi := int(math.Ceil(c + support))
		var ws []float32
		var sum float32
		from := -1
		for x := lo; x < hi; x++ {
			w := float32(1 - math.Abs(float64(x)-c)/support)
			if w <= 0 {
				continue
			}
			// past the edge: the edge pixel again
			xx := min(max(x, 0), size-1)
			if from < 0 {
				from = xx
			}
			// taps are contiguous and only grow; a clamped one adds to the edge pixel's weight
			idx := xx - from
			for len(ws) <= idx {
				ws = append(ws, 0)
			}
			ws[idx] += w
			sum += w
		}
		if from < 0 {
			from, ws, sum = min(max(int(math.Round(c)), 0), size-1), []float32{1}, 1
		}
		for k := range ws {
			ws[k] /= sum
		}
		out[i] = tap{from, ws}
	}
	return out
}

// row reads source row y as premultiplied floats (0..1), 4 per pixel.
func row(src image.Image, y int, out []float32) {
	b := src.Bounds()
	switch s := src.(type) {
	case *image.NRGBA:
		p := s.Pix[(y-b.Min.Y)*s.Stride:]
		for x := range b.Dx() {
			a := float32(p[x*4+3]) / 255
			out[x*4] = float32(p[x*4]) / 255 * a
			out[x*4+1] = float32(p[x*4+1]) / 255 * a
			out[x*4+2] = float32(p[x*4+2]) / 255 * a
			out[x*4+3] = a
		}
	case *image.RGBA:
		p := s.Pix[(y-b.Min.Y)*s.Stride:]
		for x := range b.Dx() * 4 {
			out[x] = float32(p[x]) / 255
		}
	case *image.YCbCr:
		for x := range b.Dx() {
			yi := s.YOffset(b.Min.X+x, y)
			ci := s.COffset(b.Min.X+x, y)
			r, g, bl := color.YCbCrToRGB(s.Y[yi], s.Cb[ci], s.Cr[ci])
			out[x*4], out[x*4+1], out[x*4+2], out[x*4+3] = float32(r)/255, float32(g)/255, float32(bl)/255, 1
		}
	default:
		for x := range b.Dx() {
			r, g, bl, a := src.At(b.Min.X+x, y).RGBA()
			out[x*4], out[x*4+1], out[x*4+2], out[x*4+3] = float32(r)/65535, float32(g)/65535, float32(bl)/65535, float32(a)/65535
		}
	}
}

// Scale draws src resized into r of dst, over what dst already has there.
func Scale(dst *image.NRGBA, r image.Rectangle, src image.Image) {
	sb := src.Bounds()
	sw, sh, dw, dh := sb.Dx(), sb.Dy(), r.Dx(), r.Dy()
	if sw <= 0 || sh <= 0 || dw <= 0 || dh <= 0 {
		return
	}
	xt, yt := taps(sw, dw), taps(sh, dh)

	// rows first: every source row shrunk (or grown) to dw pixels
	mid := make([]float32, dw*4*sh)
	line := make([]float32, sw*4)
	for y := range sh {
		row(src, sb.Min.Y+y, line)
		o := mid[y*dw*4:]
		for i, t := range xt {
			var cr, cg, cb, ca float32
			for k, w := range t.weights {
				p := (t.from + k) * 4
				cr += line[p] * w
				cg += line[p+1] * w
				cb += line[p+2] * w
				ca += line[p+3] * w
			}
			o[i*4], o[i*4+1], o[i*4+2], o[i*4+3] = cr, cg, cb, ca
		}
	}

	// then columns, and over dst
	clip := r.Intersect(dst.Bounds())
	for j, t := range yt {
		dy := r.Min.Y + j
		if dy < clip.Min.Y || dy >= clip.Max.Y {
			continue
		}
		for i := range dw {
			dx := r.Min.X + i
			if dx < clip.Min.X || dx >= clip.Max.X {
				continue
			}
			var cr, cg, cb, ca float32
			for k, w := range t.weights {
				p := ((t.from+k)*dw + i) * 4
				cr += mid[p] * w
				cg += mid[p+1] * w
				cb += mid[p+2] * w
				ca += mid[p+3] * w
			}
			ca = min(max(ca, 0), 1)
			d := dst.Pix[dst.PixOffset(dx, dy):]
			// dst is straight alpha; blend in premultiplied and convert back
			da := float32(d[3]) / 255
			inv := 1 - ca
			oa := ca + da*inv
			if oa <= 0 {
				d[0], d[1], d[2], d[3] = 0, 0, 0, 0
				continue
			}
			for c, v := range [3]float32{cr, cg, cb} {
				pm := v + float32(d[c])/255*da*inv
				d[c] = to8(pm / oa)
			}
			d[3] = to8(oa)
		}
	}
}

func to8(v float32) uint8 {
	return uint8(min(max(v*255+0.5, 0), 255))
}
