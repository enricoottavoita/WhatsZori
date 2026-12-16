# Building and running

## What you need

- Go, the version in `go.mod` (1.26)
- Node.js 24 with npm
- The Wails CLI, pinned to the version CI uses:

  ```sh
  go install github.com/wailsapp/wails/v3/cmd/wails3@v3.1.0
  wails3 doctor
  ```

  It lands in `~/go/bin` (`%USERPROFILE%\go\bin` on Windows); add that to `PATH` if `wails3` isn't found.

Per system:

- **Windows:** nothing else. WebView2 comes with Windows 10 and 11, and the build doesn't need a C compiler.
- **macOS:** the Xcode command line tools (`xcode-select --install`).
- **Linux:** Wails 3.1 uses GTK 4 and WebKitGTK 6.0, and needs cgo. Distributions older than Ubuntu 24.04 or Debian 13 don't have WebKitGTK 6.0 and can't build it.

  | Distribution | Packages |
  | --- | --- |
  | Debian 13+, Ubuntu 24.04+ | `libgtk-4-dev libwebkitgtk-6.0-dev build-essential pkg-config` |
  | Fedora | `gtk4-devel webkitgtk6.0-devel gcc-c++ pkgconf-pkg-config` |
  | Arch | `gtk4 webkitgtk-6.0 gcc pkgconf` |
  | openSUSE | `gtk4-devel webkitgtk-6_0-devel gcc-c++ pkg-config` |

## Commands

From the repository root:

| Command | What it does |
| --- | --- |
| `wails3 dev` | Runs the app. Go changes rebuild and restart it; interface changes reload through Vite. |
| `wails3 build` | A release build in `bin/` |
| `wails3 task darwin:package:dmg` | On macOS: `bin/WhatsZori.app` (Apple Silicon and Intel) and `bin/WhatsZori.dmg` |
| `wails3 task check` | Everything CI checks: `go vet`, `go test`, then the interface's types, lint and tests |
| `cd frontend && npm run dev` | Only the interface, in a browser, with made-up chats. Enough for most UI work. |

`wails3 dev` and `npm run dev` both want port 5173. If it's taken, use `wails3 dev -port 5198`.

The interface alone has a few more:

```sh
cd frontend
npm run typecheck
npm run lint
npm run test
npm run format
```

Open `http://localhost:5173/?demo=1` for a demo that keeps receiving messages, edits, deletes and reactions, with a panel to fake connection states.

## Bindings

The TypeScript side of the Go services is generated into `frontend/bindings/` and committed, so the interface builds without Go. After changing a bound Go method, regenerate and commit:

```sh
wails3 generate bindings -clean=true -ts -i
```

`wails3 build` does this too. If a Go type and its TypeScript twin drift apart, `frontend/src/api/wails/check.ts` fails the type check and says where.

## Trying a build safely

Point a build at its own folder and keep it offline, so it doesn't touch your real data or connect to WhatsApp:

```sh
WHATSZORI_CONFIG_DIR=/tmp/wz-test WHATSZORI_NO_CONNECT=1 ./bin/WhatsZori
```

```powershell
$env:WHATSZORI_CONFIG_DIR = "$env:TEMP\wz-test"; $env:WHATSZORI_NO_CONNECT = "1"; .\bin\WhatsZori.exe
```

| Flag or variable | |
| --- | --- |
| `--safe-mode` | Start with plugins off |
| `--tray` | Start in the tray, without a window (what autostart uses) |
| `WHATSZORI_CONFIG_DIR` | Use another data folder. Only one instance runs per folder, so a test profile can run next to the real one. |
| `WHATSZORI_NO_CONNECT=1` | Never connect to WhatsApp: no QR code, no reconnecting |
| `WHATSZORI_WEBVIEW_DEBUG_PORT` | Windows: open the WebView2 DevTools protocol on this port, so Playwright can drive the real app with `chromium.connectOverCDP` |

WhatsZori starts in safe mode by itself when the previous start didn't get as far as showing the interface (it writes `boot.pending` at start and removes it a few seconds after the window is up).

## The data folder

`%AppData%\whatszori` on Windows, `~/Library/Application Support/whatszori` on macOS, `~/.config/whatszori` on Linux.

```
settings.json      settings, ghost mode, window state
session.db         whatsmeow's store: keys and this device. Deleting it logs this computer out.
whatszori.db       chats, messages, edit history, reactions, receipts, the media index
media/             attachments, named by the SHA-256 of their content
avatars/           profile pictures and group photos
accounts/<id>/     the same four for each extra WhatsApp number
themes/            the user's CSS themes
plugins/           plugin folders
stickers/          the user's stickers and sticker packs
sounds/            notification sounds, built-in and uploaded
whisper/           whisper.cpp and its model, for voice notes as text
```

Settings, themes, plugins, stickers and sounds are shared by all numbers.

## Tests

`go test ./internal/...` and the interface's `npm run test` need no network and no account. The Go tests build whatsmeow events from real protocol messages and check what ends up in the database.

What tests can't cover (logging in, a real history sync, calls) is in the [checklist for a real account](MANUAL_TEST.md).

## Releasing

```sh
node scripts/version.mjs set 1.5.0     # writes the version into every file that has a copy
```

Optionally write the release notes in `docs/releases/v1.5.0.md`, then commit and push to `main`. The `release` workflow sees that the version isn't released yet, runs the checks, builds Windows, macOS and Linux, and publishes the release with checksums. A push that doesn't change the version releases nothing.

GitHub sometimes has no macOS machine free. The run is then cancelled and nothing is published: push again (an empty commit is enough) to retry.
