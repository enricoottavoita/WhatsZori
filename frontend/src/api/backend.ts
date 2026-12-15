import type {
  Attachment,
  MessageReceipts,
  MarketEntry,
  PluginFetchRequest,
  PluginFetchResponse,
  Sticker,
  UserThemePackage,
  PluginInfo,
  StatusGroup,
  ChangeKind,
  ChangePage,
  AppSettings,
  AuthStatus,
  ConfigFolder,
  ConnState,
  Contact,
  UserTheme,
  BackendEventName,
  BackendEvents,
  Chat,
  ChatInfo,
  ChatList,
  ExportOptions,
  GroupEvent,
  SharedKind,
  Profile,
  EditVersion,
  GhostSettings,
  JID,
  Message,
  MessagePK,
  MessagePage,
  Reaction,
  SearchHit,
  LocationDraft,
  LockState,
  FeedChat,
  VoiceState,
  AddResult,
  CreatedGroup,
  StickerPack,
  LinkPreview,
  StorageKind,
  StorageUsage,
  Call,
  GroupSettingKey,
  JoinRequest,
  Account,
  UpdateInfo,
  NewsItem,
  CommunityGroup,
  ScheduledMessage,
  EventDraft,
  SoundInfo,
  SoundLibrary,
  StartupState,
} from './types';
import type { SystemPalette } from './events';

// Mirrors the planned Wails services one-to-one, so the Wails bindings can implement it directly.
export interface AuthService {
  getState(): Promise<AuthStatus>;
  // conn:state events sent before the UI subscribed are lost, so it asks once on start
  getConnState(): Promise<ConnState>;
  startQRLogin(): Promise<void>;
  pairWithPhone(phone: string): Promise<string>;
  // wipe also deletes local history and downloaded media
  logout(wipe?: boolean): Promise<void>;
}

export interface ChatService {
  listChats(): Promise<Chat[]>;
  markRead(jid: JID): Promise<void>;
  setPinned(jid: JID, pinned: boolean): Promise<void>;
  setArchived(jid: JID, archived: boolean): Promise<void>;
  setMuted(jid: JID, muted: boolean): Promise<void>;
  getInfo(jid: JID): Promise<ChatInfo>;
  // composing / paused; the backend drops it when typing is hidden
  setTyping(jid: JID, typing: boolean): Promise<void>;
  // makes sure a chat exists (e.g. a group member we never wrote to) and returns it
  open(jid: JID): Promise<Chat>;
  setFavorite(jid: JID, on: boolean): Promise<void>;
  // removes the messages on this computer only
  clear(jid: JID): Promise<void>;
  // deletes the chat on all your devices
  delete(jid: JID): Promise<void>;
  setBlocked(jid: JID, blocked: boolean): Promise<void>;
  leave(jid: JID): Promise<void>;
  // 0 (off), 86400, 604800 or 7776000 seconds, for everyone in the chat
  setDisappearing(jid: JID, seconds: number): Promise<void>;
  // a community's groups, joined or not
  communityGroups(jid: JID): Promise<CommunityGroup[]>;
  // channels: refresh the followed ones (throttled), fetch a channel's newest (or older) posts,
  // follow by link (or by the channel's JID again), unfollow
  syncChannels(): Promise<void>;
  refreshChannel(jid: JID, older: boolean): Promise<boolean>;
  followChannel(link: string): Promise<Chat>;
  unfollowChannel(jid: JID): Promise<void>;
  removeMember(group: JID, member: JID): Promise<void>;
  groupEvents(jid: JID): Promise<GroupEvent[]>;
  // a new group with us as owner; photo is a square JPEG as base64 or ''; adminsShare: only
  // admins may share recent messages with people they add
  createGroup(
    name: string,
    members: JID[],
    photo: string,
    adminsShare: boolean,
  ): Promise<CreatedGroup>;
  // group admins (WhatsApp decides who may)
  addMembers(group: JID, members: JID[]): Promise<AddResult[]>;
  setAdmin(group: JID, member: JID, admin: boolean): Promise<void>;
  setGroupName(group: JID, name: string): Promise<void>;
  setGroupDescription(group: JID, description: string): Promise<void>;
  // a square JPEG as base64; '' removes the photo
  setGroupPhoto(group: JID, jpegBase64: string): Promise<void>;
  // reset: a new link, the old one stops working
  inviteLink(group: JID, reset: boolean): Promise<string>;
  setGroupSetting(group: JID, key: GroupSettingKey, on: boolean): Promise<void>;
  joinRequests(group: JID): Promise<JoinRequest[]>;
  answerJoinRequests(group: JID, members: JID[], approve: boolean): Promise<void>;
  // who we blocked, fresh from WhatsApp
  blocked(): Promise<Contact[]>;
  lists(): Promise<ChatList[]>;
  createList(name: string): Promise<ChatList>;
  renameList(id: number, name: string): Promise<void>;
  deleteList(id: number): Promise<void>;
  setInList(id: number, jid: JID, inList: boolean): Promise<void>;
  // the chat open in the window (null for none), so it doesn't get desktop notifications
  setActive(jid: JID | null): Promise<void>;
}

export interface NotificationService {
  // false when the OS has nowhere to show them (Linux without a notification daemon, a browser)
  available(): Promise<boolean>;
  test(): Promise<void>;
}

export interface ExportService {
  // asks for a folder, writes the export there, resolves to the folder (null when cancelled)
  run(opts: ExportOptions): Promise<string | null>;
  cancel(): Promise<void>;
  open(folder: string): Promise<void>;
}

export interface ProfileService {
  get(): Promise<Profile>;
  setName(name: string): Promise<void>;
  setAbout(about: string): Promise<void>;
}

export interface MessageService {
  getMessages(jid: JID, beforePk: MessagePK | null, limit: number): Promise<MessagePage>;
  getEditHistory(pk: MessagePK): Promise<EditVersion[]>;
  // who a message of ours reached and who read it
  receipts(pk: MessagePK): Promise<MessageReceipts>;
  // the "Deleted & edited" feed, latest first; before = the last item of the previous page
  changes(
    kind: ChangeKind,
    before: { at: number; pk: MessagePK } | null,
    limit: number,
  ): Promise<ChangePage>;
  // mentions: JIDs of group members; the text has "@<number>" for each
  sendText(jid: JID, text: string, replyToPk?: MessagePK, mentions?: JID[]): Promise<Message>;
  // sendText behind a spoiler: the reader taps to see it
  sendSpoiler(jid: JID, text: string, replyToPk?: MessagePK, mentions?: JID[]): Promise<Message>;
  // the card for a link (the page is fetched from this computer); rejects when there's none
  linkPreview(url: string): Promise<LinkPreview>;
  // sendText with the card for link (as written in the text); without it if it can't be made
  sendTextLink(
    jid: JID,
    text: string,
    replyToPk: MessagePK | undefined,
    mentions: JID[] | undefined,
    link: string,
  ): Promise<Message>;
  edit(pk: MessagePK, text: string): Promise<void>;
  revoke(pk: MessagePK): Promise<void>;
  // copies to up to 5 chats, oldest first; resolves to how many were sent
  forward(pks: MessagePK[], jids: JID[]): Promise<number>;
  // "Delete for me": only on this computer
  deleteLocal(jid: JID, pks: MessagePK[]): Promise<void>;
  react(pk: MessagePK, emoji: string): Promise<Reaction[]>;
  // our vote on a poll, by option name; [] takes it back
  vote(pk: MessagePK, options: string[]): Promise<void>;
  // tap a reply button or pick a list row (by id) of a business message; the answer is sent
  answer(pk: MessagePK, id: string): Promise<Message>;
  // contacts (their JIDs) as contact cards
  sendContacts(jid: JID, contacts: JID[]): Promise<Message>;
  sendLocation(jid: JID, place: LocationDraft): Promise<Message>;
  // multiple: people may pick more than one option
  sendPoll(jid: JID, question: string, options: string[], multiple: boolean): Promise<Message>;
  sendEvent(jid: JID, event: EventDraft): Promise<Message>;
  // one of our events: new details for everyone, or canceled
  editEvent(pk: MessagePK, event: EventDraft): Promise<void>;
  cancelEvent(pk: MessagePK): Promise<void>;
  // text to send at sendAt (ms) from this computer
  schedule(
    jid: JID,
    text: string,
    sendAt: number,
    replyToPk?: MessagePK,
    mentions?: JID[],
  ): Promise<ScheduledMessage>;
  // a chat's scheduled messages, soonest first ("" for all chats)
  scheduled(jid: JID): Promise<ScheduledMessage[]>;
  reschedule(id: string, text: string, sendAt: number): Promise<void>;
  unschedule(id: string): Promise<void>;
  sendScheduledNow(id: string): Promise<void>;
  // an incoming voice or video note started playing ("played" receipt, ghost settings permitting)
  played(pk: MessagePK): Promise<void>;
  // jid limits it to one chat
  search(query: string, jid?: JID): Promise<SearchHit[]>;
  // the system file picker (several files); [] when cancelled
  pickAttachments(): Promise<Attachment[]>;
  // a pasted or dropped file, or a photo saved from the editor
  uploadAttachment(file: Blob, name: string): Promise<Attachment>;
  // where the preview loads a waiting attachment from
  attachmentUrl(token: string): string;
  // asFile: a photo goes as a document, uncompressed
  // spoiler: blurred for the reader until tapped
  sendAttachment(
    jid: JID,
    token: string,
    caption: string,
    asFile: boolean,
    spoiler?: boolean,
  ): Promise<Message>;
  // removed from the preview before sending
  dropAttachment(token: string): Promise<void>;
  // a voice note recorded in the page (WebM/Opus); waveform is 0..100 per bar
  sendVoice(jid: JID, recording: Blob, waveform: number[]): Promise<Message>;
  // a chat's photos and videos, documents, or messages with links, newest first
  listShared(
    jid: JID,
    kind: SharedKind,
    beforePk: MessagePK | null,
    limit: number,
    // matches the text, caption or file name
    query?: string,
  ): Promise<MessagePage>;
}

export interface PluginService {
  list(): Promise<PluginInfo[]>;
  setEnabled(id: string, on: boolean): Promise<void>;
  isSafeMode(): Promise<boolean>;
  // where the plugin's module is served from
  url(id: string, file: string): string;
  settings(id: string): Promise<Record<string, string>>;
  setSetting(id: string, key: string, value: string): Promise<void>;
  deleteSetting(id: string, key: string): Promise<void>;
  storageGet(id: string, key: string): Promise<string | null>;
  storageSet(id: string, key: string, value: string): Promise<void>;
  storageDelete(id: string, key: string): Promise<void>;
  storageKeys(id: string): Promise<string[]>;
  // what each permission means, for the approval dialog
  permissionInfo(): Promise<Record<string, string>>;
  // allow what the plugin asks for right now (permissions, sites, signing key)
  approve(id: string): Promise<void>;
  // turn off and forget what the user allowed; turning it on asks again
  revoke(id: string): Promise<void>;
  // the plugin's network requests, only to the sites it lists and the user allowed
  fetch(id: string, req: PluginFetchRequest): Promise<PluginFetchResponse>;
  notify(id: string, title: string, body: string): Promise<void>;
  // native save dialog for a file uploaded to /wz-upload/; the path, or null when cancelled
  saveFile(id: string, token: string, name: string): Promise<string | null>;
}

export interface MarketplaceService {
  // from GitHub; cached for a few minutes unless refresh
  list(refresh?: boolean): Promise<MarketEntry[]>;
  // installs or updates; a plugin stays off until the user turns it on
  install(kind: string, id: string): Promise<void>;
  // a plugin is also turned off and its permissions forgotten
  uninstall(kind: string, id: string): Promise<void>;
}

export interface StickerService {
  // the user's own, newest first
  mine(): Promise<Sticker[]>;
  // seen in chats lately, one per picture
  recent(): Promise<Sticker[]>;
  // a picture made into a sticker in the page (see make-sticker.ts)
  add(picture: Blob): Promise<Sticker>;
  remove(id: string): Promise<void>;
  send(jid: JID, id: string): Promise<Message>;
  // sticker packs, oldest first
  packs(): Promise<StickerPack[]>;
  createPack(name: string): Promise<StickerPack>;
  renamePack(id: string, name: string): Promise<void>;
  removePack(id: string): Promise<void>;
  // a picture made into a sticker, into a pack
  addTo(picture: Blob, pack: string): Promise<Sticker>;
  // keeps the pack shared in that message among ours (downloads it)
  saveSharedPack(pk: MessagePK): Promise<StickerPack>;
}

export interface StatusService {
  // the last day of statuses, or everything kept
  list(all: boolean): Promise<StatusGroup[]>;
  // the user opened one; ghost = don't tell the poster. Resolves to whether a receipt went out
  view(pk: MessagePK, ghost: boolean): Promise<boolean>;
  // post our own: text on a background (0xAARRGGBB), font 0..9
  postText(text: string, background: number, color: number, font: number): Promise<Message>;
  // the file dialog for a status photo; null when cancelled
  pickPhoto(): Promise<Attachment | null>;
  postPhoto(token: string, caption: string): Promise<Message>;
  // takes one of ours down for everyone
  delete(pk: MessagePK): Promise<void>;
}

export interface ContactService {
  list(): Promise<Contact[]>;
  // the account behind a phone number; rejects when it isn't on WhatsApp
  lookup(phone: string): Promise<Contact>;
}

export interface MediaService {
  // where to load a message's attachment from; empty when there's nothing to load (mock).
  // load: fetch a file cleared to free space again (otherwise its thumbnail stands in)
  url(pk: MessagePK, thumb?: boolean, load?: boolean): string;
  // a photo in about this many pixels' width (a bubble's), not the original: the webview keeps
  // every decoded picture at full size. Empty like url() when there's nothing to load
  sized(pk: MessagePK, width: number): string;
  // an audio sticker's own sound; empty when there's nothing to load (mock)
  soundUrl(pk: MessagePK): string;
  // profile picture or group photo; empty when there's none to load (mock). full = big version
  avatarUrl(jid: JID, full?: boolean): string;
  // attachments can be saved and copied (desktop app only)
  canAttach: boolean;
  // native save dialog; resolves to the chosen path, or null when cancelled
  saveAs(pk: MessagePK): Promise<string | null>;
  // the file onto the system clipboard (pictures also as a picture)
  copy(pk: MessagePK): Promise<void>;
  // a full-size profile picture: save dialog (the path, or null) and clipboard
  saveAvatar(jid: JID, name: string): Promise<string | null>;
  copyAvatar(jid: JID): Promise<void>;
  // file manager with the file selected
  reveal(pk: MessagePK): Promise<void>;
}

export interface PrivacyService {
  getGhost(): Promise<GhostSettings>;
  setGhost(ghost: GhostSettings): Promise<void>;
}

export interface SettingsService {
  get(): Promise<AppSettings>;
  set(settings: AppSettings): Promise<void>;
}

export interface SystemService {
  version(): Promise<string>;
  // 'browser' outside the desktop app, otherwise the Go GOOS (windows, linux, darwin)
  platform(): Promise<string>;
  isSafeMode(): Promise<boolean>;
  // tells the Go side this start went fine, so the next one isn't in safe mode
  bootOK(): Promise<void>;
  openExternal(url: string): Promise<void>;
  openConfigFolder(kind: ConfigFolder): Promise<void>;
}

export interface SystemThemeService {
  get(): Promise<SystemPalette>;
}

export interface WindowService {
  // match the native title bar and window background to the page (no-op in a browser)
  setTheme(dark: boolean, background: string): Promise<void>;
  // unread chats, for the tray icon and the taskbar badge
  setUnread(count: number): Promise<void>;
  // the chat in a window of its own; name is its title
  openChat(jid: JID, name: string): Promise<void>;
}

export interface UserThemeService {
  list(): Promise<UserTheme[]>;
  // URL to load the file from; the hash busts the webview cache after an edit
  href(file: string, hash: string): string;
  // theme folders with a manifest.json
  packages(): Promise<UserThemePackage[]>;
  // asks for an image, copies it into the themes folder; null when cancelled
  pickWallpaper(): Promise<string | null>;
  wallpaperUrl(rel: string): string;
  // the theme editor: a theme file's text, write one (new or edited), delete one
  read(file: string): Promise<string>;
  save(file: string, css: string): Promise<UserTheme>;
  remove(file: string): Promise<void>;
}

export type Unsubscribe = () => void;

export interface AccountService {
  list(): Promise<Account[]>;
  // makes a new account and shows it (reload the page: it opens on the QR code)
  add(): Promise<string>;
  // shows another account (reload the page after)
  switch(id: string): Promise<void>;
  rename(id: string, label: string): Promise<void>;
  // unlinks it and deletes its data from this computer; not the first one
  remove(id: string): Promise<void>;
  // the other accounts' chats, for "All numbers"
  feed(): Promise<FeedChat[]>;
  messages(id: string, jid: JID, beforePk: MessagePK | null, limit: number): Promise<MessagePage>;
  sendText(id: string, jid: JID, text: string): Promise<Message>;
  markRead(id: string, jid: JID): Promise<void>;
  // the chat a notification of another account asked to open, once
  takePending(): Promise<{ chatJid: JID; pk: MessagePK; reply: boolean } | null>;
}

// incoming calls: the log, and "Decline" while one rings (WhatsZori can't answer calls)
export interface CallService {
  list(): Promise<Call[]>;
  decline(id: string): Promise<void>;
  // the log was opened: missed calls aren't new any more
  seen(): Promise<void>;
  // missed calls not looked at yet
  missed(): Promise<number>;
  clear(): Promise<void>;
}

// Settings → Storage
export interface StorageService {
  // measures the files on disk (takes a moment with many)
  usage(): Promise<StorageUsage>;
  // jid '' = every chat; olderThanDays 0 = all; the bytes freed
  clear(jid: JID, olderThanDays: number, kinds: StorageKind[]): Promise<number>;
}

// hidden chats: out of the list, badge and notifications until their password (not the app lock's)
export interface HiddenService {
  hasPassword(): Promise<boolean>;
  // sets it (old = '') or changes it
  setPassword(old: string, password: string): Promise<void>;
  check(password: string): Promise<void>;
  setHidden(jid: JID, hidden: boolean): Promise<void>;
  // shows every hidden chat again and removes the password
  turnOff(password: string): Promise<void>;
}

// notification sounds (WhatsZori's and the user's copies) and the sounds given to stickers
export interface SoundService {
  list(): Promise<SoundLibrary>;
  // wav: a 16-bit PCM WAV (see lib/wav.ts), kept as a copy
  add(name: string, wav: Blob): Promise<SoundInfo>;
  rename(id: string, name: string): Promise<void>;
  remove(id: string): Promise<void>;
  // plays it the way a notification would ('system': the system's)
  preview(id: string): Promise<void>;
  // where the page plays it from
  url(id: string): string;
  // a sticker (by content hash) gets this sound; '' gives it back its own
  setStickerSound(key: string, id: string): Promise<void>;
  // the chat's own notification sound; '' = the default one
  setChatSound(jid: JID, id: string): Promise<void>;
}

// starting with the system, and the desktop shortcut
export interface StartupService {
  get(): Promise<StartupState>;
  // tray: starts without the window, in the tray
  setAutostart(on: boolean, tray: boolean): Promise<void>;
  createShortcut(): Promise<void>;
}

export interface VoiceService {
  state(): Promise<VoiceState>;
  // downloads whisper.cpp and the model ('base' or 'small'); progress as voice:progress
  install(model: string): Promise<void>;
  remove(): Promise<void>;
  // wav: the note decoded to 16 kHz mono WAV, base64; lang: a code or 'auto'
  transcribe(pk: MessagePK, wav: string, lang: string): Promise<string>;
}

export interface BackupService {
  // asks where to save; the path, or '' if cancelled
  create(password: string): Promise<string>;
  // asks for the file; true once unpacked (WhatsZori restarts to put it in place)
  restore(password: string): Promise<boolean>;
}

export interface LockService {
  state(): Promise<LockState>;
  unlock(password: string): Promise<void>;
  lock(): Promise<void>;
  // someone is using the window (postpones the auto-lock)
  touch(): Promise<void>;
  // turns the lock on (old = '') or changes the password
  setPassword(old: string, password: string): Promise<void>;
  disable(password: string): Promise<void>;
  setAutoLock(minutes: number): Promise<void>;
  // encrypts every account's databases, or makes them plain files again; reload after
  setEncrypted(on: boolean, password: string): Promise<void>;
}

export interface UpdateService {
  // asks GitHub for the latest release
  check(): Promise<UpdateInfo>;
  // downloads, checks and swaps in the new version, then restarts (progress: update:progress)
  install(): Promise<void>;
}

export interface NewsService {
  // the WhatsZori contact's messages, from the project's signed feed
  fetch(): Promise<NewsItem[]>;
}

export interface Backend {
  // 'mock' in a plain browser, 'wails' inside the desktop app (everything from Go)
  readonly kind: 'mock' | 'wails';
  system: SystemService;
  systemTheme: SystemThemeService;
  userThemes: UserThemeService;
  window: WindowService;
  auth: AuthService;
  chats: ChatService;
  messages: MessageService;
  profile: ProfileService;
  privacy: PrivacyService;
  contacts: ContactService;
  status: StatusService;
  plugins: PluginService;
  marketplace: MarketplaceService;
  stickers: StickerService;
  media: MediaService;
  export: ExportService;
  notifications: NotificationService;
  settings: SettingsService;
  updates: UpdateService;
  accounts: AccountService;
  lock: LockService;
  backup: BackupService;
  voice: VoiceService;
  calls: CallService;
  hidden: HiddenService;
  storage: StorageService;
  sounds: SoundService;
  startup: StartupService;
  news: NewsService;
  on<E extends BackendEventName>(
    event: E,
    handler: (payload: BackendEvents[E]) => void,
  ): Unsubscribe;
}
