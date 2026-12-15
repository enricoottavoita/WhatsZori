import { Events } from '@wailsio/runtime';
import '../../../bindings/events';
import {
  Accounts,
  Lock,
  Auth,
  Backup,
  Calls,
  Chats,
  Contacts,
  Export,
  Hidden,
  Marketplace,
  Media,
  Messages,
  News,
  Notifications,
  Plugins,
  Privacy,
  Profile,
  Settings,
  Sounds,
  Startup,
  Status,
  Stickers,
  Storage,
  System,
  SystemTheme,
  Themes,
  Updates,
  Voice,
  Window,
} from '../../../bindings/github.com/whatszori/WhatsZori/internal/services';
import type * as Go from '../../../bindings/github.com/whatszori/WhatsZori/internal/domain/models';
import type { SystemPalette as GoPalette } from '../../../bindings/github.com/whatszori/WhatsZori/internal/systheme/models';
import type { Backend } from '../backend';
import { withDefaults } from '../defaults';
import type { SystemPalette } from '../events';
import { WZ_EVENTS } from '../events';
import type { MockBackend } from '../mock/MockBackend';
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
  ChangeItem,
  ChangeKind,
  ChangePage,
  AppSettings,
  AuthStatus,
  BackendEventName,
  BackendEvents,
  Chat,
  ChatInfo,
  ChatList,
  ConfigFolder,
  ExportOptions,
  GroupEvent,
  SharedKind,
  ConnState,
  Contact,
  EditVersion,
  GhostSettings,
  JID,
  Message,
  MessagePK,
  MessagePage,
  Profile as ProfileDTO,
  Reaction,
  SearchHit,
  UserTheme,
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
} from '../types';

const SETTINGS_KEY = 'app';

function normalizePalette(p: GoPalette | null): SystemPalette {
  return {
    source: p?.source ?? 'none',
    scheme: p?.scheme === 'dark' || p?.scheme === 'light' ? p.scheme : 'none',
    accent: p?.accent ?? '',
    accentFg: p?.accentFg ?? '',
    raw: Object.fromEntries(
      Object.entries(p?.raw ?? {}).filter((e): e is [string, string] => typeof e[1] === 'string'),
    ),
  };
}

// Go's DTOs are the same JSON as our types (check.ts compares the keys at compile time); the
// generator just spells string unions as enums, which TS won't assign to literal unions.
const as = <T>(v: unknown): T => v as T;

const message = (m: Go.Message): Message => as<Message>({ ...m, reactions: m.reactions ?? [] });

const chatInfo = (i: Go.ChatInfo): ChatInfo =>
  as<ChatInfo>({ ...i, members: i.members ?? undefined, recentMedia: i.recentMedia ?? [] });

// Everything comes from Go now. The mock is only used once, to take over the settings a browser
// session left in localStorage on the very first desktop start.
// a Blob as base64, for Go
function blobB64(b: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(b);
  });
}

export class WailsBackend implements Backend {
  readonly kind = 'wails' as const;

  constructor(private readonly mock: MockBackend) {}

  auth = {
    getState: async (): Promise<AuthStatus> => as<AuthStatus>(await Auth.GetState()),
    getConnState: async (): Promise<ConnState> => as<ConnState>(await Auth.GetConnState()),
    startQRLogin: () => Auth.StartQRLogin(),
    pairWithPhone: (phone: string) => Auth.PairWithPhone(phone),
    logout: (wipe = false) => Auth.Logout(wipe),
  };

  chats = {
    listChats: async (): Promise<Chat[]> => as<Chat[]>((await Chats.ListChats()) ?? []),
    markRead: (jid: JID) => Chats.MarkRead(jid),
    setPinned: (jid: JID, pinned: boolean) => Chats.SetPinned(jid, pinned),
    setArchived: (jid: JID, archived: boolean) => Chats.SetArchived(jid, archived),
    setMuted: (jid: JID, muted: boolean) => Chats.SetMuted(jid, muted),
    getInfo: async (jid: JID): Promise<ChatInfo> => chatInfo(await Chats.GetInfo(jid)),
    setTyping: (jid: JID, typing: boolean) => Chats.SetTyping(jid, typing),
    open: async (jid: JID): Promise<Chat> => as<Chat>(await Chats.Open(jid)),
    setFavorite: (jid: JID, on: boolean) => Chats.SetFavorite(jid, on),
    clear: (jid: JID) => Chats.Clear(jid),
    delete: (jid: JID) => Chats.Delete(jid),
    setBlocked: (jid: JID, blocked: boolean) => Chats.SetBlocked(jid, blocked),
    leave: (jid: JID) => Chats.Leave(jid),
    setDisappearing: (jid: JID, seconds: number) => Chats.SetDisappearing(jid, seconds),
    communityGroups: async (jid: JID): Promise<CommunityGroup[]> =>
      ((await Chats.CommunityGroups(jid)) ?? []) as CommunityGroup[],
    syncChannels: () => Chats.SyncChannels(),
    refreshChannel: (jid: JID, older: boolean) => Chats.RefreshChannel(jid, older),
    followChannel: async (link: string): Promise<Chat> => as<Chat>(await Chats.FollowChannel(link)),
    unfollowChannel: (jid: JID) => Chats.UnfollowChannel(jid),
    removeMember: (group: JID, member: JID) => Chats.RemoveMember(group, member),
    createGroup: async (
      name: string,
      members: JID[],
      photo: string,
      adminsShare: boolean,
    ): Promise<CreatedGroup> =>
      as<CreatedGroup>(await Chats.CreateGroup(name, members, photo, adminsShare)),
    addMembers: async (group: JID, members: JID[]): Promise<AddResult[]> =>
      as<AddResult[]>((await Chats.AddMembers(group, members)) ?? []),
    setAdmin: (group: JID, member: JID, admin: boolean) => Chats.SetAdmin(group, member, admin),
    setGroupName: (group: JID, name: string) => Chats.SetGroupName(group, name),
    setGroupDescription: (group: JID, d: string) => Chats.SetGroupDescription(group, d),
    setGroupPhoto: (group: JID, jpeg: string) => Chats.SetGroupPhoto(group, jpeg),
    inviteLink: (group: JID, reset: boolean) => Chats.InviteLink(group, reset),
    setGroupSetting: (group: JID, key: GroupSettingKey, on: boolean) =>
      Chats.SetGroupSetting(group, key, on),
    joinRequests: async (group: JID): Promise<JoinRequest[]> =>
      (await Chats.JoinRequests(group)) ?? [],
    answerJoinRequests: (group: JID, members: JID[], approve: boolean) =>
      Chats.AnswerJoinRequests(group, members, approve),
    blocked: async (): Promise<Contact[]> => (await Chats.Blocked()) ?? [],
    groupEvents: async (jid: JID): Promise<GroupEvent[]> =>
      as<GroupEvent[]>((await Chats.GroupEvents(jid)) ?? []),
    lists: async (): Promise<ChatList[]> => (await Chats.Lists()) ?? [],
    createList: (name: string): Promise<ChatList> => Chats.CreateList(name),
    renameList: (id: number, name: string) => Chats.RenameList(id, name),
    deleteList: (id: number) => Chats.DeleteList(id),
    setInList: (id: number, jid: JID, inList: boolean) => Chats.SetInList(id, jid, inList),
    setActive: (jid: JID | null) => Chats.SetActive(jid ?? ''),
  };

  notifications = {
    available: () => Notifications.Available(),
    test: () => Notifications.Test(),
  };

  export = {
    run: async (opts: ExportOptions): Promise<string | null> =>
      (await Export.Run(as<Go.ExportOptions>(opts))) || null,
    cancel: () => Export.Cancel(),
    open: (folder: string) => Export.Open(folder),
  };

  messages = {
    getMessages: async (
      jid: JID,
      beforePk: MessagePK | null,
      limit: number,
    ): Promise<MessagePage> => {
      const page = await Messages.GetMessages(jid, beforePk ?? '', limit);
      return { messages: (page.messages ?? []).map(message), hasMore: page.hasMore };
    },
    receipts: async (pk: MessagePK): Promise<MessageReceipts> => {
      const r = await Messages.Receipts(pk);
      return { people: r.people ?? [] };
    },
    getEditHistory: async (pk: MessagePK): Promise<EditVersion[]> =>
      (await Messages.GetEditHistory(pk)) ?? [],
    sendText: async (
      jid: JID,
      text: string,
      replyToPk?: MessagePK,
      mentions?: JID[],
    ): Promise<Message> =>
      message(await Messages.SendText(jid, text, replyToPk ?? '', mentions ?? [])),
    sendSpoiler: async (
      jid: JID,
      text: string,
      replyToPk?: MessagePK,
      mentions?: JID[],
    ): Promise<Message> =>
      message(await Messages.SendSpoiler(jid, text, replyToPk ?? '', mentions ?? [])),
    linkPreview: async (url: string): Promise<LinkPreview> =>
      as<LinkPreview>(await Messages.LinkPreview(url)),
    sendTextLink: async (
      jid: JID,
      text: string,
      replyToPk: MessagePK | undefined,
      mentions: JID[] | undefined,
      link: string,
    ): Promise<Message> =>
      message(await Messages.SendTextLink(jid, text, replyToPk ?? '', mentions ?? [], link)),
    edit: (pk: MessagePK, text: string) => Messages.Edit(pk, text),
    revoke: (pk: MessagePK) => Messages.Revoke(pk),
    forward: (pks: MessagePK[], jids: JID[]): Promise<number> => Messages.Forward(pks, jids),
    vote: (pk: MessagePK, options: string[]) => Messages.Vote(pk, options),
    answer: async (pk: MessagePK, id: string): Promise<Message> =>
      message(await Messages.Answer(pk, id)),
    sendContacts: async (jid: JID, contacts: JID[]): Promise<Message> =>
      message(await Messages.SendContacts(jid, contacts)),
    sendLocation: async (jid: JID, place: LocationDraft): Promise<Message> =>
      message(await Messages.SendLocation(jid, place)),
    sendPoll: async (
      jid: JID,
      question: string,
      options: string[],
      multiple: boolean,
    ): Promise<Message> => message(await Messages.SendPoll(jid, question, options, multiple)),
    schedule: async (
      jid: JID,
      text: string,
      sendAt: number,
      replyToPk?: MessagePK,
      mentions?: JID[],
    ): Promise<ScheduledMessage> =>
      (await Messages.Schedule(
        jid,
        text,
        sendAt,
        replyToPk ?? '',
        mentions ?? [],
      )) as ScheduledMessage,
    scheduled: async (jid: JID): Promise<ScheduledMessage[]> =>
      ((await Messages.Scheduled(jid)) ?? []) as ScheduledMessage[],
    reschedule: (id: string, text: string, sendAt: number) => Messages.Reschedule(id, text, sendAt),
    unschedule: (id: string) => Messages.Unschedule(id),
    sendScheduledNow: (id: string) => Messages.SendScheduledNow(id),
    sendEvent: async (jid: JID, event: EventDraft): Promise<Message> =>
      message(await Messages.SendEvent(jid, event)),
    editEvent: (pk: MessagePK, event: EventDraft) => Messages.EditEvent(pk, event),
    cancelEvent: (pk: MessagePK) => Messages.CancelEvent(pk),
    played: (pk: MessagePK) => Messages.Played(pk),
    changes: async (
      kind: ChangeKind,
      before: { at: number; pk: MessagePK } | null,
      limit: number,
    ): Promise<ChangePage> => {
      const page = await Messages.Changes(kind, before?.at ?? 0, before?.pk ?? '', limit);
      return {
        hasMore: page.hasMore,
        items: (page.items ?? []).map((it) => ({
          ...it,
          change: it.change as ChangeItem['change'],
          message: message(it.message),
        })),
      };
    },
    deleteLocal: (jid: JID, pks: MessagePK[]) => Messages.DeleteLocal(jid, pks),
    react: async (pk: MessagePK, emoji: string): Promise<Reaction[]> =>
      (await Messages.React(pk, emoji)) ?? [],
    search: async (query: string, jid?: JID): Promise<SearchHit[]> =>
      ((await Messages.Search(query, jid ?? '')) ?? []).map((h) => ({
        ...h,
        message: message(h.message),
      })),
    listShared: async (
      jid: JID,
      kind: SharedKind,
      beforePk: MessagePK | null,
      limit: number,
      query?: string,
    ): Promise<MessagePage> => {
      const page = await Messages.ListShared(jid, kind, query ?? '', beforePk ?? '', limit);
      return { messages: (page.messages ?? []).map(message), hasMore: page.hasMore };
    },
    sendVoice: async (jid: JID, recording: Blob, waveform: number[]): Promise<Message> => {
      // bindings carry JSON, so the bytes go as base64
      const b64 = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
        r.onerror = () => reject(r.error);
        r.readAsDataURL(recording);
      });
      return message(await Messages.SendVoice(jid, b64, waveform));
    },
    pickAttachments: async (): Promise<Attachment[]> =>
      ((await Messages.PickAttachments()) ?? []) as Attachment[],
    // a plain POST to the asset server: the bytes don't go through a JSON binding as base64
    uploadAttachment: async (file: Blob, name: string): Promise<Attachment> => {
      const res = await fetch(`/wz-upload/?name=${encodeURIComponent(name)}`, {
        method: 'POST',
        body: file,
      });
      if (!res.ok) throw new Error((await res.text()).trim() || `upload failed (${res.status})`);
      return (await res.json()) as Attachment;
    },
    attachmentUrl: (token: string): string => `/wz-upload/${encodeURIComponent(token)}`,
    sendAttachment: async (
      jid: JID,
      token: string,
      caption: string,
      asFile: boolean,
      spoiler = false,
    ): Promise<Message> =>
      message(
        await (spoiler
          ? Messages.SendAttachmentSpoiler(jid, token, caption, asFile)
          : Messages.SendAttachment(jid, token, caption, asFile)),
      ),
    dropAttachment: (token: string): Promise<void> => Messages.DropAttachment(token),
  };

  profile = {
    get: async (): Promise<ProfileDTO> => Profile.Get(),
    setName: (name: string) => Profile.SetName(name),
    setAbout: (about: string) => Profile.SetAbout(about),
  };

  privacy = {
    getGhost: async (): Promise<GhostSettings> => as<GhostSettings>(await Privacy.GetGhost()),
    setGhost: (g: GhostSettings) => Privacy.SetGhost(as<Go.GhostSettings>(g)),
  };

  contacts = {
    list: async (): Promise<Contact[]> => (await Contacts.List()) ?? [],
    lookup: (phone: string): Promise<Contact> => Contacts.Lookup(phone),
  };

  stickers = {
    mine: async (): Promise<Sticker[]> => (await Stickers.Mine()) ?? [],
    recent: async (): Promise<Sticker[]> => (await Stickers.Recent()) ?? [],
    add: async (picture: Blob): Promise<Sticker> => Stickers.Add(await blobB64(picture)),
    remove: (id: string) => Stickers.Remove(id),
    send: async (jid: JID, id: string): Promise<Message> => message(await Stickers.Send(jid, id)),
    packs: async (): Promise<StickerPack[]> => as<StickerPack[]>((await Stickers.Packs()) ?? []),
    createPack: async (name: string): Promise<StickerPack> =>
      as<StickerPack>(await Stickers.CreatePack(name)),
    renamePack: (id: string, name: string) => Stickers.RenamePack(id, name),
    removePack: (id: string) => Stickers.RemovePack(id),
    addTo: async (picture: Blob, pack: string): Promise<Sticker> =>
      Stickers.AddTo(await blobB64(picture), pack),
    saveSharedPack: async (pk: MessagePK): Promise<StickerPack> =>
      as<StickerPack>(await Stickers.SaveSharedPack(pk)),
  };

  plugins = {
    list: async (): Promise<PluginInfo[]> => as<PluginInfo[]>((await Plugins.List()) ?? []),
    setEnabled: (id: string, on: boolean) => Plugins.SetEnabled(id, on),
    isSafeMode: () => Plugins.IsSafeMode(),
    url: (id: string, file: string) =>
      `/wz-plugins/${encodeURIComponent(id)}/${file.split('/').map(encodeURIComponent).join('/')}`,
    settings: async (id: string): Promise<Record<string, string>> =>
      ((await Plugins.Settings(id)) ?? {}) as Record<string, string>,
    setSetting: (id: string, key: string, value: string) => Plugins.SetSetting(id, key, value),
    deleteSetting: (id: string, key: string) => Plugins.DeleteSetting(id, key),
    storageGet: async (id: string, key: string): Promise<string | null> =>
      (await Plugins.StorageGet(id, key)) ?? null,
    storageSet: (id: string, key: string, value: string) => Plugins.StorageSet(id, key, value),
    storageDelete: (id: string, key: string) => Plugins.StorageDelete(id, key),
    storageKeys: async (id: string): Promise<string[]> => (await Plugins.StorageKeys(id)) ?? [],
    permissionInfo: async (): Promise<Record<string, string>> =>
      ((await Plugins.PermissionInfo()) ?? {}) as Record<string, string>,
    approve: (id: string) => Plugins.Approve(id),
    revoke: (id: string) => Plugins.Revoke(id),
    fetch: async (id: string, req: PluginFetchRequest): Promise<PluginFetchResponse> =>
      as<PluginFetchResponse>(await Plugins.Fetch(id, as<Go.PluginFetchRequest>(req))),
    notify: (id: string, title: string, body: string) => Plugins.Notify(id, title, body),
    saveFile: async (id: string, token: string, name: string): Promise<string | null> =>
      (await Plugins.SaveFile(id, token, name)) || null,
  };

  marketplace = {
    list: async (refresh = false): Promise<MarketEntry[]> =>
      as<MarketEntry[]>((await Marketplace.List(refresh)) ?? []).map((e) => ({
        ...e,
        item: {
          ...e.item,
          tags: e.item.tags ?? [],
          screenshots: e.item.screenshots ?? [],
          permissions: e.item.permissions ?? [],
          network: e.item.network ?? [],
          files: e.item.files ?? [],
        },
      })),
    install: (kind: string, id: string) => Marketplace.Install(kind, id),
    uninstall: (kind: string, id: string) => Marketplace.Uninstall(kind, id),
  };

  status = {
    list: async (all: boolean): Promise<StatusGroup[]> =>
      ((await Status.List(all)) ?? []).map((g) => ({
        ...g,
        items: (g.items ?? []).map((it) => ({ ...it, message: message(it.message) })),
      })),
    view: (pk: MessagePK, ghost: boolean): Promise<boolean> => Status.View(pk, ghost),
    postText: async (text: string, background: number, color: number, font: number) =>
      message(await Status.PostText(text, background, color, font)),
    pickPhoto: async (): Promise<Attachment | null> =>
      ((await Status.PickPhoto()) as Attachment | null) ?? null,
    postPhoto: async (token: string, caption: string) =>
      message(await Status.PostPhoto(token, caption)),
    delete: (pk: MessagePK) => Status.Delete(pk),
  };

  media = {
    url: (pk: MessagePK, thumb = false, load = false) =>
      `/wz-media/${encodeURIComponent(pk)}${thumb ? '?thumb=1' : load ? '?load=1' : ''}`,
    sized: (pk: MessagePK, width: number) =>
      `/wz-media/${encodeURIComponent(pk)}?w=${Math.max(1, Math.round(width))}`,
    soundUrl: (pk: MessagePK) => `/wz-media/${encodeURIComponent(pk)}?part=sound`,
    avatarUrl: (jid: JID, full = false) =>
      `/wz-avatar/${encodeURIComponent(jid)}${full ? '?full=1' : ''}`,
    canAttach: true,
    saveAs: async (pk: MessagePK): Promise<string | null> => (await Media.SaveAs(pk)) || null,
    copy: (pk: MessagePK) => Media.Copy(pk),
    saveAvatar: async (jid: JID, name: string): Promise<string | null> =>
      (await Media.SaveAvatar(jid, name)) || null,
    copyAvatar: (jid: JID) => Media.CopyAvatar(jid),
    reveal: (pk: MessagePK) => Media.Reveal(pk),
  };

  settings = {
    get: async (): Promise<AppSettings> => {
      const stored = await Settings.Get(SETTINGS_KEY);
      // first launch in the desktop app: nothing in Go yet, so take over what the mock had
      if (stored == null) return this.mock.settings.get();
      return withDefaults(stored);
    },
    set: (s: AppSettings): Promise<void> => Settings.Set(SETTINGS_KEY, s),
  };

  calls = {
    list: async (): Promise<Call[]> => as<Call[]>((await Calls.List()) ?? []),
    decline: (id: string) => Calls.Decline(id),
    seen: () => Calls.Seen(),
    missed: () => Calls.Missed(),
    clear: () => Calls.Clear(),
  };

  storage = {
    usage: async (): Promise<StorageUsage> => as<StorageUsage>(await Storage.Usage()),
    clear: (jid: JID, olderThanDays: number, kinds: StorageKind[]) =>
      Storage.Clear(jid, olderThanDays, kinds),
  };

  sounds = {
    list: async (): Promise<SoundLibrary> => {
      const l = await Sounds.List();
      return {
        sounds: (l.sounds ?? []) as SoundInfo[],
        stickers: (l.stickers ?? {}) as Record<string, string>,
      };
    },
    add: async (name: string, wav: Blob): Promise<SoundInfo> =>
      as<SoundInfo>(await Sounds.Add(name, await blobB64(wav))),
    rename: (id: string, name: string) => Sounds.Rename(id, name),
    remove: (id: string) => Sounds.Remove(id),
    preview: (id: string) => Sounds.Preview(id),
    url: (id: string) => `/wz-sound/${encodeURIComponent(id)}`,
    setStickerSound: (key: string, id: string) => Sounds.SetStickerSound(key, id),
    setChatSound: (jid: JID, id: string) => Sounds.SetChatSound(jid, id),
  };

  startup = {
    get: async (): Promise<StartupState> => as<StartupState>(await Startup.Get()),
    setAutostart: (on: boolean, tray: boolean) => Startup.SetAutostart(on, tray),
    createShortcut: () => Startup.CreateShortcut(),
  };

  hidden = {
    hasPassword: () => Hidden.HasPassword(),
    setPassword: (old: string, password: string) => Hidden.SetPassword(old, password),
    check: (password: string) => Hidden.Check(password),
    setHidden: (jid: JID, hidden: boolean) => Hidden.SetHidden(jid, hidden),
    turnOff: (password: string) => Hidden.TurnOff(password),
  };

  voice = {
    state: async (): Promise<VoiceState> => (await Voice.State()) as VoiceState,
    install: (model: string) => Voice.Install(model),
    remove: () => Voice.Remove(),
    transcribe: (pk: MessagePK, wav: string, lang: string) => Voice.Transcribe(pk, wav, lang),
  };

  backup = {
    create: (password: string) => Backup.Create(password),
    restore: (password: string) => Backup.Restore(password),
  };

  lock = {
    state: async (): Promise<LockState> => (await Lock.State()) as LockState,
    unlock: (password: string) => Lock.Unlock(password),
    lock: () => Lock.Lock(),
    touch: () => Lock.Touch(),
    setPassword: (old: string, password: string) => Lock.SetPassword(old, password),
    disable: (password: string) => Lock.Disable(password),
    setAutoLock: (minutes: number) => Lock.SetAutoLock(minutes),
    setEncrypted: (on: boolean, password: string) => Lock.SetEncrypted(on, password),
  };

  accounts = {
    list: async (): Promise<Account[]> => ((await Accounts.List()) ?? []) as Account[],
    add: () => Accounts.Add(),
    switch: (id: string) => Accounts.Switch(id),
    rename: (id: string, label: string) => Accounts.Rename(id, label),
    remove: (id: string) => Accounts.Remove(id),
    feed: async (): Promise<FeedChat[]> =>
      ((await Accounts.Feed()) ?? []).map((f) => ({ ...f, chat: as<Chat>(f.chat) })),
    messages: async (
      id: string,
      jid: JID,
      beforePk: MessagePK | null,
      limit: number,
    ): Promise<MessagePage> => {
      const page = await Accounts.Messages(id, jid, beforePk ?? '', limit);
      return { messages: (page.messages ?? []).map(message), hasMore: page.hasMore };
    },
    sendText: async (id: string, jid: JID, text: string) =>
      message(await Accounts.SendText(id, jid, text)),
    markRead: (id: string, jid: JID) => Accounts.ReadChat(id, jid),
    takePending: async () => {
      const p = await Accounts.TakePending();
      return p ? { chatJid: p.chatJid, pk: p.pk, reply: p.reply } : null;
    },
  };

  updates = {
    check: async (): Promise<UpdateInfo> => as<UpdateInfo>(await Updates.Check()),
    install: () => Updates.Install(),
  };

  news = {
    fetch: async (): Promise<NewsItem[]> => ((await News.Fetch()) ?? []) as NewsItem[],
  };

  system = {
    version: () => System.Version(),
    platform: () => System.Platform(),
    isSafeMode: () => System.IsSafeMode(),
    bootOK: () => System.BootOK(),
    openExternal: (url: string) => System.OpenExternal(url),
    openConfigFolder: (kind: ConfigFolder) => System.OpenConfigFolder(kind),
  };

  systemTheme = {
    get: async (): Promise<SystemPalette> => normalizePalette(await SystemTheme.Get()),
  };

  userThemes = {
    list: async (): Promise<UserTheme[]> => (await Themes.List()) ?? [],
    read: (file: string) => Themes.ReadCSS(file),
    save: async (file: string, css: string): Promise<UserTheme> => await Themes.SaveCSS(file, css),
    remove: (file: string) => Themes.DeleteCSS(file),
    href: (file: string, hash: string) => this.mock.userThemes.href(file, hash),
    packages: async (): Promise<UserThemePackage[]> =>
      ((await Themes.Packages()) ?? []).map((p) => ({
        error: p.error,
        css: (p.css ?? {}) as Record<string, string>,
        manifest: {
          ...p.manifest,
          layout: (p.manifest.layout || undefined) as 'panels' | 'rail' | undefined,
          modules: (p.manifest.modules ?? []).map((m) => ({
            ...m,
            default: m.default ?? undefined,
          })),
        },
      })),
    pickWallpaper: async (): Promise<string | null> => (await Themes.PickWallpaper()) || null,
    wallpaperUrl: (rel: string) => this.mock.userThemes.wallpaperUrl(rel),
  };

  window = {
    setTheme: (dark: boolean, background: string) => Window.SetTheme(dark, background),
    setUnread: (count: number) => Window.SetUnread(count),
    openChat: (jid: JID, name: string) => Window.OpenChat(jid, name),
  };

  on<E extends BackendEventName>(event: E, handler: (payload: BackendEvents[E]) => void) {
    return Events.On(event, (e) => {
      let data: unknown = e.data;
      if (event === WZ_EVENTS.systemThemeChanged) data = normalizePalette(e.data as GoPalette);
      else if (event === 'msg:batch')
        data = { messages: ((e.data as Go.MsgBatchEvent).messages ?? []).map(message) };
      else if (event === 'msg:reaction') {
        const r = e.data as Go.MsgReactionEvent;
        data = { ...r, reactions: r.reactions ?? [] };
      }
      handler(data as BackendEvents[E]);
    });
  }
}
