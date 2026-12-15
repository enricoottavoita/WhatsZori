 <div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="frontend/public/logo-wordmark-dark.png">
  <img src="frontend/public/logo-wordmark.png" alt="WhatsZori" width="420">
</picture>

### YOUR WHATSAPP. YOUR RULES. YOUR DESKTOP.

**A free, open-source, ridiculously customizable desktop client for WhatsApp.**

Make it yours with custom themes, plugins, privacy controls, and a desktop experience that goes far beyond the default.

<p>
  <a href="LICENSE.md"><img alt="MIT License" src="https://img.shields.io/badge/FREE%20%26%20OPEN%20SOURCE-MIT-8b7cf6?style=for-the-badge"></a>
  <img alt="Go" src="https://img.shields.io/badge/GO-1.26-00ADD8?style=for-the-badge">
  <img alt="Wails v3" src="https://img.shields.io/badge/WAILS-V3-D52E2E?style=for-the-badge">
  <img alt="React 18" src="https://img.shields.io/badge/REACT-18-58C4DC?style=for-the-badge">
</p>

<p>
  <b>FREE FOREVER.</b> No subscriptions. No premium features. No artificial limitations.
</p>

<p>
  <a href="#features">Features</a> ·
  <a href="#screenshots">Screenshots</a> ·
  <a href="#getting-started">Get started</a> ·
  <a href="#make-it-yours">Customization</a> ·
  <a href="#privacy-and-safety">Privacy</a> ·
  <a href="#documentation">Documentation</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/chat-dark.png">
  <img src="docs/screenshots/chat-light.png" alt="WhatsZori desktop messaging interface" width="100%">
</picture>

</div>

---

## Not just another WhatsApp client.

WhatsZori takes the familiar WhatsApp experience and gives you something the official desktop app doesn't: **control.**

Keep deleted messages. Browse edit history. Customize practically every corner of the interface. Install plugins. Control your privacy down to individual chats.

And it all runs locally on your computer.

Built with **Go, Wails v3, and React**, powered by [whatsmeow](https://github.com/tulir/whatsmeow).

<p align="center">
  <img src="docs/media/demo.gif" alt="WhatsZori feature demonstration" width="100%">
  <br>
  <sub><a href="docs/media/demo.mp4">Watch the full demo (MP4)</a></sub>
</p>

## Features

### Your messages. Your history.

Never lose track of a conversation just because someone changed their mind.

- **Anti-delete:** Keep messages deleted for everyone, including who deleted them and when.
- **Edit history:** Access previous versions of edited messages.
- **Deleted & edited:** A dedicated timeline of deleted and edited messages across all chats.
- **View once:** Keep photos and videos, reopen them, and save them.
- **Saved statuses:** Preserve statuses, including deleted ones.

### Ghost mode. Your privacy, your rules.

Control how visible you are to others.

- Hide your online status and typing indicator.
- Control read receipts: always, never, or only when replying.
- Hide the blue microphone indicator when listening to voice messages.
- **Ghost chats:** Apply privacy settings to individual conversations.
- **Ghost statuses:** View statuses without appearing in the viewer list.

### A complete messaging experience.

All the essentials, with plenty of extras.

- Chats, groups, replies, reactions, edits, and deletes.
- Photos, videos, GIFs, documents, and video notes.
- Voice recording with real-time waveforms.
- Advanced search across all chats and within individual conversations.
- Polls with live results, voters, and your own vote.
- Forward messages to multiple chats.
- Multi-select messages to copy, forward, or delete.
- Create stickers from pictures and reuse stickers from conversations.
- Full emoji picker with search, categories, recents, and skin tones.
- Contact and group information, shared media, links, and documents.
- Scheduled messages.
- Export conversations to HTML, TXT, or JSON, including media.
- Native desktop notifications and a customizable notification system.
- System tray integration with unread badges.

### Built for desktop.

Not a website pretending to be an application.

- Native desktop shell powered by Wails v3.
- Keyboard shortcuts and command palette.
- System tray integration.
- Close to tray and keep receiving messages.
- Windows, Linux and macOS support.

## Screenshots

<!-- Keep the existing screenshot gallery here -->

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/search-light.png" alt="Search"><br><sub><b>Search</b> across conversations</sub></td>
    <td width="50%"><img src="docs/screenshots/deleted-edited-light.png" alt="Deleted and edited messages"><br><sub><b>Message history</b> and deleted messages</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/status-dark.png" alt="Statuses"><br><sub><b>Statuses</b> preserved locally</sub></td>
    <td><img src="docs/screenshots/status-ghost-ask-dark.png" alt="Ghost status prompt"><br><sub><b>Ghost statuses</b> with per-view confirmation</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/poll-dark.png" alt="Polls"><br><sub><b>Polls</b> with live results</sub></td>
    <td><img src="docs/screenshots/forward-light.png" alt="Forwarding"><br><sub><b>Multi-select</b> and forwarding</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/emoji-light.png" alt="Emoji picker"><br><sub><b>Emoji and stickers</b></sub></td>
    <td><img src="docs/screenshots/privacy-dark.png" alt="Privacy settings"><br><sub><b>Privacy controls</b></sub></td>
  </tr>
</table>

<details>
<summary><b>More themes</b></summary>
<br>
<table>
  <tr>
    <td width="33%"><img src="docs/screenshots/theme-classic-green-dark.png" alt="Classic Green"><br><sub><b>Classic Green</b></sub></td>
    <td width="33%"><img src="docs/screenshots/theme-adwaita-light.png" alt="Adwaita"><br><sub><b>Adwaita</b></sub></td>
    <td width="33%"><img src="docs/screenshots/theme-winui-dark.png" alt="WinUI"><br><sub><b>WinUI</b></sub></td>
  </tr>
</table>
</details>

## Make it yours.

This is where WhatsZori really stands out.

### Themes without limits.

Tired of interfaces that all look the same?

Create your own theme using plain CSS. Change colors, message bubbles, backgrounds, and more.

- Live theme reloading.
- Custom accent colors.
- Custom chat wallpapers.
- Modular theme folders.
- Enable and disable individual theme modules.
- Community-made themes.

Your desktop should look the way **you** want it to.

```css
:root {
  --wz-accent: #8b7cf6;
  --wz-bubble-out: #292342;
}

[data-theme='dark'] {
  --wz-accent: #a99aff;
  --wz-bubble-out: #382e58;
}
```

### Plugins. Extend everything.

Want functionality that doesn't exist yet? Build it.

WhatsZori supports JavaScript ES module plugins that can add:

- Custom buttons and menu items.
- Side panels and entire screens.
- Commands and keyboard shortcuts.
- Plugin-specific settings.
- Photo editor tools.
- Event listeners for application activity.

Plugins use an explicit permission system, network allowlists, sandboxing, and signed releases.

Build plugins in TypeScript with the [WhatsZori Plugin SDK](https://github.com/whatszori/plugin-sdk).

See [THEMING.md](docs/THEMING.md) and [PLUGINS.md](docs/PLUGINS.md) for details.

## Free. Open source. Yours.

WhatsZori is released under the **MIT License**.

- No subscriptions.
- No premium tiers.
- No paid themes.
- No locked features.
- No artificial feature restrictions.

You can inspect the source, modify it, build it, and contribute to its development.

**The project is free because it should be.**

## Privacy and safety

WhatsZori is designed around local-first storage.

- Messages, media, and settings are stored on your computer.
- No WhatsZori account.
- No WhatsZori cloud server.
- No telemetry.
- Optional application lock and encrypted databases.
- Logs avoid message content, full phone numbers, and encryption keys.

WhatsZori is designed for personal use. It does not include bulk messaging, broadcasting, or autonomous message sending.

> [!WARNING]
> WhatsZori is an unofficial third-party client and is not affiliated with WhatsApp or Meta. Third-party clients may violate WhatsApp's Terms of Service and could result in account restrictions. Use at your own risk.

## Getting started

### Download

Visit [**GitHub Releases**](https://github.com/whatszori/WhatsZori/releases) for available builds.

If no release is available yet, build from source.

On macOS, open the `.dmg` and drag WhatsZori into Applications. The app isn't notarized by Apple,
so the first launch is blocked: open **System Settings → Privacy & Security** and click
**Open Anyway** (or run `xattr -dr com.apple.quarantine /Applications/WhatsZori.app`). This is
needed once; in-app updates don't ask again.

After launching, link your account using:

**WhatsApp → Settings → Linked devices → Link a device**

Scan the QR code or use a pairing code.

### Build from source

Requirements:

- [Go 1.26+](https://go.dev/dl/)
- [Node.js 22+](https://nodejs.org/)
- [Wails v3 CLI](https://v3.wails.io/)

Install Wails:

```sh
go install github.com/wailsapp/wails/v3/cmd/wails3@latest
```

On Linux, install GTK 4 and WebKitGTK 6. For Debian/Ubuntu:

```sh
sudo apt install libgtk-4-dev libwebkitgtk-6.0-dev build-essential pkg-config
```

Clone and build:

```sh
git clone https://github.com/whatszori/WhatsZori.git
cd WhatsZori
wails3 build
```

The executable will be available in `bin/`. On macOS, `wails3 task darwin:package:dmg` builds
`bin/WhatsZori.app` (Apple silicon + Intel) and `bin/WhatsZori.dmg`.

Useful commands:

| Command | Description |
|---|---|
| `wails3 dev` | Development mode with hot reload |
| `wails3 task check` | Tests, linting, typechecking, and validation |
| `cd frontend && npm run dev` | Run the frontend with demo data |

### Where is my data?

Everything is stored locally.

| Platform | Configuration directory |
|---|---|
| Windows | `%AppData%\whatszori` |
| Linux | `~/.config/whatszori` |
| macOS | `~/Library/Application Support/whatszori` |

Your configuration directory contains the session, SQLite database, media, themes, plugins, and stickers.

Set `WHATSZORI_CONFIG_DIR` to use a different directory.

If a plugin or theme prevents startup, launch with:

```sh
WhatsZori --safe-mode
```

## Documentation

| Document | Description |
|---|---|
| [STATUS.md](docs/STATUS.md) | Current implementation status |
| [DECISIONS.md](docs/DECISIONS.md) | Architectural decisions |
| [BACKEND.md](docs/BACKEND.md) | Backend architecture and storage |
| [WAILS.md](docs/WAILS.md) | Desktop shell and platform builds |
| [THEMING.md](docs/THEMING.md) | Theme variables and styling |
| [PLUGINS.md](docs/PLUGINS.md) | Plugin API and extension points |
| [MANUAL_TEST.md](docs/MANUAL_TEST.md) | Manual testing checklist |

## Contributing

WhatsZori is an open-source project, and contributions are welcome.

Found a bug? Have an idea? Want to create a theme or plugin?

- Open an [Issue](https://github.com/whatszori/WhatsZori/issues).
- Submit a [Pull Request](https://github.com/whatszori/WhatsZori/pulls).
- Read [CONTRIBUTING.md](CONTRIBUTING.md).
- Report security vulnerabilities privately through [SECURITY.md](SECURITY.md).

Whether you're a developer, designer, or just someone with a good idea, you're welcome here.

## License

WhatsZori is licensed under the [MIT License](LICENSE.md).

Built with:

- [whatsmeow](https://github.com/tulir/whatsmeow) (MPL-2.0)
- [Wails](https://github.com/wailsapp/wails) (MIT)
- [emojibase](https://github.com/milesj/emojibase) (MIT)
- [nativewebp](https://github.com/HugoSmits86/nativewebp) (MIT)

---

<div align="center">

**MAKE WHATSAPP YOURS.**

Made with care by [@obzori](https://github.com/obzori).

</div>