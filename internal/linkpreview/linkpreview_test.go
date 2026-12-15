package linkpreview

import (
	"bytes"
	"context"
	"image"
	"image/color"
	"image/png"
	"net"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestParse(t *testing.T) {
	page := []byte(`<!doctype html><html><head>
		<title>Fallback &amp; title</title>
		<meta name="description" content="plain description">
		<meta property="og:title" content="The  real
			title">
		<meta property="og:image" content="/pic.png">
		</head><body><meta property="og:title" content="not in the head"></body></html>`)
	m := Parse(page)
	if clean(m.title, 200) != "The real title" || m.description != "plain description" || m.image != "/pic.png" {
		t.Errorf("%+v", m)
	}
	m = Parse([]byte(`<title>Only &amp; this</title>`))
	if clean(m.title, 200) != "Only & this" {
		t.Errorf("%q", m.title)
	}
}

func TestNormalize(t *testing.T) {
	for in, want := range map[string]string{
		"example.com/a#b":       "https://example.com/a",
		"http://example.com":    "http://example.com",
		" https://x.org/p?q=1 ": "https://x.org/p?q=1",
	} {
		if got, err := Normalize(in); err != nil || got != want {
			t.Errorf("%q → %q, %v", in, got, err)
		}
	}
	for _, bad := range []string{"ftp://x.org", "javascript:alert(1)", "http://127.0.0.1/", "http://localhost:8080", "http://192.168.1.1", "http://[::1]/", "http://printer.local"} {
		if _, err := Normalize(bad); err == nil {
			t.Errorf("%q accepted", bad)
		}
	}
}

func TestPublic(t *testing.T) {
	for ip, want := range map[string]bool{"8.8.8.8": true, "2606:4700::1111": true, "10.1.2.3": false, "169.254.169.254": false, "::ffff:127.0.0.1": false, "fd00::1": false} {
		if Public(net.ParseIP(ip)) != want {
			t.Errorf("%s: want %v", ip, want)
		}
	}
}

// the guard sits in the dialer: a page on this machine can't be fetched even if its name
// passes Normalize (a DNS name that points at 127.0.0.1, a redirect)
func TestClientRefusesLocal(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`<title>secret</title>`))
	}))
	defer srv.Close()
	req, _ := http.NewRequestWithContext(context.Background(), http.MethodGet, srv.URL, nil)
	if _, err := Client().Do(req); err == nil {
		t.Fatal("fetched a local server")
	}
}

func TestThumbnail(t *testing.T) {
	img := image.NewNRGBA(image.Rect(0, 0, 1200, 600))
	for y := 0; y < 600; y++ {
		for x := 0; x < 1200; x++ {
			img.Set(x, y, color.NRGBA{uint8(x), uint8(y), 90, 255})
		}
	}
	var buf bytes.Buffer
	png.Encode(&buf, img)
	out, err := Thumbnail(buf.Bytes())
	if err != nil || len(out) == 0 || len(out) > maxThumb {
		t.Fatalf("%d bytes, %v", len(out), err)
	}
	cfg, _, _ := image.DecodeConfig(bytes.NewReader(out))
	if cfg.Width != thumbSide || cfg.Height != thumbSide/2 {
		t.Errorf("%dx%d", cfg.Width, cfg.Height)
	}
}
