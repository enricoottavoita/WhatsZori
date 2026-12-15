// Package linkpreview makes the card WhatsApp shows under a link: the page's title, description
// and a small picture, read from its Open Graph tags (or <title>). The sender's app makes it, so
// the page is fetched from this computer, never through anything else.
//
// Only public addresses are fetched: a link to localhost, the local network or a cloud metadata
// address fails, also after a redirect or a DNS answer that points there.
package linkpreview

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"image"
	"image/jpeg"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"syscall"
	"time"
	"unicode/utf8"

	_ "image/gif"
	_ "image/png"

	_ "golang.org/x/image/webp"
	"golang.org/x/net/html"

	"github.com/whatszori/WhatsZori/internal/imgscale"
)

type Preview struct {
	URL         string
	Title       string
	Description string
	// a small JPEG, or nil
	Thumb []byte
}

const (
	maxPage  = 768 << 10
	maxImage = 4 << 20
	// the thumbnail's longest side; WhatsApp's own are about this size
	thumbSide = 320
	// inline thumbnails over this get recompressed smaller
	maxThumb = 48 << 10
)

var (
	ErrNotLink    = errors.New("not a web link")
	ErrPrivate    = errors.New("that address isn't on the internet")
	ErrNoPreview  = errors.New("the page has nothing to preview")
	errNotHTML    = errors.New("not a web page")
	userAgent     = "WhatsZori link preview (like facebookexternalhit/1.1)"
	privateBlocks []*net.IPNet
)

func init() {
	for _, cidr := range []string{
		"0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12",
		"192.0.0.0/24", "192.168.0.0/16", "198.18.0.0/15", "224.0.0.0/4", "240.0.0.0/4",
		"::/128", "::1/128", "fc00::/7", "fe80::/10", "ff00::/8",
	} {
		_, n, _ := net.ParseCIDR(cidr)
		privateBlocks = append(privateBlocks, n)
	}
}

// Public reports whether ip is an ordinary internet address.
func Public(ip net.IP) bool {
	if ip == nil {
		return false
	}
	if v4 := ip.To4(); v4 != nil {
		ip = v4
	}
	for _, b := range privateBlocks {
		if b.Contains(ip) {
			return false
		}
	}
	return true
}

// Client fetches only public addresses: the check runs on the address actually dialled.
func Client() *http.Client {
	d := &net.Dialer{
		Timeout: 6 * time.Second,
		Control: func(_, address string, _ syscall.RawConn) error {
			host, _, err := net.SplitHostPort(address)
			if err != nil {
				return err
			}
			if !Public(net.ParseIP(host)) {
				return ErrPrivate
			}
			return nil
		},
	}
	tr := &http.Transport{
		DialContext:           d.DialContext,
		TLSHandshakeTimeout:   6 * time.Second,
		ResponseHeaderTimeout: 8 * time.Second,
		MaxIdleConns:          4,
		IdleConnTimeout:       30 * time.Second,
		// no proxy from the environment: a local proxy would be dialled instead of the site
		Proxy: nil,
	}
	return &http.Client{
		Transport: tr,
		Timeout:   12 * time.Second,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 5 {
				return errors.New("too many redirects")
			}
			if req.URL.Scheme != "http" && req.URL.Scheme != "https" {
				return ErrNotLink
			}
			return nil
		},
	}
}

// Normalize checks raw is a web link and returns it whole ("example.com" gets https://).
func Normalize(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	if !strings.Contains(raw, "://") {
		raw = "https://" + raw
	}
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Hostname() == "" {
		return "", ErrNotLink
	}
	if ip := net.ParseIP(u.Hostname()); ip != nil && !Public(ip) {
		return "", ErrPrivate
	}
	if h := strings.ToLower(u.Hostname()); h == "localhost" || strings.HasSuffix(h, ".localhost") || strings.HasSuffix(h, ".local") {
		return "", ErrPrivate
	}
	u.Fragment = ""
	return u.String(), nil
}

// Fetch reads the page at link and makes its preview.
func Fetch(ctx context.Context, cli *http.Client, link string) (*Preview, error) {
	link, err := Normalize(link)
	if err != nil {
		return nil, err
	}
	body, final, err := get(ctx, cli, link, maxPage, true)
	if err != nil {
		return nil, err
	}
	meta := Parse(body)
	p := &Preview{URL: link, Title: clean(meta.title, 200), Description: clean(meta.description, 300)}
	if p.Title == "" {
		return nil, ErrNoPreview
	}
	if meta.image != "" {
		if ref, err := final.Parse(meta.image); err == nil && (ref.Scheme == "http" || ref.Scheme == "https") {
			if img, _, err := get(ctx, cli, ref.String(), maxImage, false); err == nil {
				p.Thumb, _ = Thumbnail(img)
			}
		}
	}
	return p, nil
}

func get(ctx context.Context, cli *http.Client, link string, limit int64, page bool) ([]byte, *url.URL, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, link, nil)
	if err != nil {
		return nil, nil, err
	}
	req.Header.Set("User-Agent", userAgent)
	if page {
		req.Header.Set("Accept", "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5")
	}
	res, err := cli.Do(req)
	if err != nil {
		return nil, nil, err
	}
	defer res.Body.Close()
	if res.StatusCode >= 400 {
		return nil, nil, fmt.Errorf("the site answered %d", res.StatusCode)
	}
	if page {
		ct := strings.ToLower(res.Header.Get("Content-Type"))
		if ct != "" && !strings.Contains(ct, "html") {
			return nil, nil, errNotHTML
		}
	}
	data, err := io.ReadAll(io.LimitReader(res.Body, limit))
	if err != nil {
		return nil, nil, err
	}
	return data, res.Request.URL, nil
}

type meta struct{ title, description, image string }

// Parse reads the title, description and picture from a page's head.
func Parse(page []byte) meta {
	var m meta
	var og, tw meta
	var inTitle bool
	var title strings.Builder
	z := html.NewTokenizer(bytes.NewReader(page))
	for {
		tt := z.Next()
		switch tt {
		case html.ErrorToken:
			goto done
		case html.StartTagToken, html.SelfClosingTagToken:
			name, hasAttr := z.TagName()
			switch string(name) {
			case "title":
				inTitle = tt == html.StartTagToken
			case "meta":
				if !hasAttr {
					continue
				}
				var key, content string
				for more := true; more; {
					var k, v []byte
					k, v, more = z.TagAttr()
					switch strings.ToLower(string(k)) {
					case "property", "name":
						key = strings.ToLower(string(v))
					case "content":
						content = string(v)
					}
				}
				switch key {
				case "og:title":
					og.title = content
				case "og:description":
					og.description = content
				case "og:image", "og:image:url", "og:image:secure_url":
					if og.image == "" {
						og.image = content
					}
				case "twitter:title":
					tw.title = content
				case "twitter:description":
					tw.description = content
				case "twitter:image", "twitter:image:src":
					if tw.image == "" {
						tw.image = content
					}
				case "description":
					m.description = content
				}
			case "body":
				// the head is over
				goto done
			}
		case html.TextToken:
			if inTitle {
				title.Write(z.Text())
			}
		case html.EndTagToken:
			if name, _ := z.TagName(); string(name) == "title" {
				inTitle = false
			}
		}
	}
done:
	m.title = title.String()
	pick := func(vals ...string) string {
		for _, v := range vals {
			if strings.TrimSpace(v) != "" {
				return v
			}
		}
		return ""
	}
	return meta{
		title:       pick(og.title, tw.title, m.title),
		description: pick(og.description, tw.description, m.description),
		image:       strings.TrimSpace(pick(og.image, tw.image)),
	}
}

func clean(s string, max int) string {
	s = html.UnescapeString(strings.Join(strings.Fields(s), " "))
	if !utf8.ValidString(s) {
		s = strings.ToValidUTF8(s, "")
	}
	if r := []rune(s); len(r) > max {
		s = strings.TrimSpace(string(r[:max-1])) + "…"
	}
	return s
}

// Thumbnail scales a picture to fit thumbSide and encodes it as a small JPEG.
func Thumbnail(data []byte) ([]byte, error) {
	img, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	b := img.Bounds()
	w, h := b.Dx(), b.Dy()
	if w <= 0 || h <= 0 {
		return nil, ErrNoPreview
	}
	side := thumbSide
	for range 3 {
		tw, th := w, h
		if w > side || h > side {
			if w >= h {
				tw, th = side, max(1, h*side/w)
			} else {
				tw, th = max(1, w*side/h), side
			}
		}
		dst := image.NewNRGBA(image.Rect(0, 0, tw, th))
		// JPEG has no transparency: white behind it, like WhatsApp
		for i := range dst.Pix {
			dst.Pix[i] = 0xff
		}
		imgscale.Scale(dst, dst.Bounds(), img)
		var buf bytes.Buffer
		if err := jpeg.Encode(&buf, dst, &jpeg.Options{Quality: 72}); err != nil {
			return nil, err
		}
		if buf.Len() <= maxThumb {
			return buf.Bytes(), nil
		}
		side = side * 2 / 3
	}
	return nil, ErrNoPreview
}
