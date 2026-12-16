# How the code is laid out

A map for when you want to change something and need to know where it lives. Why things are the way they are is in [DECISIONS.md](DECISIONS.md).

## Two halves

```
main.go, internal/    Go: WhatsApp, storage, privacy, the desktop shell
frontend/             React + TypeScript: everything you see
```

[Wails](https://v3.wails.io) runs the interface in the system's web view (WebView2, WKWebView, WebKitGTK) and connects it to Go two ways:

- **Services:** Go methods the interface calls as async functions, such as `Messages.SendText` or `Chats.SetPinned`. They live in `internal/services`.
- **Events:** Go pushes changes to the interface: a new message, a receipt, a chat update.

The interface reaches Go only through one TypeScript interface, `Backend` (`frontend/src/api/backend.ts`). There are two implementations: `WailsBackend` in the app, and `MockBackend` with made-up chats for `npm run dev` in a browser.

## Go packages

| Package | |
| --- | --- |
| `app` | The desktop shell: windows, tray, notifications window, chat windows, taskbar badge |
| `accounts` | Several WhatsApp numbers side by side, each a `core.Core` of its own |
| `core` | One account: wires everything below together, starts and stops it |
| `wa` | The whatsmeow wrapper: connecting, logging in, sending |
| `ingest` | Turns whatsmeow events into database rows, then into interface events |
| `privacy` | The only way out for presence, typing, read receipts and status views |
| `antispam` | The rate limits in front of every send |
| `store`, `store/repo` | Opening the database, migrations, and the queries |
| `media`, `avatar`, `sticker`, `uploads` | Attachments, profile pictures, stickers and packs, files being sent |
| `notify`, `sounds` | Notifications (WhatsZori's own window, or the system's) and their sounds |
| `transcribe`, `voice` | Voice notes to text with whisper.cpp, and recording |
| `export`, `backup` | Chat export (HTML, JSON, TXT) and the one-file backup |
| `security` | App lock and the encrypted database |
| `plugins`, `market`, `themes` | Plugins, the marketplace, CSS themes from the data folder |
| `update`, `news`, `linkpreview` | The only connections besides WhatsApp: see [what leaves your computer](https://whatszori.obzori.dev/docs/network/) |
| `services` | Everything the interface can call |
| `domain`, `events` | The data the interface sees, and the event names |
| `assets` | Serves `/wz-media/`, `/wz-avatar/`, `/wz-themes/`, `/wz-plugins/` to the web view |
| `config`, `settings`, `boot` | The data folder, `settings.json`, safe mode |
| `redact` | Keeps phone numbers and message text out of logs |

`wa` doesn't import `ingest`, `privacy` or `antispam`: it gets them as small interfaces, which keeps the import graph free of cycles.

## A message coming in

```
WhatsApp → whatsmeow → wa.Manager → ingest → SQLite (one transaction)
                                              └→ after commit → events (batched) → interface stores
```

1. whatsmeow decrypts a message and hands it over.
2. `ingest` works out the real sender (WhatsApp has two kinds of ids for a person, phone number and LID), opens wrappers such as view-once or spoilers, and writes everything in one transaction.
3. whatsmeow acknowledges the message to the server only after that write succeeded. If it failed, the server delivers it again.
4. Events go out after the commit, batched every 50 ms: a history sync with thousands of messages becomes a few dozen updates.
5. `frontend/src/stores/bind-events.ts` puts them into the zustand stores.

Deleting for everyone is just another incoming event: `ingest` marks the row as deleted instead of removing it, and edits add a row to `message_edits`.

## A message going out

```
interface → Messages.SendText → connected? → antispam → privacy gate
                              → stored as "pending", shown at once
                              → sent in the background → sent / failed
```

Delivered and read arrive later as receipts and move the ticks. Edits, deletes and reactions are applied locally through the same `ingest` code an incoming one uses, because WhatsApp doesn't echo them back.

## The privacy gate

Presence, typing, read and played receipts and status views are sent only by `internal/privacy`, which applies ghost mode in one place, so no feature can forget to. A test parses every Go file and fails if anything else calls those whatsmeow methods.

## Storage

Each account has two SQLite files:

- **`session.db`** belongs to whatsmeow: keys, this device, LID mappings, names from the phone's address book. WhatsZori never changes its schema.
- **`whatszori.db`** is WhatsZori's own: WAL mode, foreign keys on. The schema is the numbered files in `internal/store/migrations`, applied in order.

| Table | |
| --- | --- |
| `chats` | One row per chat: name, pinned, archived, muted, hidden, unread, sound |
| `contacts`, `group_participants` | Names, push names, LID links; group members and admins |
| `messages` | Body, kind, quote, status, the deleted and edited columns, and the original protocol message (`raw`), so old messages can be read again when parsing improves |
| `message_edits` | Every version of an edited message; version 0 is the original |
| `media` | What's needed to download an attachment later, and where it's stored |
| `reactions`, `receipts`, `poll_votes` | Per person |
| `messages_fts` | The full-text search index, kept in step by triggers |
| `status_seen`, `scheduled`, `transcripts`, `calls` | What they say |
| `chat_lists`, `chat_list_members`, `group_events` | Your own lists; membership history |
| `backfills` | One-time repairs run in Go, each recorded so it runs once |
| `extensions`, `plugin_settings`, `plugin_storage` | Plugins |

Settings aren't in SQLite. They're in `settings.json`, shared by all accounts.

## Events

Event names live in `internal/events/events.go` and `frontend/src/api/events.ts`; a Go test fails if the two lists differ. Payloads are Go structs in `internal/domain` and TypeScript types in `frontend/src/api/types.ts`; `frontend/src/api/wails/check.ts` fails the type check if their fields drift apart.

The main ones (the full list is in `events.go`):

| Event | |
| --- | --- |
| `auth:qr`, `auth:state`, `auth:error` | Logging in |
| `conn:state` | Connected, connecting, reconnecting, offline |
| `msg:batch` | New or changed messages |
| `msg:status` | Pending, sent, delivered, read, failed |
| `msg:edited`, `msg:deleted`, `msg:reaction` | What they say |
| `chat:update`, `chat:removed`, `chat:typing` | A chat changed, merged into another, someone typing |
| `presence`, `avatar:changed` | Online and last seen; a new profile picture |
| `status:update`, `call:update` | A status posted or deleted; a call ringing or ended |
| `sync:progress` | History sync percentage |
| `toast` | Something the user should know: a send failed, logged out from the phone |

## The interface

| Folder | |
| --- | --- |
| `src/api` | `Backend`, the Wails implementation and the mock |
| `src/stores` | State, in zustand stores: chats, messages, settings, sounds |
| `src/features` | Screens and their parts: chat list, conversation, composer, settings, statuses |
| `src/ui` | Small shared components: buttons, menus, dialogs, toggles |
| `src/theme`, `src/themes` | Design tokens, the theme manager, the built-in themes |
| `src/plugin-core` | Slots, the plugin loader and the context plugins get |
| `src/i18n` | Translations; `scripts/i18n-extract.cjs` collects the strings |

Styles are plain CSS on `--wz-*` variables, with stable `wz-` class names that themes rely on. See [THEMING.md](THEMING.md).
