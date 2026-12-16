<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="frontend/public/logo-wordmark-dark.png">
  <img src="frontend/public/logo-wordmark.png" alt="WhatsZori" width="360">
</picture>

A desktop WhatsApp client for Windows, macOS and Linux that keeps deleted messages,<br>
lets you read without being seen, and looks the way you want.

[![Latest release](https://img.shields.io/github/v/release/whatszori/WhatsZori?label=release&color=8b7cf6)](https://github.com/whatszori/WhatsZori/releases/latest)
[![MIT License](https://img.shields.io/badge/license-MIT-8b7cf6)](LICENSE.md)

[**Download**](https://github.com/whatszori/WhatsZori/releases/latest) ·
[Website](https://whatszori.obzori.dev) ·
[User guide](https://whatszori.obzori.dev/guide/) ·
[Developer docs](docs/README.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/chat-dark.png">
  <img src="docs/screenshots/chat-light.png" alt="WhatsZori with a chat open" width="100%">
</picture>

</div>

WhatsZori links to your phone the way WhatsApp Web does, but it's a desktop app with your history on your own disk. It's free, open source, and has no account, server or telemetry of its own.

> [!WARNING]
> WhatsZori is unofficial and not affiliated with WhatsApp or Meta. WhatsApp's terms don't allow third-party clients, so using one can get an account restricted. WhatsZori can't send in bulk or auto-reply, and it rate-limits what you send, but the risk isn't zero. If you can, try it with a second number first.

## Download

| System | File |
| --- | --- |
| Windows 10 and 11 | `WhatsZori-<version>-windows-x64.exe`. Runs as is, no installer. |
| macOS (Apple Silicon and Intel) | `WhatsZori-<version>-macos-universal.dmg` |
| Linux | `WhatsZori-<version>-linux-x64.tar.gz`. Needs GTK 4 and WebKitGTK 6. |

All files are on the [releases page](https://github.com/whatszori/WhatsZori/releases/latest). Then, on your phone: **WhatsApp → Settings → Linked devices → Link a device**, and scan the QR code (or use the code from *Link with phone number*).

<details>
<summary>The first launch shows a warning</summary>

- **Windows:** the build isn't signed, so SmartScreen may warn. Choose *More info → Run anyway*.
- **macOS:** the app isn't notarized by Apple. Open *System Settings → Privacy & Security* and click *Open Anyway*, or run `xattr -dr com.apple.quarantine /Applications/WhatsZori.app`. Needed once; updates don't ask again.
- **Linux:** install the libraries first: `sudo apt install libgtk-4-1 libwebkitgtk-6.0-4` on Ubuntu 24.04, `sudo pacman -S gtk4 webkitgtk-6.0` on Arch.

</details>

## What it does

**Nothing disappears**
- Messages deleted for everyone stay, marked with who deleted them and when
- Every version of an edited message, and a *Deleted & edited* screen across all chats
- View-once photos and videos are kept and can be saved
- Statuses are kept, deleted ones too

**Ghost mode**
- Hide your online status and typing
- Read receipts always, never, or only when you reply
- Listen to voice notes without the blue microphone
- Watch statuses without appearing in the viewer list
- All of it per number, and per chat if you want

**Everyday use**
- Several WhatsApp numbers in one window, all connected at once
- Photos, videos, voice and video notes, documents, polls, events, stickers, spoilers
- Voice notes turned into text on your computer ([whisper.cpp](https://github.com/ggml-org/whisper.cpp)); the audio never leaves it
- Search across all chats, scheduled messages, quick replies, export to HTML, TXT or JSON
- Hidden chats behind a password, any chat in its own window
- Notification sounds of your own, per chat
- App lock, an encrypted database, and a backup in one file
- Tray, autostart, keyboard shortcuts, eight interface languages

**Make it yours**
- Built-in themes, a theme editor with gradients, and themes as plain CSS files that reload as you save
- Plugins in JavaScript or TypeScript ([SDK](https://github.com/whatszori/plugin-sdk)), with permissions you approve and a network allowlist

<details>
<summary><b>Screenshots</b></summary>
<br>
<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/deleted-edited-light.png" alt="Deleted and edited messages"><br><sub>Deleted and edited messages</sub></td>
    <td width="50%"><img src="docs/screenshots/privacy-dark.png" alt="Privacy settings"><br><sub>Ghost mode settings</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/status-ghost-ask-dark.png" alt="Viewing a status in ghost mode"><br><sub>Viewing a status unseen</sub></td>
    <td><img src="docs/screenshots/search-light.png" alt="Search"><br><sub>Search across chats</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/poll-dark.png" alt="A poll"><br><sub>Polls</sub></td>
    <td><img src="docs/screenshots/forward-light.png" alt="Forwarding"><br><sub>Selecting and forwarding</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/theme-classic-green-dark.png" alt="Classic Green theme"><br><sub>Classic Green theme</sub></td>
    <td><img src="docs/screenshots/theme-winui-dark.png" alt="WinUI theme"><br><sub>WinUI theme</sub></td>
  </tr>
</table>
</details>

## Your data

Everything stays on your computer, in one folder:

| System | Folder |
| --- | --- |
| Windows | `%AppData%\whatszori` |
| macOS | `~/Library/Application Support/whatszori` |
| Linux | `~/.config/whatszori` |

Besides WhatsApp, it checks GitHub for updates, makes previews of links you send, and downloads what you turn on (the voice-to-text model, plugins). Each can be switched off. [What leaves your computer](https://whatszori.obzori.dev/docs/network/) lists every connection. Logs never contain message text, full phone numbers or keys.

If a plugin breaks the start, run `WhatsZori --safe-mode` to start with plugins off. WhatsZori also does this by itself after a start that crashed.

## Building from source

You need Go 1.26, Node.js 24 and the Wails CLI (`go install github.com/wailsapp/wails/v3/cmd/wails3@v3.1.0`). On Linux, also `libgtk-4-dev libwebkitgtk-6.0-dev build-essential pkg-config`.

```sh
git clone https://github.com/whatszori/WhatsZori.git
cd WhatsZori
wails3 build        # the app ends up in bin/
```

`wails3 dev` runs it with hot reload, and `cd frontend && npm run dev` runs only the interface in a browser with made-up chats. More in [docs/building.md](docs/building.md).

## Contributing

Bug reports, ideas, themes and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md) and [how the code is laid out](docs/architecture.md). Report security problems privately, as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE.md). Built on [whatsmeow](https://github.com/tulir/whatsmeow) (MPL-2.0), [Wails](https://github.com/wailsapp/wails) (MIT), [emojibase](https://github.com/milesj/emojibase) (MIT) and [nativewebp](https://github.com/HugoSmits86/nativewebp) (MIT).
