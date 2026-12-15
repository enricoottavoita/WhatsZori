package sticker

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"regexp"
	"strings"
	"time"
)

var packIDClean = regexp.MustCompile(`[^A-Za-z0-9._-]+`)

// PackID is a pack's folder name: prefix plus raw made safe. A name in another script maps to a
// hash, so the same name gives the same folder; nothing at all gives a fresh one.
func PackID(prefix, raw string) string {
	id := strings.Trim(packIDClean.ReplaceAllString(raw, "-"), "-.")
	if len(id) > 60 {
		id = id[:60]
	}
	if id == "" && strings.TrimSpace(raw) != "" {
		sum := sha256.Sum256([]byte(raw))
		id = hex.EncodeToString(sum[:8])
	}
	if id == "" {
		id = fmt.Sprintf("%d", time.Now().UnixNano())
	}
	return prefix + id
}

// SharedPackID is the folder a pack shared in a chat is kept in, so saving it twice finds it.
func SharedPackID(packID, name string) string {
	if strings.TrimSpace(packID) == "" {
		packID = name
	}
	return PackID("wa-", packID)
}
