import type { FontChoice } from '../theme/fonts';
import type { WzEvents } from './events';
import type { ThemeManifest } from '../themes/types';

export type JID = string;
// local primary key from our own store; WA message ids aren't unique across chats
export type MessagePK = string;

export type AuthState = 'logged-out' | 'qr' | 'pairing' | 'logging-in' | 'logged-in';

export interface Me {
  jid: JID;
  name: string;
  phone: string;
}

// what other people see about you; separate from Me, which is just the account identity
export interface Profile {
  name: string;
  about: string;
  phone: string;
}

export interface GroupMember {
  jid: JID;
  name: string;
  phone: string;
  isMe: boolean;
  isAdmin: boolean;
  // the group's creator: can't be demoted or removed
  isOwner?: boolean;
}

// what a group's admins control, read live from WhatsApp when its info opens
export interface GroupSettings {
  // only admins send messages
  announce: boolean;
  // only admins edit the name, photo and description
  locked: boolean;
  // new members need an admin's approval
  joinApproval: boolean;
  // only admins add members
  adminsAdd: boolean;
  // only admins share recent messages with people they add; missing when WhatsApp didn't say
  adminsShareHistory?: boolean;
  isAdmin: boolean;
  isOwner: boolean;
  // people asking to join (admins only)
  requests: number;
}

// Settings → Storage
export type StorageKind = 'photos' | 'videos' | 'audio' | 'documents' | 'stickers' | 'sounds';

export interface ChatStorage {
  jid: JID;
  name: string;
  isGroup: boolean;
  bytes: number;
  files: number;
  kinds: Partial<Record<StorageKind, number>>;
}

export interface StorageUsage {
  // downloaded files, each counted once
  media: number;
  kinds: Partial<Record<StorageKind, number>>;
  database: number;
  avatars: number;
  // sounds the user added (kept unless cleared by name)
  sounds: number;
  // the chats with the most, biggest first
  chats: ChatStorage[];
}

// a new group, and who WhatsApp didn't let us add to it
export interface CreatedGroup {
  chat: Chat;
  failed?: AddResult[];
}

export type GroupSettingKey =
  'announce' | 'locked' | 'approval' | 'adminsAdd' | 'adminsShareHistory';

// a notification sound: one of WhatsZori's, or a copy of the user's
export interface SoundInfo {
  id: string;
  name: string;
  builtin: boolean;
  size: number;
  // ms
  duration: number;
  added?: number;
}

export interface SoundLibrary {
  sounds: SoundInfo[];
  // sticker content hash -> the sound the user gave it
  stickers: Record<string, string>;
}

// starting with the system, and the desktop shortcut
export interface StartupState {
  supported: boolean;
  enabled: boolean;
  // starts in the tray, without the window
  tray: boolean;
  shortcutSupported: boolean;
  shortcutExists: boolean;
}

export interface JoinRequest {
  jid: JID;
  name: string;
  phone: string;
  at: number;
}

// one person from "Add members": added, or why not ('privacy': their settings don't allow it,
// an invite link works instead)
export interface AddResult {
  jid: JID;
  name: string;
  added: boolean;
  reason?: 'privacy' | 'not-on-whatsapp' | 'already' | 'error';
}

export type CallState = 'ringing' | 'missed' | 'declined' | 'answered' | 'ended';

// an incoming call: WhatsZori can't answer it, only decline it, and keeps a log
export interface Call {
  id: string;
  // the caller, or the group for a group call
  chatJid: JID;
  chatName: string;
  fromJid: JID;
  fromName: string;
  video: boolean;
  group: boolean;
  at: number;
  endedAt?: number;
  state: CallState;
  seen: boolean;
}

export interface MediaRef {
  pk: MessagePK;
  kind: MessageKind;
  width?: number;
  height?: number;
  duration?: number;
}

export interface ChatInfo {
  jid: JID;
  // 1:1: the contact's "about" line; group: the description (empty = none)
  about: string;
  phone?: string;
  members?: GroupMember[];
  createdAt?: number;
  createdBy?: string;
  mediaCount: number;
  docCount: number;
  linkCount: number;
  recentMedia: MediaRef[];
  // what anti-delete and edit history have kept locally for this chat
  deletedKept: number;
  edited: number;
  // 1:1: we blocked them
  blocked?: boolean;
  // a contact opened from a group, with no chat of our own yet
  noChat?: boolean;
  name: string;
  // groups, when WhatsApp could be asked
  group?: GroupSettings;
}

// a custom chat list (local to WhatsZori)
export interface ChatList {
  id: number;
  name: string;
  position: number;
}

export type GroupEventKind = 'add' | 'remove' | 'leave' | 'join' | 'promote' | 'demote' | 'create';

export interface GroupEvent {
  at: number;
  kind: GroupEventKind;
  actorJid: JID;
  actorName: string;
  targetJid: JID;
  targetName: string;
}

export type ExportMedia = 'photo' | 'video' | 'voice' | 'round' | 'sticker' | 'gif' | 'file';
export type ExportFormat = 'html' | 'json' | 'txt';

export interface ExportOptions {
  jid: JID;
  media: ExportMedia[];
  // per file, 0 = no limit
  maxBytes: number;
  format: ExportFormat;
  // ms, 0 = open-ended
  from: number;
  to: number;
}

export interface ExportProgress {
  jid: JID;
  done: number;
  total: number;
  phase: 'collecting' | 'media' | 'writing' | 'done' | 'failed' | 'cancelled';
}

export type SharedKind = 'media' | 'docs' | 'links' | 'audio';

export interface AuthStatus {
  state: AuthState;
  me: Me | null;
}

export interface QRPayload {
  code: string;
  // ms until WA rotates the code
  expiresIn: number;
}

export type ConnState = 'connected' | 'connecting' | 'reconnecting' | 'offline';

// a file waiting in the attachment preview; the bytes stay in the backend, the page has a token
export interface Attachment {
  token: string;
  name: string;
  size: number;
  mime: string;
  // what the preview shows
  kind: 'image' | 'video' | 'file';
}

export type MessageKind =
  | 'text'
  | 'image'
  | 'video'
  | 'document'
  | 'voice'
  | 'sticker'
  | 'poll'
  | 'location'
  | 'contact'
  | 'event';

// a shared contact (one vCard)
export interface ContactCard {
  name: string;
  org?: string;
  phones: ContactPhone[];
  emails: string[];
}

export interface ContactPhone {
  number: string;
  // home, cell, work, ...
  label?: string;
  // set when the phone said the number is on WhatsApp
  waid?: string;
  jid?: JID;
}

// an event; times in ms, end 0/absent = no end time
export interface EventInfo {
  name: string;
  description?: string;
  start: number;
  end?: number;
  place?: string;
  lat?: number;
  lon?: number;
  joinLink?: string;
  canceled: boolean;
  // a scheduled call rather than a meeting
  call: boolean;
  // the cover picture (data: URL)
  cover?: string;
}

// a business message's parts around the text, and what can be tapped
export interface BusinessInfo {
  header?: string;
  subtitle?: string;
  footer?: string;
  // a header picture that isn't downloadable media (data: URL)
  thumb?: string;
  buttons: BizButton[];
  // what the "list" button opens
  list?: BizList;
  // a carousel's cards
  cards?: BizCard[];
}

export interface BizButton {
  // other = a flow the app can't run (payments, forms, ...)
  kind: 'reply' | 'url' | 'call' | 'copy' | 'list' | 'other' | (string & {});
  text: string;
  id?: string;
  url?: string;
  phone?: string;
  code?: string;
  name?: string;
}

export interface BizList {
  button: string;
  title?: string;
  sections: BizSection[];
}

export interface BizSection {
  title?: string;
  rows: BizRow[];
}

export interface BizRow {
  id: string;
  title: string;
  description?: string;
}

export interface BizCard {
  header?: string;
  body?: string;
  footer?: string;
  thumb?: string;
  buttons: BizButton[];
}

// a message waiting to be sent at a set time
export interface ScheduledMessage {
  id: string;
  chatJid: JID;
  text: string;
  // ms
  sendAt: number;
  replyToPk?: MessagePK;
  // why it hasn't gone out (yet): offline, refused, missed
  error?: string;
}

// one WhatsApp account in WhatsZori (there can be several)
export interface Account {
  id: string;
  // what the user called it; empty: its name or number
  label?: string;
  name?: string;
  phone?: string;
  jid?: JID;
  state: AuthState;
  conn: ConnState;
  // the one the window shows
  active: boolean;
  // chats with unread messages (not muted or archived)
  unread: number;
}

// what the update check found
export interface UpdateInfo {
  current: string;
  latest: string;
  available: boolean;
  // the release notes (Markdown) and page
  notes: string;
  url: string;
  size: number;
  // it can replace this program in place (else: the release page)
  canInstall: boolean;
  checkedAt: number;
}

export interface UpdateProgress {
  done: number;
  total: number;
  phase: 'downloading' | 'restarting' | 'failed';
  error?: string;
}

// a message from the WhatsZori contact
export interface NewsItem {
  id: string;
  at: number;
  kind: 'changelog' | 'security' | 'tips' | (string & {});
  title?: string;
  // WhatsApp formatting
  text: string;
  link?: string;
}

// a pin to send
export interface LocationDraft {
  lat: number;
  lon: number;
  name: string;
  address: string;
}

// an event to send; times in ms, end 0 = no end time
export interface EventDraft {
  name: string;
  description: string;
  start: number;
  end: number;
  place: string;
  joinLink: string;
}

// a pin or a live location
export interface LocationInfo {
  lat: number;
  lon: number;
  name?: string;
  address?: string;
  url?: string;
  live: boolean;
  // metres, 0 = unknown
  accuracy?: number;
  // live: metres per second, degrees from north, the update count, when it last moved (ms)
  speed?: number;
  heading?: number;
  sequence?: number;
  updatedAt?: number;
  // the map picture the sender's phone made (data: URL)
  thumb?: string;
}

export interface PollOption {
  name: string;
  votes: number;
  mine: boolean;
  // display names, "You" for us
  voters: string[];
}

export interface PollInfo {
  name: string;
  options: PollOption[];
  // how many one person may pick; 0 = any number
  selectable: number;
  totalVoters: number;
}

export interface MessagePreview {
  pk: MessagePK;
  fromMe: boolean;
  senderName: string;
  kind: MessageKind;
  text: string;
  deleted: boolean;
  status?: MessageStatus;
}

export interface Chat {
  jid: JID;
  name: string;
  isGroup: boolean;
  memberCount?: number;
  pinned: boolean;
  archived: boolean;
  muted: boolean;
  unread: number;
  lastMessage: MessagePreview | null;
  lastActivity: number;
  // only in WhatsZori, not synced with the phone
  favorite?: boolean;
  lists?: number[];
  // 1:1 only; null = hidden by their privacy settings
  lastSeen?: number | null;
  online?: boolean;
  // disappearing messages timer in seconds, 0/absent = off (WhatsZori keeps the messages)
  disappearing?: number;
  // a community: the parent of its groups, not a chat of its own
  isCommunity?: boolean;
  // a group in a community, and whether it's the announcements group
  community?: CommunityRef;
  isAnnounce?: boolean;
  // WhatsApp's own account ("+0"), shown with a tick
  official?: boolean;
  // a channel (one-way broadcasts)
  channel?: ChannelInfo;
  // a group where only admins may send, and we aren't one
  adminsOnly?: boolean;
  // hidden chats: listed only after their password
  hidden?: boolean;
  // its own notification sound (a sound id); missing: the default one
  sound?: string;
}

export interface CommunityRef {
  jid: JID;
  name: string;
}

export interface ChannelInfo {
  followers: number;
  verified: boolean;
  // subscriber, admin, owner, guest; empty = not followed (anymore)
  role?: string;
}

// a group of a community, joined or not
export interface CommunityGroup {
  jid: JID;
  name: string;
  isAnnounce: boolean;
  joined: boolean;
}

export type MessageStatus = 'pending' | 'sent' | 'delivered' | 'read' | 'failed';

export interface MediaInfo {
  width?: number;
  height?: number;
  fileName?: string;
  size?: number;
  mime?: string;
  // seconds, for voice / video
  duration?: number;
  // 0..1 amplitudes, voice only
  waveform?: number[];
  caption?: string;
  // video note ("кружок"): a circle that plays inline
  round?: boolean;
  // a GIF: plays muted on a loop
  gif?: boolean;
  // nothing to download: WhatsApp only gave the phone the keys (view once, mostly)
  unavailable?: boolean;
  // removed in Settings → Storage; it comes back from WhatsApp when opened, while it's there
  cleared?: boolean;
  // a voice note turned into text on this computer
  transcript?: string;
  // an audio sticker: it has a sound of its own (media.soundUrl)
  sound?: boolean;
  // a sticker's content hash, to give it a sound of the user's choice
  stickerKey?: string;
}

// a person mentioned in a message: the text has "@" + token where the app shows "@" + name
export interface Mention {
  jid: JID;
  token: string;
  // empty when nobody knows who it is
  name: string;
}

// who got a message of ours, and who read it
export interface MessageReceipts {
  people: ReceiptPerson[];
}

export interface ReceiptPerson {
  jid: JID;
  name: string;
  // ms; 0 = not yet (all zero: still waiting)
  deliveredAt: number;
  readAt: number;
  // a voice or video note was played
  playedAt: number;
}

export interface ReplyRef {
  pk: MessagePK;
  senderName: string;
  fromMe: boolean;
  kind: MessageKind;
  text: string;
}

export interface Reaction {
  emoji: string;
  count: number;
  mine: boolean;
}

export interface DeletedInfo {
  byJid: JID;
  byName: string;
  at: number;
}

// the card under a link: the page's title, description and a small picture (a data: URL)
export interface LinkPreview {
  url: string;
  title: string;
  description?: string;
  image?: string;
}

export interface Message {
  pk: MessagePK;
  id: string;
  chatJid: JID;
  senderJid: JID;
  senderName: string;
  fromMe: boolean;
  timestamp: number;
  kind: MessageKind;
  text: string;
  media?: MediaInfo;
  // the card under a link in the text
  link?: LinkPreview;
  replyTo?: ReplyRef;
  status?: MessageStatus;
  editedAt?: number;
  editCount?: number;
  deleted?: DeletedInfo;
  // revoke arrived before (or without) the original
  contentUnknown?: boolean;
  // forwarding score: 0/absent not forwarded, 5+ "forwarded many times"
  forwarded?: number;
  poll?: PollInfo;
  // "view once" media; WhatsZori keeps it anyway
  viewOnce?: boolean;
  // sent behind a spoiler: blurred until tapped
  spoiler?: boolean;
  reactions: Reaction[];
  // people mentioned in the text
  mentions?: Mention[];
  // a pin or a live location
  location?: LocationInfo;
  // sent as a disappearing message (kept here anyway)
  disappearing?: boolean;
  // a channel post: how many saw it
  views?: number;
  // shared contacts
  contacts?: ContactCard[];
  event?: EventInfo;
  // a shared sticker pack
  stickerPack?: StickerPackInfo;
  // buttons, lists and the like from business accounts
  business?: BusinessInfo;
}

export type ChangeKind = '' | 'deleted' | 'edited';

// one entry of the "Deleted & edited" feed
export interface ChangeItem {
  chatJid: JID;
  chatName: string;
  message: Message;
  change: 'deleted' | 'edited';
  at: number;
}

export interface ChangePage {
  items: ChangeItem[];
  hasMore: boolean;
}

export interface EditVersion {
  text: string;
  at: number;
}

export interface MessagePage {
  messages: Message[];
  hasMore: boolean;
}

export interface SearchHit {
  chatJid: JID;
  chatName: string;
  message: Message;
}

export type ReadReceiptMode = 'always' | 'never' | 'on-reply';

export interface GhostSettings {
  hideOnline: boolean;
  hideTyping: boolean;
  readReceipts: ReadReceiptMode;
  // don't send "played" when listening to a voice note
  hidePlayed: boolean;
  // view statuses without telling the poster; when off, WhatsZori asks each time
  statusGhost: boolean;
  // chats in full ghost mode: no read or played receipts, no typing
  ghostChats: JID[];
}

// a plugin folder in <config>/plugins
export interface PluginInfo {
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  homepage?: string;
  // the module to load, relative to the plugin folder
  main: string;
  // the icon's file in the plugin folder
  icon?: string;
  apiVersion: number;
  // runs in an isolated frame with a declarative UI
  sandbox: boolean;
  // what it asks for (a v1 plugin: what the first API gave every plugin)
  permissions: string[];
  network: string[];
  settings: PluginSettingField[];
  signature: PluginSignature;
  enabled: boolean;
  // asks for something not allowed yet; doesn't run until the user says yes
  needsApproval: boolean;
  newPermissions: string[];
  newNetwork: string[];
  keyChanged: boolean;
  // why it can't load (bad manifest, missing file, broken signature)
  error?: string;
}

export interface PluginSettingField {
  key: string;
  type: 'text' | 'password' | 'textarea' | 'toggle' | 'select' | 'number' | (string & {});
  label: string;
  description?: string;
  placeholder?: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- whatever the manifest says
  default?: any;
  options?: { value: string; label: string }[];
  min?: number;
  max?: number;
}

export interface PluginSignature {
  state: 'unsigned' | 'signed' | 'invalid' | (string & {});
  // short fingerprint of the signing key
  key?: string;
  publisher?: string;
  reason?: string;
}

export interface MarketFile {
  path: string;
  size: number;
  sha256: string;
}

// a plugin or theme in the marketplace
export interface MarketItem {
  kind: 'plugin' | 'theme' | (string & {});
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  homepage?: string;
  repo?: string;
  tags: string[];
  minAppVersion?: string;
  icon?: string;
  screenshots: string[];
  apiVersion?: number;
  sandbox?: boolean;
  permissions: string[];
  network: string[];
  // fingerprint of the plugin's signing key
  key?: string;
  dir: string;
  files: MarketFile[];
  updated?: string;
}

export interface MarketEntry {
  item: MarketItem;
  // the installed version, '' when it isn't installed
  installed: string;
  update: boolean;
  // a publisher WhatsZori vouches for; '' for everyone else
  publisher: string;
}

export interface PluginFetchRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  // base64
  body: string;
  timeoutMs: number;
}

export interface PluginFetchResponse {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  // base64
  body: string;
  url: string;
}

// a theme folder from <config>/themes, the same shape as the built-in themes
export interface UserThemePackage {
  manifest: ThemeManifest;
  // module file -> css, relative url()s already pointing into the folder
  css: Record<string, string>;
  // why it can't be used
  error?: string;
}

// a sticker in the picker: a file of the user's own, or "pk:<n>" for one seen in a chat
export interface Sticker {
  id: string;
  url: string;
}

// a set of stickers kept on this computer: saved from a chat (id "wa-…") or made here ("my-…")
export interface StickerPack {
  id: string;
  name: string;
  publisher?: string;
  stickers: Sticker[];
}

// a sticker pack shared in a chat
export interface StickerPackInfo {
  id: string;
  name: string;
  publisher?: string;
  description?: string;
  count: number;
  // the StickerPack id it's saved under
  folder: string;
}

export interface StatusItem {
  message: Message;
  // opened in WhatsZori
  seen: boolean;
  // the colour behind a text status
  background?: string;
}

// one person's status updates
export interface StatusGroup {
  jid: JID;
  name: string;
  mine: boolean;
  items: StatusItem[];
  unseen: number;
  lastTs: number;
}

export interface AppSettings {
  appearance: {
    theme: 'light' | 'dark' | 'system';
    accent: string | null;
    useSystemAccent: boolean;
    density: 'comfortable' | 'compact';
    // panels = sidebar + content; rail = icon rail on the left, settings inside the sidebar
    layout?: 'panels' | 'rail';
    fontScale: number;
    // the user's own chat wallpaper, a path under the themes folder; '' or absent = none
    wallpaper?: string;
    // 0..0.8, a dark veil over it
    wallpaperDim?: number;
    // the interface language: a code, or 'auto' for the system's
    language?: string;
    // the interface font (theme/fonts.ts); absent = the theme's
    font?: FontChoice;
    // line spacing, 1..2; absent = the theme's
    lineHeight?: number;
  };
  tray: {
    // closing the window keeps WhatsZori running in the tray (desktop app)
    closeToTray: boolean;
  };
  notifications: {
    enabled: boolean;
    // who wrote and what; off = just "New message"
    preview: boolean;
    sound: boolean;
    // which sound: 'system' (or missing) for the system's, else a sound id
    soundId?: string;
    // auto = WhatsZori's own on Windows, the system's elsewhere
    style: 'auto' | 'system' | 'whatszori';
  };
  history: {
    keepDeleted: boolean;
    keepEditHistory: boolean;
    autoDownloadMedia: boolean;
  };
  // writing messages; absent keys mean on
  chat?: {
    // a card under links you send (WhatsZori opens the page to make it)
    linkPreviews?: boolean;
  };
  plugins: Record<string, boolean>;
  themes: Record<string, boolean>;
  // "themeId/moduleId" -> on/off, only for optional modules the user touched
  themeModules: Record<string, boolean>;
  // file name of the enabled CSS theme from the user's themes folder
  userTheme: string | null;
  // checking GitHub for a newer WhatsZori (on unless turned off)
  updates?: {
    autoCheck?: boolean;
  };
  // the welcome card after the first sign-in (autostart, shortcut, tips) was dealt with
  onboarding?: { done?: boolean };
  // the WhatsZori contact: hidden, which kinds of messages it shows, what was read (ms)
  news?: {
    hidden?: boolean;
    kinds?: { changelog?: boolean; security?: boolean; tips?: boolean };
    lastRead?: number;
  };
  // several numbers: "All numbers" puts every account's chats in one list
  accounts?: { unified?: boolean };
  // saved replies, typed as "/shortcut" (shared by every account)
  quickReplies?: QuickReply[];
  ui: {
    sidebarWidth: number;
    // the chat list as a column of avatars
    sidebarCompact?: boolean;
    // tabs above the chat list the user hid ('channels', 'communities')
    hiddenTabs?: string[];
  };
}

// a chat of an account the window isn't showing (the "All numbers" list)
export interface FeedChat {
  accountId: string;
  accountLabel: string;
  chat: Chat;
}

// voice to text (whisper.cpp on this computer)
export interface VoiceState {
  // the engine and a model are downloaded
  ready: boolean;
  model: string;
  // a download going on (it carries on with the window closed), which model, how far
  installing: boolean;
  installModel?: string;
  done: number;
  total: number;
  // why the last download failed
  error?: string;
  // using a whisper-cli already on the system (Linux)
  system: boolean;
  supported: boolean;
}

// a backup being written (bytes), or why a restore couldn't restart WhatsZori
export interface BackupProgress {
  done: number;
  total: number;
  error?: string;
}

// the app lock (Settings → Privacy → App lock)
export interface LockState {
  // a password is set
  enabled: boolean;
  locked: boolean;
  // the databases are encrypted with a key only the password opens
  encrypted: boolean;
  // idle minutes before locking; 0 = never
  autoLock: number;
  // false after a start with encrypted databases, until unlocked
  opened: boolean;
}

// a saved reply: "/shortcut" in the message box puts the text in
export interface QuickReply {
  shortcut: string;
  text: string;
}

// a single-file CSS theme from <config>/themes, as listed by the Go side
export interface UserTheme {
  file: string;
  id: string;
  name: string;
  author: string;
  version: string;
  description: string;
  hash: string;
  // what it was made for: switching it on switches the app to it ('' = either)
  mode?: string;
}

export type ConfigFolder = 'root' | 'themes' | 'plugins' | 'media';

export interface Contact {
  jid: JID;
  name: string;
  phone: string;
}

export interface SyncProgress {
  // 0..100
  progress: number;
  done: boolean;
}

export interface Toast {
  kind: 'error' | 'info';
  text: string;
}

export interface BackendEvents extends WzEvents {
  'auth:qr': QRPayload;
  // the login attempt ended (code expired, linking failed); back to logged-out
  'auth:error': { message: string };
  'auth:state': AuthStatus;
  'conn:state': { state: ConnState };
  'msg:batch': { messages: Message[] };
  'msg:status': { chatJid: JID; pk: MessagePK; status: MessageStatus };
  'msg:edited': { chatJid: JID; pk: MessagePK; text: string; editedAt: number; editCount: number };
  'msg:deleted': {
    chatJid: JID;
    pk: MessagePK;
    deleted: DeletedInfo;
    // true when "keep deleted messages" is off and the content was dropped
    purged: boolean;
  };
  'msg:reaction': { chatJid: JID; pk: MessagePK; reactions: Reaction[] };
  // deleted on this computer only
  'msg:removed': { chatJid: JID; pks: MessagePK[] };
  'chat:update': { chat: Chat };
  // a LID chat that turned out to be the same person as a phone-number chat and was merged into it
  'chat:removed': { jid: JID };
  // a profile picture or group photo changed; reload it
  'avatar:changed': { jid: JID };
  // every message of the chat was removed locally
  'chat:cleared': { jid: JID };
  'export:progress': ExportProgress;
  // a desktop notification was clicked; reply = "Reply" on a desktop without a reply field
  'notification:open': { chatJid: JID; pk: MessagePK; reply: boolean };
  presence: { jid: JID; online: boolean; lastSeen: number | null };
  'chat:typing': { chatJid: JID; senderJid: JID; senderName: string; typing: boolean };
  // a status arrived, changed or was deleted
  'status:update': { jid: JID };
  'sync:progress': SyncProgress;
  toast: Toast;
  // a chat's scheduled messages changed (added, sent, failed, deleted)
  'scheduled:changed': { chatJid: JID };
  'update:progress': UpdateProgress;
  // the accounts list changed (unread counts, someone linked), or a notification of another
  // account switched the window to it (the page reloads)
  'accounts:changed': { accounts: Account[] };
  'account:switched': { id: string };
  // locked or unlocked: the page reloads onto the lock screen or back
  'lock:changed': { locked: boolean };
  'backup:progress': BackupProgress;
  // the speech model downloading
  'voice:progress': BackupProgress;
  'call:update': { call: Call };
  'blocklist:changed': { jids: JID[] };
}

export type BackendEventName = keyof BackendEvents;
