package main

import (
	"embed"
	"io/fs"
	"log"
	"os"

	"github.com/whatszori/WhatsZori/internal/app"
	wzassets "github.com/whatszori/WhatsZori/internal/assets"
	"github.com/whatszori/WhatsZori/internal/config"
	"github.com/whatszori/WhatsZori/internal/update"
)

//go:embed all:frontend/dist
var assets embed.FS

func fatal(err error) {
	showFatal(err.Error())
	log.Fatal(err)
}

func main() {
	// started by an update: let the old one quit first, then tidy up after it
	update.AfterRestart(os.Args[1:])
	cfg, err := config.Load(os.Args[1:])
	if err != nil {
		fatal(err)
	}
	dist, err := fs.Sub(assets, "frontend/dist")
	if err != nil {
		fatal(err)
	}
	// the release build ships scripts and styles gzipped
	dist = wzassets.Gunzipped(dist)
	a, err := app.New(cfg, dist)
	if err != nil {
		fatal(err)
	}
	if err := a.Run(); err != nil {
		fatal(err)
	}
}
