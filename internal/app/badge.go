package app

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"strconv"
)

// The unread count on the taskbar button: a red disc with white digits, drawn here from a 3×5
// pixel font (Windows shows overlay icons at 16 px, where a real font gains nothing). This
// replaces Wails' dock service, which parsed a system font with a whole font engine and put the
// badge on whichever window was in front (a chat window, now that there are several).

var digits = map[rune][5]string{
	'0': {"###", "#.#", "#.#", "#.#", "###"},
	'1': {".#.", "##.", ".#.", ".#.", "###"},
	'2': {"###", "..#", "###", "#..", "###"},
	'3': {"###", "..#", ".##", "..#", "###"},
	'4': {"#.#", "#.#", "###", "..#", "..#"},
	'5': {"###", "#..", "###", "..#", "###"},
	'6': {"###", "#..", "###", "#.#", "###"},
	'7': {"###", "..#", ".#.", ".#.", ".#."},
	'8': {"###", "#.#", "###", "#.#", "###"},
	'9': {"###", "#.#", "###", "..#", "###"},
	'+': {"...", ".#.", "###", ".#.", "..."},
}

// badgeLabel is what the badge says for n unread chats.
func badgeLabel(n int) string {
	if n > 99 {
		return "99+"
	}
	return strconv.Itoa(n)
}

// badgePNG draws the badge for n as a 32×32 PNG.
func badgePNG(n int) []byte {
	const size = 32
	img := image.NewNRGBA(image.Rect(0, 0, size, size))
	drawDisc(img, size/2, size/2, size/2-1, color.NRGBA{0xd9, 0x3f, 0x3f, 255})
	label := []rune(badgeLabel(n))
	// the biggest scale that fits: one digit large, three small
	scale := map[int]int{1: 4, 2: 3}[len(label)]
	if scale == 0 {
		scale = 2
	}
	gap := scale
	w := len(label)*3*scale + (len(label)-1)*gap
	x0, y0 := (size-w)/2, (size-5*scale)/2
	white := color.NRGBA{255, 255, 255, 255}
	for i, r := range label {
		g := digits[r]
		for row, line := range g {
			for col, c := range line {
				if c != '#' {
					continue
				}
				for dy := range scale {
					for dx := range scale {
						img.SetNRGBA(x0+i*(3*scale+gap)+col*scale+dx, y0+row*scale+dy, white)
					}
				}
			}
		}
	}
	var buf bytes.Buffer
	_ = png.Encode(&buf, img)
	return buf.Bytes()
}
