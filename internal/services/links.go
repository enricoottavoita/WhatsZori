package services

import (
	"context"
	"encoding/base64"
	"errors"
	"log/slog"
	"net/http"
	"sync"
	"time"

	"github.com/whatszori/WhatsZori/internal/domain"
	"github.com/whatszori/WhatsZori/internal/linkpreview"
	"github.com/whatszori/WhatsZori/internal/wa"
)

// Link cards for messages being written: the composer asks while you type, and sending takes the
// same card from here, so the page is fetched once.

const (
	linkCacheTTL  = 10 * time.Minute
	linkCacheSize = 64
)

type linkEntry struct {
	p   *linkpreview.Preview
	err error
	at  time.Time
}

var links struct {
	sync.Mutex
	cli   *http.Client
	cache map[string]linkEntry
}

func fetchLink(ctx context.Context, raw string) (*linkpreview.Preview, error) {
	u, err := linkpreview.Normalize(raw)
	if err != nil {
		return nil, err
	}
	links.Lock()
	if links.cli == nil {
		links.cli = linkpreview.Client()
		links.cache = map[string]linkEntry{}
	}
	if e, ok := links.cache[u]; ok && time.Since(e.at) < linkCacheTTL {
		links.Unlock()
		return e.p, e.err
	}
	cli := links.cli
	links.Unlock()

	p, err := linkpreview.Fetch(ctx, cli, u)
	if ctx.Err() != nil {
		// gave up waiting, not the page's fault: don't remember it
		return nil, err
	}
	links.Lock()
	if len(links.cache) >= linkCacheSize {
		for k, e := range links.cache {
			if time.Since(e.at) >= linkCacheTTL || len(links.cache) >= linkCacheSize {
				delete(links.cache, k)
			}
		}
	}
	links.cache[u] = linkEntry{p: p, err: err, at: time.Now()}
	links.Unlock()
	return p, err
}

// LinkPreview is the card for a link in a message being written.
func (s *Messages) LinkPreview(link string) (domain.LinkPreview, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	p, err := fetchLink(ctx, link)
	if err != nil {
		return domain.LinkPreview{}, err
	}
	out := domain.LinkPreview{URL: p.URL, Title: p.Title, Description: p.Description}
	if len(p.Thumb) > 0 {
		out.Image = "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(p.Thumb)
	}
	return out, nil
}

// SendTextLink sends text with the card for link (as written in the text) under it. If the card
// can't be made in time, the text goes without it.
func (s *Messages) SendTextLink(jid, text, replyToPk string, mentions []string, link string) (domain.Message, error) {
	var reply int64
	if replyToPk != "" {
		var err error
		if reply, err = parsePK(replyToPk); err != nil {
			return domain.Message{}, err
		}
	}
	var card *wa.LinkCard
	if link != "" {
		lctx, lcancel := context.WithTimeout(context.Background(), 8*time.Second)
		p, err := fetchLink(lctx, link)
		lcancel()
		if err == nil && p != nil {
			card = &wa.LinkCard{Matched: link, URL: p.URL, Title: p.Title, Description: p.Description, Thumb: p.Thumb}
		} else if err != nil && !errors.Is(err, linkpreview.ErrNoPreview) {
			slog.Info("link preview", "error", err)
		}
	}
	ctx, cancel := call()
	defer cancel()
	return s.c().Sender.SendTextLink(ctx, jid, text, reply, mentions, card)
}
