import type { Backend } from '../backend';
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
  ExportOptions,
  GroupEvent,
  SharedKind,
  Profile,
  ConnState,
  Contact,
  EditVersion,
  GhostSettings,
  JID,
  Message,
  MessagePK,
  MessagePage,
  Reaction,
  SearchHit,
  LocationDraft,
  EventDraft,
  SoundInfo,
  SoundLibrary,
  StartupState,
  Account,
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
  GroupMember,
  GroupSettings,
  GroupSettingKey,
  JoinRequest,
  UpdateInfo,
  NewsItem,
  CommunityGroup,
  ScheduledMessage,
} from '../types';
import { buildChatInfo, createMockDB, preview, refreshChatPreview, type MockDB } from './data';
import { DEFAULT_GHOST, withDefaults } from '../defaults';
import type { SystemPalette } from '../events';
import type { UserTheme } from '../types';
import { Emitter } from './emitter';
import { phoneDigits } from '../../lib/phone';
import { Simulator } from './simulator';
import { encodeWav } from '../../lib/wav';

// a short WAV of these notes (Hz), for the mock's sounds; loud ones too, like some stickers
function toneUrl(freqs: number[], gain = 0.5, step = 0.12): string {
  const rate = 22050;
  const len = Math.round((step * freqs.length + 0.3) * rate);
  const out = new Float32Array(len);
  freqs.forEach((f, n) => {
    const start = Math.round(n * step * rate);
    for (let i = 0; start + i < len; i++) {
      const t = i / rate;
      out[start + i] += gain * Math.exp(-t * 8) * Math.sin(2 * Math.PI * f * t);
    }
  });
  return URL.createObjectURL(new Blob([encodeWav(out, rate) as BlobPart], { type: 'audio/wav' }));
}

const MOCK_BUILTIN_SOUNDS: [string, string, number[]][] = [
  ['chime', 'Chime', [1318, 1760]],
  ['pop', 'Pop', [720]],
  ['ding', 'Ding', [1046]],
  ['bubble', 'Bubble', [380, 520]],
  ['marimba', 'Marimba', [1046, 1318, 1568]],
  ['soft', 'Soft', [659, 880]],
  ['pluck', 'Pluck', [659, 988]],
  ['glass', 'Glass', [880, 1318]],
];

// Browsers don't expose the OS accent, so "Use system accent" gets a calm blue here.
export const MOCK_SYSTEM_ACCENT = '#4a6fa5';

const darkQuery = (): MediaQueryList | null =>
  typeof window !== 'undefined' && window.matchMedia
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : null;

function browserPalette(): SystemPalette {
  const q = darkQuery();
  return {
    source: 'browser',
    scheme: q ? (q.matches ? 'dark' : 'light') : 'none',
    accent: MOCK_SYSTEM_ACCENT,
    accentFg: '#ffffff',
    raw: {},
  };
}

export interface DevControls {
  simulateScan(): void;
  setDemo(on: boolean): void;
  isDemo(): boolean;
  setConnState(state: ConnState): void;
}

export interface MockOptions {
  latency?: [number, number];
  persist?: boolean;
  now?: number;
}

const STORE_KEY = 'wz.mock';
const QR_TTL = 20_000;

const clone = <T>(v: T): T => structuredClone(v);

function readStore(): Partial<{
  loggedIn: boolean;
  settings: AppSettings;
  ghost: GhostSettings;
  profile: Profile;
}> {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}');
  } catch {
    return {};
  }
}

// a picture for the preview's link cards: a gradient in a colour from the host's name
function mockLinkImage(host: string): string {
  let h = 0;
  for (const ch of host) h = (h * 31 + ch.charCodeAt(0)) % 360;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="168"><defs><linearGradient id="g" x2="1" y2="1"><stop offset="0" stop-color="hsl(${h} 70% 60%)"/><stop offset="1" stop-color="hsl(${(h + 60) % 360} 70% 45%)"/></linearGradient></defs><rect width="320" height="168" fill="url(#g)"/><text x="24" y="100" font-family="sans-serif" font-size="34" fill="white">${host}</text></svg>`;
  return 'data:image/svg+xml;base64,' + btoa(svg);
}

export class MockBackend implements Backend {
  readonly kind = 'mock' as const;
  readonly db: MockDB;
  private emitter = new Emitter();
  private auth_: AuthStatus = { state: 'logged-out', me: null };
  private conn_: ConnState = 'offline';
  private settings_: AppSettings;
  private ghost_: GhostSettings;
  private profile_: Profile;
  private byPk = new Map<MessagePK, Message>();
  private qrTimer: number | undefined;
  private loginTimer: number | undefined;
  private simulator: Simulator;
  // chat the user last opened, the simulator prefers it so events are visible
  focusChat: JID | null = null;
  private lists_: ChatList[] = [];
  private nextListId = 1;
  private blocked = new Set<JID>();
  private groupSettings = new Map<JID, GroupSettings>();
  // admin changes and descriptions made in the preview, over the generated data
  private admins = new Map<JID, Map<JID, boolean>>();
  private descriptions = new Map<JID, string>();
  // the browser preview gets one missed call and one declined, to show the log
  private calls_: Call[] = [];
  // the browser preview keeps attachments as blobs; sent photos stay viewable for the session
  private uploads = new Map<string, { item: Attachment; blob: Blob; url: string }>();
  private sentUrls = new Map<MessagePK, string>();

  constructor(private opts: MockOptions = {}) {
    this.db = createMockDB(opts.now);
    for (const list of this.db.messages.values()) for (const m of list) this.byPk.set(m.pk, m);
    const stored = opts.persist ? readStore() : {};
    this.settings_ = withDefaults(stored.settings);
    this.ghost_ = { ...DEFAULT_GHOST, ...stored.ghost };
    this.profile_ = {
      name: 'Alex Brandt',
      about: 'Available',
      phone: this.db.me.phone,
      ...stored.profile,
    };
    if (stored.loggedIn) {
      this.auth_ = { state: 'logged-in', me: this.db.me };
      window.setTimeout(() => this.setConn('connected'), 700);
    }
    this.simulator = new Simulator(this);
    darkQuery()?.addEventListener('change', () =>
      this.emit('wz:systheme:changed', browserPalette()),
    );
  }

  private wait(): Promise<void> {
    const [min, max] = this.opts.latency ?? [50, 300];
    if (max <= 0) return Promise.resolve();
    return new Promise((r) => setTimeout(r, min + Math.random() * (max - min)));
  }

  private save(): void {
    if (!this.opts.persist) return;
    localStorage.setItem(
      STORE_KEY,
      JSON.stringify({
        loggedIn: this.auth_.state === 'logged-in',
        settings: this.settings_,
        ghost: this.ghost_,
        profile: this.profile_,
      }),
    );
  }

  emit<E extends BackendEventName>(event: E, payload: BackendEvents[E]): void {
    this.emitter.emit(event, payload);
  }

  on<E extends BackendEventName>(event: E, handler: (p: BackendEvents[E]) => void) {
    return this.emitter.on(event, handler);
  }

  get currentSettings(): AppSettings {
    return this.settings_;
  }

  getByPk(pk: MessagePK): Message | undefined {
    return this.byPk.get(pk);
  }

  private setAuth(next: AuthStatus): void {
    this.auth_ = next;
    this.save();
    this.emit('auth:state', clone(next));
  }

  private setConn(state: ConnState): void {
    this.conn_ = state;
    this.emit('conn:state', { state });
  }

  private emitQR(): void {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    let code = '2@';
    for (let i = 0; i < 48; i++) code += chars[Math.floor(Math.random() * chars.length)];
    this.emit('auth:qr', { code, expiresIn: QR_TTL });
  }

  private completeLogin(): void {
    window.clearInterval(this.qrTimer);
    window.clearTimeout(this.loginTimer);
    // a timer left from a QR started again after the click must not log in a second time
    if (this.auth_.state !== 'qr' && this.auth_.state !== 'pairing') return;
    this.setAuth({ state: 'logging-in', me: null });
    this.setConn('connecting');
    window.setTimeout(() => {
      this.setAuth({ state: 'logged-in', me: this.db.me });
      this.setConn('connected');
    }, 1200);
  }

  readonly dev: DevControls = {
    simulateScan: () => {
      this.completeLogin();
    },
    setDemo: (on) => (on ? this.simulator.start() : this.simulator.stop()),
    isDemo: () => this.simulator.running,
    setConnState: (s) => this.setConn(s),
  };

  auth = {
    getState: async (): Promise<AuthStatus> => {
      await this.wait();
      return clone(this.auth_);
    },
    getConnState: async (): Promise<ConnState> => this.conn_,
    startQRLogin: async (): Promise<void> => {
      await this.wait();
      // already logging in (the code was clicked while this call waited): nothing to start
      if (this.auth_.state === 'logging-in' || this.auth_.state === 'logged-in') return;
      window.clearInterval(this.qrTimer);
      this.setAuth({ state: 'qr', me: null });
      this.emitQR();
      this.qrTimer = window.setInterval(() => this.emitQR(), QR_TTL);
      window.clearTimeout(this.loginTimer);
      // long enough to see one QR refresh; clicking the code logs in right away
      this.loginTimer = window.setTimeout(() => this.completeLogin(), 25_000);
    },
    pairWithPhone: async (phone: string): Promise<string> => {
      await this.wait();
      if (phone.replace(/\D/g, '').length < 8) throw new Error('Phone number looks too short');
      window.clearInterval(this.qrTimer);
      this.setAuth({ state: 'pairing', me: null });
      const chars = 'ABCDEFGHJKLMNPQRSTVWXYZ23456789';
      let code = '';
      for (let i = 0; i < 8; i++) code += chars[Math.floor(Math.random() * chars.length)];
      window.clearTimeout(this.loginTimer);
      this.loginTimer = window.setTimeout(() => this.completeLogin(), 8_000);
      return code;
    },
    // wipe has nothing to delete here: the mock regenerates its data on every load
    logout: async (_wipe?: boolean): Promise<void> => {
      await this.wait();
      this.simulator.stop();
      window.clearInterval(this.qrTimer);
      window.clearTimeout(this.loginTimer);
      this.setConn('offline');
      this.setAuth({ state: 'logged-out', me: null });
    },
  };

  chats = {
    listChats: async (): Promise<Chat[]> => {
      await this.wait();
      return clone([...this.db.chats.values()]);
    },
    markRead: async (jid: JID): Promise<void> => {
      this.focusChat = jid;
      const chat = this.db.chats.get(jid);
      if (!chat || chat.unread === 0) return;
      await this.wait();
      chat.unread = 0;
      this.emit('chat:update', { chat: clone(chat) });
    },
    setPinned: (jid: JID, pinned: boolean) => this.patchChat(jid, { pinned }),
    setArchived: (jid: JID, archived: boolean) => this.patchChat(jid, { archived }),
    setMuted: (jid: JID, muted: boolean) => this.patchChat(jid, { muted }),
    getInfo: async (jid: JID): Promise<ChatInfo> => {
      await this.wait();
      const chat = this.db.chats.get(jid);
      if (!chat) {
        // a group member we never wrote to
        const member = [...this.db.members.values()].flat().find((m) => m.jid === jid);
        return {
          jid,
          name: member?.name ?? '+' + jid.split('@')[0],
          about: 'Hey there! I am using WhatsApp.',
          phone: '+' + jid.split('@')[0],
          mediaCount: 0,
          docCount: 0,
          linkCount: 0,
          recentMedia: [],
          deletedKept: 0,
          edited: 0,
          noChat: true,
          blocked: this.blocked.has(jid),
        };
      }
      const info = buildChatInfo(this.db, jid);
      const over = this.admins.get(jid);
      if (info.members && over)
        info.members = info.members.map((m) =>
          over.has(m.jid) ? { ...m, isAdmin: !!over.get(m.jid) } : m,
        );
      if (this.descriptions.has(jid)) info.about = this.descriptions.get(jid) ?? '';
      return clone({
        ...info,
        name: chat.name,
        blocked: this.blocked.has(jid),
        group: chat.isGroup ? this.groupSettingsOf(jid, info.members ?? []) : undefined,
      });
    },
    setTyping: async (): Promise<void> => undefined,
    open: async (jid: JID): Promise<Chat> => {
      await this.wait();
      let chat = this.db.chats.get(jid);
      if (!chat) {
        const member = [...this.db.members.values()].flat().find((m) => m.jid === jid);
        chat = {
          jid,
          name: member?.name ?? '+' + jid.split('@')[0],
          isGroup: false,
          pinned: false,
          archived: false,
          muted: false,
          unread: 0,
          lastMessage: null,
          lastActivity: Date.now(),
        };
        this.db.chats.set(jid, chat);
        this.db.messages.set(jid, []);
      }
      return clone(chat);
    },
    setFavorite: (jid: JID, favorite: boolean) => this.patchChat(jid, { favorite }),
    clear: async (jid: JID): Promise<void> => {
      await this.wait();
      const chat = this.db.chats.get(jid);
      if (!chat) return;
      this.db.messages.set(jid, []);
      chat.lastMessage = null;
      chat.unread = 0;
      this.emit('chat:cleared', { jid });
      this.emit('chat:update', { chat: clone(chat) });
    },
    delete: async (jid: JID): Promise<void> => {
      await this.wait();
      this.db.chats.delete(jid);
      this.db.messages.delete(jid);
      this.emit('chat:removed', { jid });
    },
    setBlocked: async (jid: JID, blocked: boolean): Promise<void> => {
      await this.wait();
      if (blocked) this.blocked.add(jid);
      else this.blocked.delete(jid);
      this.emit('blocklist:changed', { jids: [jid] });
    },
    communityGroups: async (jid: JID): Promise<CommunityGroup[]> => {
      await this.wait();
      const mine = [...this.db.chats.values()]
        .filter((c) => c.community?.jid === jid)
        .map((c) => ({ jid: c.jid, name: c.name, isAnnounce: !!c.isAnnounce, joined: true }));
      return [
        ...mine,
        { jid: 'mock-garden@g.us', name: 'Garden club', isAnnounce: false, joined: false },
      ];
    },
    syncChannels: async (): Promise<void> => undefined,
    refreshChannel: async (): Promise<boolean> => false,
    followChannel: async (link: string): Promise<Chat> => {
      await this.wait();
      if (!/whatsapp\.com\/channel\/\w+|@newsletter$/.test(link))
        throw new Error('that isn’t a WhatsApp channel link (whatsapp.com/channel/…)');
      const jid = link.endsWith('@newsletter') ? link : '120363999999999999@newsletter';
      const chat: Chat = this.db.chats.get(jid) ?? {
        jid,
        name: 'Daily Space Photos',
        isGroup: false,
        pinned: false,
        archived: false,
        muted: false,
        unread: 0,
        lastMessage: null,
        lastActivity: Date.now(),
        channel: { followers: 48_200, verified: false, role: 'subscriber' },
      };
      chat.channel = { ...chat.channel!, role: 'subscriber' };
      this.db.chats.set(jid, chat);
      if (!this.db.messages.has(jid)) this.db.messages.set(jid, []);
      this.emit('chat:update', { chat: clone(chat) });
      return clone(chat);
    },
    unfollowChannel: async (jid: JID): Promise<void> => {
      await this.wait();
      const chat = this.db.chats.get(jid);
      if (!chat?.channel) return;
      chat.channel = { ...chat.channel, role: '' };
      this.emit('chat:update', { chat: clone(chat) });
    },
    setDisappearing: async (jid: JID, seconds: number): Promise<void> => {
      await this.wait();
      const chat = this.db.chats.get(jid);
      if (!chat) return;
      chat.disappearing = seconds || undefined;
      this.emit('chat:update', { chat: clone(chat) });
    },
    leave: async (jid: JID): Promise<void> => {
      await this.wait();
      const chat = this.db.chats.get(jid);
      if (chat) this.emit('chat:update', { chat: clone(chat) });
    },
    createGroup: async (
      name: string,
      members: JID[],
      photo: string,
      _adminsShare: boolean,
    ): Promise<CreatedGroup> => {
      await this.wait();
      if (!name.trim()) throw new Error('the group needs a name');
      const jid = `mock-new-${Date.now()}@g.us`;
      const people = members.map((m) => ({
        jid: m,
        name: this.db.chats.get(m)?.name ?? '+' + m.split('@')[0],
      }));
      // the third one's privacy settings keep strangers from adding them
      const failed: AddResult[] = people
        .filter((_, i) => i === 2)
        .map((p) => ({ ...p, added: false, reason: 'privacy' }));
      this.db.members.set(jid, [
        { jid: this.db.me.jid, name: 'You' },
        ...people.filter((_, i) => i !== 2),
      ]);
      const chat: Chat = {
        jid,
        name: name.trim(),
        isGroup: true,
        memberCount: people.length + 1 - failed.length,
        pinned: false,
        archived: false,
        muted: false,
        unread: 0,
        lastMessage: null,
        lastActivity: Date.now(),
      };
      void photo;
      this.admins.set(jid, new Map([[this.db.me.jid, true]]));
      this.db.chats.set(jid, chat);
      this.emit('chat:update', { chat: clone(chat) });
      return { chat: clone(chat), failed };
    },
    addMembers: async (group: JID, members: JID[]): Promise<AddResult[]> => {
      await this.wait();
      const list = this.db.members.get(group) ?? [];
      const out: AddResult[] = [];
      for (const jid of members) {
        const chat = this.db.chats.get(jid);
        const name = chat?.name ?? '+' + jid.split('@')[0];
        // every third one has privacy settings that keep strangers from adding them
        if (out.length % 3 === 2) {
          out.push({ jid, name, added: false, reason: 'privacy' });
          continue;
        }
        if (!list.some((m) => m.jid === jid)) list.push({ jid, name });
        out.push({ jid, name, added: true });
      }
      this.db.members.set(group, list);
      return out;
    },
    setAdmin: async (group: JID, member: JID, admin: boolean): Promise<void> => {
      await this.wait();
      const over = this.admins.get(group) ?? new Map<JID, boolean>();
      over.set(member, admin);
      this.admins.set(group, over);
    },
    setGroupName: async (group: JID, name: string): Promise<void> => {
      await this.wait();
      if (!name.trim()) throw new Error('The group needs a name');
      this.patchChat(group, { name: name.trim() });
    },
    setGroupDescription: async (group: JID, description: string): Promise<void> => {
      await this.wait();
      this.descriptions.set(group, description.trim());
    },
    setGroupPhoto: async (): Promise<void> => {
      await this.wait();
      throw new Error('Group photos change in the desktop app');
    },
    inviteLink: async (group: JID, reset: boolean): Promise<string> => {
      await this.wait();
      const seed = (group.split('@')[0] + (reset ? Date.now() : '')).slice(-10);
      return 'https://chat.whatsapp.com/Demo' + seed;
    },
    setGroupSetting: async (group: JID, key: GroupSettingKey, on: boolean): Promise<void> => {
      await this.wait();
      const s = this.groupSettingsOf(group, buildChatInfo(this.db, group).members ?? []);
      const field = key === 'approval' ? 'joinApproval' : key;
      this.groupSettings.set(group, { ...s, [field]: on });
    },
    joinRequests: async (group: JID): Promise<JoinRequest[]> => {
      await this.wait();
      const s = this.groupSettingsOf(group, buildChatInfo(this.db, group).members ?? []);
      if (!s.joinApproval) return [];
      return [
        {
          jid: '4915112345678@s.whatsapp.net',
          name: '+49 151 12345678',
          phone: '+4915112345678',
          at: Date.now() - 3_600_000,
        },
      ];
    },
    answerJoinRequests: async (): Promise<void> => {
      await this.wait();
    },
    blocked: async (): Promise<Contact[]> => {
      await this.wait();
      return [...this.blocked].map((jid) => ({
        jid,
        name: this.db.chats.get(jid)?.name ?? '+' + jid.split('@')[0],
        phone: '+' + jid.split('@')[0],
      }));
    },
    removeMember: async (group: JID, member: JID): Promise<void> => {
      await this.wait();
      const list = this.db.members.get(group);
      if (list)
        this.db.members.set(
          group,
          list.filter((m) => m.jid !== member),
        );
    },
    groupEvents: async (jid: JID): Promise<GroupEvent[]> => {
      await this.wait();
      const members = this.db.members.get(jid) ?? [];
      const day = 86_400_000;
      const now = Date.now();
      const admin = members[0];
      if (!admin) return [];
      const out: GroupEvent[] = members.slice(1, 6).map((m, i) => ({
        at: now - (i + 1) * 3 * day,
        kind: i % 3 === 2 ? 'join' : 'add',
        actorJid: i % 3 === 2 ? m.jid : admin.jid,
        actorName: i % 3 === 2 ? m.name : admin.name,
        targetJid: m.jid,
        targetName: m.name,
      }));
      out.push({
        at: now - 40 * day,
        kind: 'create',
        actorJid: admin.jid,
        actorName: admin.name,
        targetJid: '',
        targetName: '',
      });
      return out;
    },
    setActive: async (): Promise<void> => undefined,
    lists: async (): Promise<ChatList[]> => clone(this.lists_),
    createList: async (name: string): Promise<ChatList> => {
      await this.wait();
      const n = name.trim().slice(0, 40);
      if (!n) throw new Error('A list needs a name');
      const l = { id: this.nextListId++, name: n, position: this.lists_.length };
      this.lists_.push(l);
      return clone(l);
    },
    renameList: async (id: number, name: string): Promise<void> => {
      await this.wait();
      const l = this.lists_.find((x) => x.id === id);
      if (!l || !name.trim()) throw new Error('A list needs a name');
      l.name = name.trim().slice(0, 40);
    },
    deleteList: async (id: number): Promise<void> => {
      await this.wait();
      this.lists_ = this.lists_.filter((l) => l.id !== id);
      for (const c of this.db.chats.values()) {
        if (c.lists?.includes(id)) {
          c.lists = c.lists.filter((x) => x !== id);
          this.emit('chat:update', { chat: clone(c) });
        }
      }
    },
    setInList: async (id: number, jid: JID, inList: boolean): Promise<void> => {
      const c = this.db.chats.get(jid);
      if (!c) return;
      const cur = new Set(c.lists ?? []);
      if (inList) cur.add(id);
      else cur.delete(id);
      await this.patchChat(jid, { lists: [...cur].sort((a, b) => a - b) });
    },
  };

  private sched: ScheduledMessage[] = [];
  private schedTimer = 0;

  private async sendScheduled(s: ScheduledMessage): Promise<void> {
    this.sched = this.sched.filter((x) => x.id !== s.id);
    const m = await this.messages.sendText(s.chatJid, s.text, s.replyToPk);
    this.emit('msg:batch', { messages: [m] });
    this.emit('scheduled:changed', { chatJid: s.chatJid });
  }

  private watchScheduled(): void {
    if (this.schedTimer) return;
    this.schedTimer = window.setInterval(() => {
      for (const s of this.sched.filter((x) => x.sendAt <= Date.now())) void this.sendScheduled(s);
      if (this.sched.length === 0) {
        window.clearInterval(this.schedTimer);
        this.schedTimer = 0;
      }
    }, 2000);
  }

  // one of our own messages, sent like text is
  private async own(jid: JID, extra: Partial<Message>): Promise<Message> {
    await this.wait();
    const m: Message = {
      pk: String(this.db.nextPk++),
      id: `3EB0OUT${this.db.nextPk}`,
      chatJid: jid,
      senderJid: this.db.me.jid,
      senderName: this.db.me.name,
      fromMe: true,
      timestamp: Date.now(),
      kind: 'text',
      text: '',
      status: 'pending',
      reactions: [],
      ...extra,
    };
    this.insert(m);
    this.progressStatus(m);
    return clone(m);
  }

  contacts = {
    list: async (): Promise<Contact[]> => {
      await this.wait();
      return [...this.db.chats.values()]
        .filter((c) => !c.isGroup)
        .map((c) => ({ jid: c.jid, name: c.name, phone: '+' + c.jid.split('@')[0] }));
    },
    // every valid number "is on WhatsApp" in the preview
    lookup: async (phone: string): Promise<Contact> => {
      await this.wait();
      const d = phoneDigits(phone);
      if (!d) throw new Error('Enter the number with its country code, like +49 151 2345678');
      return { jid: d + '@s.whatsapp.net', name: '+' + d, phone: '+' + d };
    },
  };

  notifications = {
    available: async (): Promise<boolean> => false,
    test: async (): Promise<void> => {
      throw new Error('Desktop notifications work in the desktop app');
    },
  };

  export = {
    run: async (_opts: ExportOptions): Promise<string | null> => {
      throw new Error('Exporting chats works in the desktop app');
    },
    cancel: async (): Promise<void> => undefined,
    open: async (): Promise<void> => undefined,
  };

  // mock media are placeholders, except photos sent in this session
  media = {
    url: (pk: MessagePK): string => this.sentUrls.get(pk) ?? '',
    sized: (pk: MessagePK): string => this.sentUrls.get(pk) ?? '',
    // the demo's audio sticker is deliberately loud
    soundUrl: (pk: MessagePK): string =>
      this.byPk.get(pk)?.media?.sound
        ? (this.stickerTone ??= toneUrl([220, 330, 440, 330], 1, 0.2))
        : '',
    avatarUrl: (): string => '',
    saveAs: async (): Promise<string | null> => {
      throw new Error('Saving files works in the desktop app');
    },
    saveAvatar: async (): Promise<string | null> => {
      throw new Error('Saving works in the desktop app');
    },
    copyAvatar: async (): Promise<void> => {
      throw new Error('Copying works in the desktop app');
    },
    copy: async (): Promise<void> => {
      throw new Error('Copying files works in the desktop app');
    },
    reveal: async (): Promise<void> => undefined,
    canAttach: false,
  };

  profile = {
    get: async (): Promise<Profile> => {
      await this.wait();
      return clone(this.profile_);
    },
    setName: async (name: string): Promise<void> => {
      await this.wait();
      const n = name.trim();
      if (!n) throw new Error("Name can't be empty");
      this.profile_ = { ...this.profile_, name: n.slice(0, 25) };
      this.save();
    },
    setAbout: async (about: string): Promise<void> => {
      await this.wait();
      this.profile_ = { ...this.profile_, about: about.trim().slice(0, 139) };
      this.save();
    },
  };

  private async patchChat(jid: JID, patch: Partial<Chat>): Promise<void> {
    await this.wait();
    const chat = this.db.chats.get(jid);
    if (!chat) throw new Error(`unknown chat ${jid}`);
    Object.assign(chat, patch);
    this.emit('chat:update', { chat: clone(chat) });
  }

  messages = {
    getMessages: async (
      jid: JID,
      beforePk: MessagePK | null,
      limit: number,
    ): Promise<MessagePage> => {
      await this.wait();
      const list = this.db.messages.get(jid) ?? [];
      let end = list.length;
      if (beforePk) {
        const i = list.findIndex((m) => m.pk === beforePk);
        if (i >= 0) end = i;
      }
      const start = Math.max(0, end - limit);
      return { messages: clone(list.slice(start, end)), hasMore: start > 0 };
    },
    changes: async (
      kind: ChangeKind,
      before: { at: number; pk: MessagePK } | null,
      limit: number,
    ): Promise<ChangePage> => {
      await this.wait();
      const all: ChangeItem[] = [];
      for (const [jid, list] of this.db.messages) {
        const chat = this.db.chats.get(jid);
        for (const m of list) {
          const deleted = !!m.deleted && !m.contentUnknown;
          const edited = !!m.editedAt && !m.deleted;
          if ((deleted && kind !== 'edited') || (edited && kind !== 'deleted'))
            all.push({
              chatJid: jid,
              chatName: chat?.name ?? jid,
              message: clone(m),
              change: deleted ? 'deleted' : 'edited',
              at: deleted ? m.deleted!.at : m.editedAt!,
            });
        }
      }
      all.sort((a, b) => b.at - a.at || Number(b.message.pk) - Number(a.message.pk));
      const start = before
        ? all.findIndex(
            (it) =>
              it.at < before.at ||
              (it.at === before.at && Number(it.message.pk) < Number(before.pk)),
          )
        : 0;
      const rest = start < 0 ? [] : all.slice(start);
      return { items: rest.slice(0, limit), hasMore: rest.length > limit };
    },
    // made up from the message's status: everyone read it, or some got it, or nobody yet
    receipts: async (pk: MessagePK): Promise<MessageReceipts> => {
      await this.wait();
      const m = this.byPk.get(pk);
      if (!m) throw new Error('no such message');
      const chat = this.db.chats.get(m.chatJid);
      const others = chat?.isGroup
        ? (this.db.members.get(m.chatJid) ?? [])
        : [{ jid: m.chatJid, name: chat?.name ?? m.chatJid }];
      return {
        people: others.map((p, i) => {
          const delivered =
            m.status === 'read' || m.status === 'delivered' ? m.timestamp + 2_000 + i * 900 : 0;
          const read =
            m.status === 'read' || (m.status === 'delivered' && i % 3 === 0 && chat?.isGroup)
              ? m.timestamp + 60_000 + i * 45_000
              : 0;
          return { jid: p.jid, name: p.name, deliveredAt: delivered, readAt: read, playedAt: 0 };
        }),
      };
    },
    getEditHistory: async (pk: MessagePK): Promise<EditVersion[]> => {
      await this.wait();
      return clone(this.db.history.get(pk) ?? []);
    },
    linkPreview: async (url: string): Promise<LinkPreview> => {
      await this.wait();
      const href = url.startsWith('www.') ? `https://${url}` : url;
      const host = new URL(href).hostname.replace(/^www\./, '');
      return {
        url: href,
        title: host.split('.')[0].replace(/^./, (c) => c.toUpperCase()) + ' — ' + host,
        description: 'A page about ' + host + ', with a title, a description and a picture.',
        image: mockLinkImage(host),
      };
    },
    sendTextLink: async (
      jid: JID,
      text: string,
      replyToPk: MessagePK | undefined,
      mentions: JID[] | undefined,
      link: string,
    ): Promise<Message> => {
      const m = await this.messages.sendText(jid, text, replyToPk, mentions);
      m.link = await this.messages.linkPreview(link).catch(() => undefined);
      const stored = this.byPk.get(m.pk);
      if (stored) stored.link = m.link;
      return clone(m);
    },
    sendText: async (
      jid: JID,
      text: string,
      replyToPk?: MessagePK,
      mentions?: JID[],
    ): Promise<Message> => {
      await this.wait();
      const target = replyToPk ? this.byPk.get(replyToPk) : undefined;
      const members = this.db.members.get(jid) ?? [];
      const mentioned = (mentions ?? [])
        .map((j) => ({
          jid: j,
          token: j.split('@')[0],
          name: members.find((p) => p.jid === j)?.name ?? '',
        }))
        .filter((x) => text.includes('@' + x.token));
      const m: Message = {
        pk: String(this.db.nextPk++),
        id: `3EB0OUT${this.db.nextPk}`,
        chatJid: jid,
        senderJid: this.db.me.jid,
        senderName: this.db.me.name,
        fromMe: true,
        timestamp: Date.now(),
        kind: 'text',
        text,
        status: 'pending',
        disappearing: this.db.chats.get(jid)?.disappearing ? true : undefined,
        reactions: [],
        mentions: mentioned.length ? mentioned : undefined,
        replyTo: target && {
          pk: target.pk,
          senderName: target.senderName,
          fromMe: target.fromMe,
          kind: target.kind,
          text: preview(target),
        },
      };
      this.insert(m);
      this.progressStatus(m);
      return clone(m);
    },
    edit: async (pk: MessagePK, text: string): Promise<void> => {
      await this.wait();
      const m = this.byPk.get(pk);
      if (!m || !m.fromMe) throw new Error('can only edit own messages');
      this.applyEdit(m, text);
    },
    forward: async (pks: MessagePK[], jids: JID[]): Promise<number> => {
      await this.wait();
      if (jids.length > 5) throw new Error('You can forward to at most 5 chats at once');
      const src = pks
        .map((pk) => this.byPk.get(pk))
        .filter((m): m is Message => !!m && !m.deleted)
        .sort((a, b) => a.timestamp - b.timestamp);
      let n = 0;
      for (const jid of jids) {
        if (!this.db.messages.has(jid)) this.db.messages.set(jid, []);
        for (const s of src) {
          const m: Message = {
            ...clone(s),
            pk: String(this.db.nextPk++),
            id: `3EB0FWD${this.db.nextPk}`,
            chatJid: jid,
            senderJid: this.db.me.jid,
            senderName: this.db.me.name,
            fromMe: true,
            timestamp: Date.now() + n,
            status: 'pending',
            reactions: [],
            replyTo: undefined,
            editedAt: undefined,
            editCount: undefined,
            forwarded: (s.forwarded ?? 0) + 1,
          };
          this.insert(m);
          this.emit('msg:batch', { messages: [clone(m)] });
          this.progressStatus(m);
          n++;
        }
      }
      return n;
    },
    sendContacts: async (jid: JID, contacts: JID[]): Promise<Message> =>
      this.own(jid, {
        kind: 'contact',
        contacts: contacts.map((c) => {
          const n = c.split('@')[0];
          return {
            name: this.db.chats.get(c)?.name ?? '+' + n,
            phones: [{ number: '+' + n, label: 'cell', waid: n, jid: c }],
            emails: [],
          };
        }),
      }),
    sendLocation: async (jid: JID, p: LocationDraft): Promise<Message> =>
      this.own(jid, {
        kind: 'location',
        location: {
          lat: p.lat,
          lon: p.lon,
          name: p.name || undefined,
          address: p.address || undefined,
          live: false,
        },
      }),
    sendPoll: async (
      jid: JID,
      question: string,
      options: string[],
      multiple: boolean,
    ): Promise<Message> =>
      this.own(jid, {
        kind: 'poll',
        text: question,
        poll: {
          name: question,
          selectable: multiple ? 0 : 1,
          totalVoters: 0,
          options: options.map((name) => ({ name, votes: 0, mine: false, voters: [] })),
        },
      }),
    schedule: async (
      jid: JID,
      text: string,
      sendAt: number,
      replyToPk?: MessagePK,
    ): Promise<ScheduledMessage> => {
      await this.wait();
      if (sendAt <= Date.now()) throw new Error('pick a time in the future');
      const s: ScheduledMessage = {
        id: String(this.db.nextPk++),
        chatJid: jid,
        text,
        sendAt,
        replyToPk,
      };
      this.sched.push(s);
      this.sched.sort((a, b) => a.sendAt - b.sendAt);
      this.emit('scheduled:changed', { chatJid: jid });
      this.watchScheduled();
      return { ...s };
    },
    scheduled: async (jid: JID): Promise<ScheduledMessage[]> =>
      this.sched.filter((s) => !jid || s.chatJid === jid).map((s) => ({ ...s })),
    reschedule: async (id: string, text: string, sendAt: number): Promise<void> => {
      const s = this.sched.find((x) => x.id === id);
      if (!s) throw new Error('that scheduled message is gone');
      Object.assign(s, { text, sendAt, error: undefined });
      this.sched.sort((a, b) => a.sendAt - b.sendAt);
      this.emit('scheduled:changed', { chatJid: s.chatJid });
    },
    unschedule: async (id: string): Promise<void> => {
      const s = this.sched.find((x) => x.id === id);
      this.sched = this.sched.filter((x) => x.id !== id);
      if (s) this.emit('scheduled:changed', { chatJid: s.chatJid });
    },
    sendScheduledNow: async (id: string): Promise<void> => {
      const s = this.sched.find((x) => x.id === id);
      if (!s) throw new Error('that scheduled message is gone');
      await this.sendScheduled(s);
    },
    sendSpoiler: async (
      jid: JID,
      text: string,
      replyToPk?: MessagePK,
      mentions?: JID[],
    ): Promise<Message> => {
      const m = await this.messages.sendText(jid, text, replyToPk, mentions);
      const stored = this.byPk.get(m.pk);
      if (stored) stored.spoiler = true;
      return { ...clone(m), spoiler: true };
    },
    editEvent: async (pk: MessagePK, e: EventDraft): Promise<void> => {
      await this.wait();
      const m = this.byPk.get(pk);
      if (!m?.event || !m.fromMe) throw new Error('only events you created can be changed');
      m.event = {
        ...m.event,
        name: e.name,
        description: e.description || undefined,
        start: e.start,
        end: e.end || undefined,
        place: e.place || undefined,
        joinLink: e.joinLink || undefined,
      };
      m.text = '📅 ' + e.name;
      m.editedAt = Date.now();
      this.emit('msg:batch', { messages: [clone(m)] });
    },
    cancelEvent: async (pk: MessagePK): Promise<void> => {
      await this.wait();
      const m = this.byPk.get(pk);
      if (!m?.event || !m.fromMe) throw new Error('only events you created can be changed');
      m.event = { ...m.event, canceled: true };
      this.emit('msg:batch', { messages: [clone(m)] });
    },
    sendEvent: async (jid: JID, e: EventDraft): Promise<Message> =>
      this.own(jid, {
        kind: 'event',
        event: {
          name: e.name,
          description: e.description || undefined,
          start: e.start,
          end: e.end || undefined,
          place: e.place || undefined,
          joinLink: e.joinLink || undefined,
          canceled: false,
          call: false,
        },
      }),
    answer: async (pk: MessagePK, id: string): Promise<Message> => {
      const m = this.byPk.get(pk);
      const b = m?.business;
      if (!m || !b) throw new Error('Not a business message');
      const text =
        b.buttons.find((x) => x.kind === 'reply' && x.id === id)?.text ??
        b.list?.sections.flatMap((s) => s.rows).find((r) => r.id === id)?.title;
      if (!text) throw new Error("That button isn't in this message");
      return this.messages.sendText(m.chatJid, text, pk);
    },
    vote: async (pk: MessagePK, options: string[]): Promise<void> => {
      await this.wait();
      const m = this.byPk.get(pk);
      if (!m?.poll) throw new Error('Not a poll');
      for (const o of m.poll.options) {
        const was = o.mine;
        o.mine = options.includes(o.name);
        if (was !== o.mine) {
          o.votes += o.mine ? 1 : -1;
          o.voters = o.mine ? [...o.voters, 'You'] : o.voters.filter((v) => v !== 'You');
        }
      }
      const voters = new Set(m.poll.options.flatMap((o) => o.voters));
      m.poll.totalVoters = voters.size;
      this.emit('msg:batch', { messages: [clone(m)] });
    },
    played: async (): Promise<void> => undefined,
    deleteLocal: async (jid: JID, pks: MessagePK[]): Promise<void> => {
      await this.wait();
      const list = this.db.messages.get(jid);
      if (!list) return;
      const gone = new Set(pks);
      this.db.messages.set(
        jid,
        list.filter((m) => !gone.has(m.pk)),
      );
      for (const pk of pks) this.byPk.delete(pk);
      refreshChatPreview(this.db, jid, this.db.messages.get(jid)!);
      this.emit('msg:removed', { chatJid: jid, pks });
      this.emit('chat:update', { chat: clone(this.db.chats.get(jid)!) });
    },
    revoke: async (pk: MessagePK): Promise<void> => {
      await this.wait();
      const m = this.byPk.get(pk);
      if (!m || !m.fromMe) throw new Error('can only revoke own messages');
      this.applyRevoke(m, this.db.me.jid, this.db.me.name);
    },
    react: async (pk: MessagePK, emoji: string): Promise<Reaction[]> => {
      await this.wait();
      const m = this.byPk.get(pk);
      if (!m) throw new Error('unknown message');
      const prev = m.reactions.find((r) => r.mine);
      let next = m.reactions
        .map((r) => (r.mine ? { ...r, count: r.count - 1, mine: false } : r))
        .filter((r) => r.count > 0);
      // WA allows one reaction per person; same emoji again = remove
      if (prev?.emoji !== emoji) {
        const ex = next.find((r) => r.emoji === emoji);
        next = ex
          ? next.map((r) => (r === ex ? { ...r, count: r.count + 1, mine: true } : r))
          : [...next, { emoji, count: 1, mine: true }];
      }
      m.reactions = next;
      this.emit('msg:reaction', { chatJid: m.chatJid, pk, reactions: clone(next) });
      return clone(next);
    },
    search: async (query: string, only?: JID): Promise<SearchHit[]> => {
      await this.wait();
      const q = query.trim().toLowerCase();
      if (!q) return [];
      const hits: SearchHit[] = [];
      for (const [jid, list] of this.db.messages) {
        if (only && jid !== only) continue;
        const chat = this.db.chats.get(jid)!;
        for (const m of list) {
          if (m.text.toLowerCase().includes(q))
            hits.push({ chatJid: jid, chatName: chat.name, message: m });
        }
      }
      hits.sort((a, b) => b.message.timestamp - a.message.timestamp);
      return clone(hits.slice(0, only ? 200 : 50));
    },
    // a hidden <input type=file>: the browser's own picker
    pickAttachments: (): Promise<Attachment[]> =>
      new Promise((resolve) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.multiple = true;
        input.addEventListener('cancel', () => resolve([]));
        input.addEventListener('change', () => {
          const files = [...(input.files ?? [])];
          void Promise.all(files.map((f) => this.messages.uploadAttachment(f, f.name))).then(
            resolve,
            () => resolve([]),
          );
        });
        input.click();
      }),
    uploadAttachment: async (file: Blob, name: string): Promise<Attachment> => {
      if (file.size === 0) throw new Error('the file is empty');
      if (file.size > 100 << 20) throw new Error('files can be at most 100 MB');
      const mime = file.type || 'application/octet-stream';
      const kind: Attachment['kind'] = /^image\/(jpeg|png|webp|gif|bmp)$/.test(mime)
        ? 'image'
        : mime.startsWith('video/')
          ? 'video'
          : 'file';
      const token = `mock${Math.random().toString(36).slice(2)}`;
      const item: Attachment = { token, name: name || 'file', size: file.size, mime, kind };
      this.uploads.set(token, { item, blob: file, url: URL.createObjectURL(file) });
      return { ...item };
    },
    attachmentUrl: (token: string): string => this.uploads.get(token)?.url ?? '',
    sendAttachment: async (
      jid: JID,
      token: string,
      caption: string,
      asFile: boolean,
      spoiler = false,
    ): Promise<Message> => {
      await this.wait();
      const up = this.uploads.get(token);
      if (!up) throw new Error('this attachment is gone, add it again');
      const photo = !asFile && (up.item.mime === 'image/jpeg' || up.item.mime === 'image/png');
      let width: number | undefined;
      let height: number | undefined;
      if (photo) {
        const bmp = await createImageBitmap(up.blob).catch(() => null);
        width = bmp?.width;
        height = bmp?.height;
        bmp?.close();
      }
      const m: Message = {
        pk: String(this.db.nextPk++),
        id: `3EB0FILE${this.db.nextPk}`,
        chatJid: jid,
        senderJid: this.db.me.jid,
        senderName: this.db.me.name,
        fromMe: true,
        timestamp: Date.now(),
        kind: photo ? 'image' : 'document',
        text: caption.trim(),
        status: 'pending',
        reactions: [],
        media: photo
          ? { width, height, size: up.item.size, mime: up.item.mime }
          : { fileName: up.item.name, size: up.item.size, mime: up.item.mime },
        ...(spoiler ? { spoiler: true } : {}),
      };
      this.uploads.delete(token);
      if (photo) this.sentUrls.set(m.pk, up.url);
      else URL.revokeObjectURL(up.url);
      this.insert(m);
      this.progressStatus(m);
      return clone(m);
    },
    dropAttachment: async (token: string): Promise<void> => {
      const up = this.uploads.get(token);
      if (up) URL.revokeObjectURL(up.url);
      this.uploads.delete(token);
    },
    // the browser preview keeps the voice note as a placeholder bubble; nothing is uploaded
    sendVoice: async (jid: JID, recording: Blob, waveform: number[]): Promise<Message> => {
      await this.wait();
      const m: Message = {
        pk: String(this.db.nextPk++),
        id: `3EB0VOICE${this.db.nextPk}`,
        chatJid: jid,
        senderJid: this.db.me.jid,
        senderName: this.db.me.name,
        fromMe: true,
        timestamp: Date.now(),
        kind: 'voice',
        text: '',
        status: 'pending',
        reactions: [],
        media: {
          duration: Math.max(1, Math.round(recording.size / 4000)),
          waveform: waveform.map((v) => v / 100),
          size: recording.size,
        },
      };
      this.insert(m);
      this.progressStatus(m);
      return clone(m);
    },
    listShared: async (
      jid: JID,
      kind: SharedKind,
      beforePk: MessagePK | null,
      limit: number,
      query?: string,
    ): Promise<MessagePage> => {
      await this.wait();
      const match = (m: Message) =>
        kind === 'media'
          ? (m.kind === 'image' || m.kind === 'video') && !!m.media && !m.media.round
          : kind === 'docs'
            ? m.kind === 'document'
            : kind === 'audio'
              ? m.kind === 'voice'
              : /https?:\/\/|www\./.test(m.text);
      const q = (query ?? '').trim().toLowerCase();
      const hit = (m: Message) =>
        !q || m.text.toLowerCase().includes(q) || !!m.media?.fileName?.toLowerCase().includes(q);
      const all = (this.db.messages.get(jid) ?? [])
        .filter((m) => match(m) && hit(m) && !m.contentUnknown)
        .reverse();
      const start = beforePk ? all.findIndex((m) => m.pk === beforePk) + 1 : 0;
      const page = all.slice(start, start + limit);
      return { messages: clone(page), hasMore: start + limit < all.length };
    },
  };

  // a few statuses so the screen has something in the browser preview
  private statusSeen = new Set<MessagePK>();
  private statuses_: StatusGroup[] | null = null;
  private statusGroups(): StatusGroup[] {
    if (!this.statuses_) {
      const now = Date.now();
      const people = [...this.db.chats.values()].filter((c) => !c.isGroup).slice(0, 4);
      const texts = [
        'Monday again в•',
        'Sunset from the roof',
        'New job, new city!',
        'Gym streak: 30 days',
      ];
      const colors = ['#1e88e5', '#8e24aa', '#43a047', '#f4511e'];
      let pk = 900000;
      this.statuses_ = people.map((c, i) => ({
        jid: c.jid,
        name: c.name,
        mine: false,
        unseen: 0,
        lastTs: now - i * 47 * 60_000,
        items: Array.from({ length: (i % 2) + 1 }, (_, j) => ({
          seen: false,
          background: colors[(i + j) % colors.length],
          message: {
            pk: String(pk++),
            id: 'STATUS' + pk,
            chatJid: 'status@broadcast',
            senderJid: c.jid,
            senderName: c.name,
            fromMe: false,
            timestamp: now - i * 47 * 60_000 - (1 - j) * 9 * 60_000,
            kind: 'text' as const,
            text: texts[(i + j) % texts.length],
            reactions: [],
            deleted:
              i === 2 && j === 0
                ? { byJid: c.jid, byName: c.name, at: now - 30 * 60_000 }
                : undefined,
          },
        })),
      }));
    }
    return this.statuses_.map((g) => {
      const items = g.items.map((it) => ({ ...it, seen: this.statusSeen.has(it.message.pk) }));
      return { ...g, items, unseen: items.filter((it) => !it.seen).length };
    });
  }

  // stickers made in the preview live as object URLs until reload
  private stickers_: Sticker[] = [];
  private packs_: StickerPack[] = [];
  stickers = {
    mine: async (): Promise<Sticker[]> => clone(this.stickers_),
    recent: async (): Promise<Sticker[]> => [],
    add: async (picture: Blob): Promise<Sticker> => {
      const s = { id: `mock-${this.stickers_.length + 1}.webp`, url: URL.createObjectURL(picture) };
      this.stickers_.unshift(s);
      return clone(s);
    },
    remove: async (id: string): Promise<void> => {
      this.stickers_ = this.stickers_.filter((s) => s.id !== id);
      for (const p of this.packs_) p.stickers = p.stickers.filter((s) => s.id !== id);
    },
    packs: async (): Promise<StickerPack[]> => clone(this.packs_),
    createPack: async (name: string): Promise<StickerPack> => {
      if (!name.trim()) throw new Error('the name can be 1 to 64 characters');
      const p: StickerPack = { id: `my-${Date.now()}`, name: name.trim(), stickers: [] };
      this.packs_.push(p);
      return clone(p);
    },
    renamePack: async (id: string, name: string): Promise<void> => {
      const p = this.packs_.find((x) => x.id === id);
      if (p) p.name = name.trim();
    },
    removePack: async (id: string): Promise<void> => {
      this.packs_ = this.packs_.filter((p) => p.id !== id);
    },
    addTo: async (picture: Blob, pack: string): Promise<Sticker> => {
      const p = this.packs_.find((x) => x.id === pack);
      if (!p) return this.stickers.add(picture);
      const s = {
        id: `packs/${pack}/${p.stickers.length + 1}.webp`,
        url: URL.createObjectURL(picture),
      };
      p.stickers.push(s);
      return clone(s);
    },
    saveSharedPack: async (pk: MessagePK): Promise<StickerPack> => {
      await this.wait();
      const info = this.byPk.get(pk)?.stickerPack;
      if (!info) throw new Error('that message isn’t a sticker pack');
      const have = this.packs_.find((p) => p.id === info.folder);
      if (have) return clone(have);
      const faces = ['😺', '😸', '😹', '😻', '😼', '😽', '🙀', '😿', '😾', '🐱', '🐈', '🐾'];
      const p: StickerPack = {
        id: info.folder,
        name: info.name,
        publisher: info.publisher,
        stickers: faces.slice(0, info.count).map((f, i) => ({
          id: `packs/${info.folder}/${i}.webp`,
          url:
            'data:image/svg+xml;base64,' +
            btoa(
              unescape(
                encodeURIComponent(
                  `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><text x="64" y="92" font-size="88" text-anchor="middle">${f}</text></svg>`,
                ),
              ),
            ),
        })),
      };
      this.packs_.push(p);
      return clone(p);
    },
    send: async (jid: JID): Promise<Message> => {
      await this.wait();
      const m: Message = {
        pk: String(this.db.nextPk++),
        id: `3EB0STK${this.db.nextPk}`,
        chatJid: jid,
        senderJid: this.db.me.jid,
        senderName: this.db.me.name,
        fromMe: true,
        timestamp: Date.now(),
        kind: 'sticker',
        text: '',
        status: 'pending',
        reactions: [],
        media: { width: 512, height: 512, mime: 'image/webp', size: 20_000 },
      };
      this.insert(m);
      this.progressStatus(m);
      return clone(m);
    },
  };

  // the browser preview has no plugin folder; its demo plugins register directly
  private pluginKV = new Map<string, string>();
  plugins = {
    list: async (): Promise<PluginInfo[]> => [],
    setEnabled: async (): Promise<void> => {
      throw new Error('Plugins load from the config folder in the desktop app');
    },
    isSafeMode: async (): Promise<boolean> => false,
    url: () => '',
    settings: async (id: string): Promise<Record<string, string>> => {
      const out: Record<string, string> = {};
      for (const [k, v] of this.pluginKV) if (k.startsWith(`s:${id}:`)) out[k.split(':')[2]] = v;
      return out;
    },
    setSetting: async (id: string, key: string, value: string) => {
      this.pluginKV.set(`s:${id}:${key}`, value);
    },
    deleteSetting: async (id: string, key: string) => {
      this.pluginKV.delete(`s:${id}:${key}`);
    },
    storageGet: async (id: string, key: string): Promise<string | null> =>
      this.pluginKV.get(`k:${id}:${key}`) ?? null,
    storageSet: async (id: string, key: string, value: string) => {
      this.pluginKV.set(`k:${id}:${key}`, value);
    },
    storageDelete: async (id: string, key: string) => {
      this.pluginKV.delete(`k:${id}:${key}`);
    },
    storageKeys: async (id: string): Promise<string[]> =>
      [...this.pluginKV.keys()].filter((k) => k.startsWith(`k:${id}:`)).map((k) => k.split(':')[2]),
    permissionInfo: async (): Promise<Record<string, string>> => ({}),
    approve: async (): Promise<void> => undefined,
    revoke: async (): Promise<void> => undefined,
    // the browser preview has no proxy; the request goes straight out (and CORS applies)
    fetch: async (_id: string, req: PluginFetchRequest): Promise<PluginFetchResponse> => {
      const body = req.body ? Uint8Array.from(atob(req.body), (c) => c.charCodeAt(0)) : undefined;
      const res = await fetch(req.url, { method: req.method || 'GET', headers: req.headers, body });
      const bytes = new Uint8Array(await res.arrayBuffer());
      let bin = '';
      for (const b of bytes) bin += String.fromCharCode(b);
      return {
        status: res.status,
        statusText: res.statusText,
        headers: Object.fromEntries(res.headers),
        body: btoa(bin),
        url: res.url,
      };
    },
    notify: async (_id: string, title: string, body: string): Promise<void> => {
      this.emit('toast', { kind: 'info', text: `${title}: ${body}` });
    },
    saveFile: async (): Promise<string | null> => {
      throw new Error('Saving files works in the desktop app');
    },
  };

  // the browser preview shows a fixed marketplace; installing needs the desktop app
  marketplace = {
    list: async (): Promise<MarketEntry[]> => {
      await this.wait();
      const item = (
        p: Partial<MarketEntry['item']> & { id: string; name: string },
      ): MarketEntry['item'] => ({
        kind: 'plugin',
        version: '1.0.0',
        description: '',
        author: 'WhatsZori',
        tags: [],
        screenshots: [],
        permissions: [],
        network: [],
        dir: '',
        files: [],
        ...p,
      });
      return [
        {
          item: item({
            id: 'chat-insights',
            name: 'Chat Insights',
            version: '2.0.0',
            description:
              'Stats for any chat: who writes most, when, top words and emoji. Bookmarks, highlighted words and a grayscale tool for the photo editor.',
            tags: ['stats', 'bookmarks'],
            apiVersion: 2,
            permissions: ['messages', 'notifications', 'clipboard'],
            key: '9f0a eff5 cfc2 9b5c',
          }),
          installed: '',
          update: false,
          publisher: 'WhatsZori',
        },
        {
          item: item({
            id: 'weather',
            name: 'Weather',
            description:
              'The weather for your city in a panel, and a command that puts it into the message box. Runs sandboxed.',
            tags: ['weather'],
            apiVersion: 2,
            sandbox: true,
            permissions: ['network', 'composer'],
            network: ['api.open-meteo.com', 'geocoding-api.open-meteo.com'],
            key: '9f0a eff5 cfc2 9b5c',
          }),
          installed: '',
          update: false,
          publisher: 'WhatsZori',
        },
        {
          item: item({
            kind: 'theme',
            id: 'ocean',
            name: 'Ocean',
            description: 'Deep blue accent with a wave pattern behind messages.',
            tags: ['blue'],
          }),
          installed: '',
          update: false,
          publisher: '',
        },
      ];
    },
    install: async (): Promise<void> => {
      throw new Error('Installing works in the desktop app');
    },
    uninstall: async (): Promise<void> => undefined,
  };

  status = {
    list: async (): Promise<StatusGroup[]> => {
      await this.wait();
      return clone(this.statusGroups());
    },
    postText: async (): Promise<Message> => {
      throw new Error('Posting a status works in the desktop app');
    },
    pickPhoto: async (): Promise<Attachment | null> => {
      throw new Error('Posting a status works in the desktop app');
    },
    postPhoto: async (): Promise<Message> => {
      throw new Error('Posting a status works in the desktop app');
    },
    delete: async (): Promise<void> => undefined,
    view: async (pk: MessagePK, ghost: boolean): Promise<boolean> => {
      await this.wait();
      this.statusSeen.add(pk);
      return !ghost && !this.ghost_.statusGhost;
    },
  };

  privacy = {
    getGhost: async (): Promise<GhostSettings> => {
      await this.wait();
      return clone(this.ghost_);
    },
    setGhost: async (ghost: GhostSettings): Promise<void> => {
      await this.wait();
      this.ghost_ = clone(ghost);
      this.save();
    },
  };

  settings = {
    get: async (): Promise<AppSettings> => {
      await this.wait();
      return clone(this.settings_);
    },
    set: async (s: AppSettings): Promise<void> => {
      await this.wait();
      this.settings_ = clone(s);
      this.save();
    },
  };

  private cleared = 0;

  storage = {
    usage: async (): Promise<StorageUsage> => {
      await this.wait();
      const left = Math.max(0, 1 - this.cleared);
      const mb = (n: number) => Math.round(n * 1024 * 1024 * left);
      const chats = [...this.db.chats.values()]
        .filter((c) => !c.isCommunity && !c.channel && !c.hidden)
        .slice(0, 8)
        .map((c, i) => {
          const kinds = {
            photos: mb(40 / (i + 1)),
            videos: mb(i % 2 ? 0 : 120 / (i + 1)),
            audio: mb(6 / (i + 1)),
            documents: mb(i === 2 ? 30 : 1),
          };
          const bytes = Object.values(kinds).reduce((a, b) => a + b, 0);
          return {
            jid: c.jid,
            name: c.name,
            isGroup: c.isGroup,
            bytes,
            files: Math.round(bytes / 400_000),
            kinds,
          };
        })
        .filter((c) => c.bytes > 0)
        .sort((a, b) => b.bytes - a.bytes);
      const kinds = { photos: 0, videos: 0, audio: 0, documents: 0, stickers: mb(3) };
      for (const c of chats)
        for (const [k, v] of Object.entries(c.kinds)) kinds[k as keyof typeof kinds] += v;
      return {
        media: Object.values(kinds).reduce((a, b) => a + b, 0),
        kinds,
        database: 48 * 1024 * 1024,
        avatars: 7 * 1024 * 1024,
        sounds: this.userSounds.reduce((a, s) => a + s.size, 0),
        chats,
      };
    },
    clear: async (_jid: JID, _days: number, kinds: StorageKind[]): Promise<number> => {
      await this.wait();
      if (kinds.includes('sounds')) this.userSounds = [];
      const before = (await this.storage.usage()).media;
      this.cleared = Math.min(1, this.cleared + kinds.length / 10);
      return Math.max(0, before - (await this.storage.usage()).media);
    },
  };

  private stickerTone?: string;
  private userSounds: SoundInfo[] = [];
  private soundUrls = new Map<string, string>();
  private stickerSounds: Record<string, string> = {};

  sounds = {
    list: async (): Promise<SoundLibrary> => ({
      sounds: [
        ...MOCK_BUILTIN_SOUNDS.map(([id, name, f]) => ({
          id,
          name,
          builtin: true,
          size: 0,
          duration: Math.round((f.length * 0.12 + 0.3) * 1000),
        })),
        ...clone(this.userSounds),
      ],
      stickers: { ...this.stickerSounds },
    }),
    add: async (name: string, wav: Blob): Promise<SoundInfo> => {
      await this.wait();
      const id = 'u' + Date.now().toString(36);
      this.soundUrls.set(id, URL.createObjectURL(wav));
      const info: SoundInfo = {
        id,
        name: name.trim() || 'Sound',
        builtin: false,
        size: wav.size,
        duration: Math.round(((wav.size - 44) / 2 / 44100) * 1000),
        added: Date.now(),
      };
      this.userSounds.push(info);
      return { ...info };
    },
    rename: async (id: string, name: string): Promise<void> => {
      const s = this.userSounds.find((x) => x.id === id);
      if (s) s.name = name.trim() || s.name;
    },
    remove: async (id: string): Promise<void> => {
      this.userSounds = this.userSounds.filter((x) => x.id !== id);
      for (const [k, v] of Object.entries(this.stickerSounds))
        if (v === id) delete this.stickerSounds[k];
    },
    preview: async (id: string): Promise<void> => {
      const url = this.sounds.url(id === 'system' ? 'ding' : id);
      if (url) void new Audio(url).play().catch(() => {});
    },
    url: (id: string): string => {
      const b = MOCK_BUILTIN_SOUNDS.find(([x]) => x === id);
      if (b && !this.soundUrls.has(id)) this.soundUrls.set(id, toneUrl(b[2]));
      return this.soundUrls.get(id) ?? '';
    },
    setStickerSound: async (key: string, id: string): Promise<void> => {
      if (id) this.stickerSounds[key] = id;
      else delete this.stickerSounds[key];
    },
    setChatSound: async (jid: JID, id: string): Promise<void> => {
      const chat = this.db.chats.get(jid);
      if (!chat) return;
      chat.sound = id || undefined;
      this.emit('chat:update', { chat: clone(chat) });
    },
  };

  private startupState: StartupState = {
    supported: true,
    enabled: false,
    tray: false,
    shortcutSupported: true,
    shortcutExists: false,
  };

  startup = {
    get: async (): Promise<StartupState> => ({ ...this.startupState }),
    setAutostart: async (on: boolean, tray: boolean): Promise<void> => {
      await this.wait();
      this.startupState = { ...this.startupState, enabled: on, tray: on && tray };
    },
    createShortcut: async (): Promise<void> => {
      await this.wait();
      this.startupState = { ...this.startupState, shortcutExists: true };
    },
  };

  private hiddenPassword = '';

  hidden = {
    hasPassword: async (): Promise<boolean> => !!this.hiddenPassword,
    setPassword: async (old: string, password: string): Promise<void> => {
      await this.wait();
      if (this.hiddenPassword && old !== this.hiddenPassword) throw new Error('wrong password');
      if (password.length < 4) throw new Error('the password needs at least 4 characters');
      this.hiddenPassword = password;
    },
    check: async (password: string): Promise<void> => {
      await this.wait();
      if (!this.hiddenPassword) throw new Error('no password is set');
      if (password !== this.hiddenPassword) throw new Error('wrong password');
    },
    setHidden: async (jid: JID, hidden: boolean): Promise<void> => {
      await this.wait();
      if (hidden && !this.hiddenPassword) throw new Error('set a password for hidden chats first');
      const chat = this.db.chats.get(jid);
      if (!chat) return;
      chat.hidden = hidden || undefined;
      this.emit('chat:update', { chat: clone(chat) });
    },
    turnOff: async (password: string): Promise<void> => {
      await this.hidden.check(password);
      for (const chat of this.db.chats.values()) {
        if (!chat.hidden) continue;
        chat.hidden = undefined;
        this.emit('chat:update', { chat: clone(chat) });
      }
      this.hiddenPassword = '';
    },
  };

  calls = {
    list: async (): Promise<Call[]> => {
      await this.wait();
      return clone(this.mockCalls());
    },
    decline: async (id: string): Promise<void> => {
      const c = this.mockCalls().find((x) => x.id === id);
      if (c) {
        c.state = 'declined';
        this.emit('call:update', { call: clone(c) });
      }
    },
    seen: async (): Promise<void> => {
      for (const c of this.mockCalls()) c.seen = true;
    },
    missed: async (): Promise<number> =>
      this.mockCalls().filter((c) => c.state === 'missed' && !c.seen).length,
    clear: async (): Promise<void> => {
      this.calls_ = [];
    },
  };

  private mockCalls(): Call[] {
    if (this.calls_.length === 0) {
      const people = [...this.db.chats.values()]
        .filter((c) => !c.isGroup && !c.channel)
        .slice(0, 2);
      const now = Date.now();
      this.calls_ = people.map((p, i) => ({
        id: 'MOCK' + i,
        chatJid: p.jid,
        chatName: p.name,
        fromJid: p.jid,
        fromName: p.name,
        video: i === 1,
        group: false,
        at: now - (i + 1) * 5_400_000,
        endedAt: now - (i + 1) * 5_400_000 + 20_000,
        state: i === 0 ? 'missed' : 'declined',
        seen: i !== 0,
      }));
    }
    return this.calls_;
  }

  private groupSettingsOf(jid: JID, members: GroupMember[]): GroupSettings {
    const me = members.find((m) => m.isMe);
    const s = this.groupSettings.get(jid) ?? {
      announce: false,
      locked: false,
      joinApproval: false,
      adminsAdd: false,
      adminsShareHistory: false,
      isAdmin: !!me?.isAdmin,
      isOwner: !!me?.isAdmin,
      requests: 0,
    };
    return { ...s, requests: s.joinApproval && s.isAdmin ? 1 : 0 };
  }

  voice = {
    state: async (): Promise<VoiceState> => ({
      ready: false,
      model: '',
      installing: false,
      done: 0,
      total: 0,
      system: false,
      supported: false,
    }),
    install: async (): Promise<void> => {
      throw new Error('Voice to text works in the desktop app');
    },
    remove: async (): Promise<void> => undefined,
    transcribe: async (): Promise<string> => {
      throw new Error('Voice to text works in the desktop app');
    },
  };

  backup = {
    create: async (): Promise<string> => {
      throw new Error('Backups work in the desktop app');
    },
    restore: async (): Promise<boolean> => {
      throw new Error('Backups work in the desktop app');
    },
  };

  // no lock in the browser preview
  lock = {
    state: async (): Promise<LockState> => ({
      enabled: false,
      locked: false,
      encrypted: false,
      autoLock: 0,
      opened: true,
    }),
    unlock: async (): Promise<void> => undefined,
    lock: async (): Promise<void> => {
      throw new Error('The app lock works in the desktop app');
    },
    touch: async (): Promise<void> => undefined,
    setPassword: async (): Promise<void> => {
      throw new Error('The app lock works in the desktop app');
    },
    disable: async (): Promise<void> => undefined,
    setAutoLock: async (): Promise<void> => undefined,
    setEncrypted: async (): Promise<void> => {
      throw new Error('Encryption works in the desktop app');
    },
  };

  // one account in the browser preview; adding more works in the desktop app
  accounts = {
    list: async (): Promise<Account[]> => [
      {
        id: 'main',
        name: this.db.me.name,
        phone: this.db.me.phone,
        jid: this.db.me.jid,
        state: 'logged-in',
        conn: 'connected',
        active: true,
        unread: 0,
      },
    ],
    add: async (): Promise<string> => {
      throw new Error('More accounts work in the desktop app');
    },
    switch: async (): Promise<void> => undefined,
    rename: async (): Promise<void> => undefined,
    remove: async (): Promise<void> => {
      throw new Error('More accounts work in the desktop app');
    },
    feed: async (): Promise<FeedChat[]> => [],
    messages: async (): Promise<MessagePage> => ({ messages: [], hasMore: false }),
    sendText: async (): Promise<Message> => {
      throw new Error('More accounts work in the desktop app');
    },
    markRead: async (): Promise<void> => undefined,
    takePending: async () => null,
  };

  // the browser preview pretends a release is out, so the banner and dialog can be seen
  updates = {
    check: async (): Promise<UpdateInfo> => {
      await this.wait();
      return {
        current: __APP_VERSION__,
        latest: '9.9.9',
        available: true,
        notes: '- A made-up release for the browser preview\n- Nothing is downloaded here',
        url: 'https://github.com/whatszori/WhatsZori/releases',
        size: 31_000_000,
        canInstall: true,
        checkedAt: Date.now(),
      };
    },
    install: async (): Promise<void> => {
      for (let i = 1; i <= 10; i++) {
        await new Promise((r) => setTimeout(r, 150));
        this.emit('update:progress', {
          done: i * 3_100_000,
          total: 31_000_000,
          phase: 'downloading',
        });
      }
      this.emit('update:progress', {
        phase: 'failed',
        done: 0,
        total: 0,
        error: 'Updating works in the desktop app',
      });
      throw new Error('Updating works in the desktop app');
    },
  };

  news = {
    fetch: async (): Promise<NewsItem[]> => {
      await this.wait();
      const day = 86_400_000;
      return [
        {
          id: 'm1',
          at: Date.now() - 3 * day,
          kind: 'changelog',
          title: 'WhatsZori 0.3',
          text: 'Channels, communities, scheduled messages and albums.\n- Right-click *Send* to schedule\n- Channels have their own tab',
          link: 'https://github.com/whatszori/WhatsZori/releases',
        },
        {
          id: 'm2',
          at: Date.now() - 2 * 3_600_000,
          kind: 'security',
          title: 'Update recommended',
          text: 'A preview of a security notice. Real ones only come signed by WhatsZori.',
        },
      ];
    },
  };

  system = {
    version: async (): Promise<string> => __APP_VERSION__,
    platform: async (): Promise<string> => 'browser',
    isSafeMode: async (): Promise<boolean> => false,
    bootOK: async (): Promise<void> => undefined,
    openExternal: async (url: string): Promise<void> => {
      window.open(url, '_blank', 'noopener,noreferrer');
    },
    // there's no config folder in a browser; the buttons are disabled in mock mode
    openConfigFolder: async (): Promise<void> => undefined,
  };

  systemTheme = {
    get: async (): Promise<SystemPalette> => browserPalette(),
  };

  window = {
    setTheme: async (): Promise<void> => undefined,
    setUnread: async (): Promise<void> => undefined,
    // the preview opens a browser window on the same page (its own mock, same data)
    openChat: async (jid: JID): Promise<void> => {
      window.open(`?window=chat&jid=${encodeURIComponent(jid)}`, '_blank', 'width=480,height=720');
    },
  };

  // the browser preview keeps theme files in memory (gone on reload)
  private themeFiles = new Map<string, string>();

  userThemes = {
    list: async (): Promise<UserTheme[]> =>
      [...this.themeFiles.entries()].map(([file, css]) => mockThemeInfo(file, css)),
    read: async (file: string): Promise<string> => {
      const css = this.themeFiles.get(file);
      if (css === undefined) throw new Error('No such theme');
      return css;
    },
    save: async (file: string, css: string): Promise<UserTheme> => {
      this.themeFiles.set(file, css);
      const info = mockThemeInfo(file, css);
      this.emit('wz:theme:changed', { file, hash: info.hash });
      return info;
    },
    remove: async (file: string): Promise<void> => {
      this.themeFiles.delete(file);
      this.emit('wz:theme:changed', { file, hash: '' });
    },
    href: (file: string, hash: string) =>
      this.themeFiles.has(file)
        ? 'data:text/css;charset=utf-8,' + encodeURIComponent(this.themeFiles.get(file) ?? '')
        : `/wz-themes/${encodeURIComponent(file)}${hash ? `?h=${hash}` : ''}`,
    packages: async (): Promise<UserThemePackage[]> => [],
    pickWallpaper: async (): Promise<string | null> => {
      throw new Error('Your own wallpaper works in the desktop app');
    },
    wallpaperUrl: (rel: string) => '/wz-themes/' + rel.split('/').map(encodeURIComponent).join('/'),
  };

  insert(m: Message): void {
    const list = this.db.messages.get(m.chatJid);
    if (!list) return;
    list.push(m);
    this.byPk.set(m.pk, m);
    const chat = this.db.chats.get(m.chatJid)!;
    if (!m.fromMe && this.focusChat !== m.chatJid) chat.unread += 1;
    // a new message un-archives a chat unless it's muted, like the official client
    if (chat.archived && !chat.muted && !m.fromMe) chat.archived = false;
    refreshChatPreview(this.db, m.chatJid, list);
    this.emit('chat:update', { chat: clone(chat) });
  }

  private progressStatus(m: Message): void {
    const steps: [number, 'sent' | 'delivered' | 'read'][] = [
      [400, 'sent'],
      [1400, 'delivered'],
      [3400, 'read'],
    ];
    for (const [ms, status] of steps) {
      window.setTimeout(() => {
        m.status = status;
        this.emit('msg:status', { chatJid: m.chatJid, pk: m.pk, status });
        const chat = this.db.chats.get(m.chatJid);
        if (chat?.lastMessage?.pk === m.pk) {
          chat.lastMessage.status = status;
          this.emit('chat:update', { chat: clone(chat) });
        }
      }, ms);
    }
  }

  applyEdit(m: Message, text: string): void {
    const now = Date.now();
    const hist = this.db.history.get(m.pk) ?? [{ text: m.text, at: m.timestamp }];
    if (this.settings_.history.keepEditHistory) hist.push({ text, at: now });
    else hist.splice(0, hist.length, { text, at: now });
    this.db.history.set(m.pk, hist);
    m.text = text;
    m.editedAt = now;
    m.editCount = (m.editCount ?? 0) + 1;
    this.emit('msg:edited', {
      chatJid: m.chatJid,
      pk: m.pk,
      text,
      editedAt: now,
      editCount: m.editCount,
    });
    refreshChatPreview(this.db, m.chatJid);
    this.emit('chat:update', { chat: clone(this.db.chats.get(m.chatJid)!) });
  }

  applyRevoke(m: Message, byJid: JID, byName: string): void {
    const deleted = { byJid, byName, at: Date.now() };
    m.deleted = deleted;
    const purged = !this.settings_.history.keepDeleted;
    if (purged) {
      m.text = '';
      m.media = undefined;
      m.contentUnknown = true;
    }
    this.emit('msg:deleted', { chatJid: m.chatJid, pk: m.pk, deleted, purged });
    refreshChatPreview(this.db, m.chatJid);
    this.emit('chat:update', { chat: clone(this.db.chats.get(m.chatJid)!) });
  }
}

// what Go's themes.ParseMeta reads from a theme file's first comment
function mockThemeInfo(file: string, css: string): UserTheme {
  const tag = (k: string) => new RegExp('@' + k + ' ([^\n]*)').exec(css)?.[1]?.trim() ?? '';
  let hash = 0;
  for (let i = 0; i < css.length; i++) hash = (hash * 31 + css.charCodeAt(i)) | 0;
  const id = file.replace(/\.css$/, '');
  return {
    file,
    id,
    name: tag('name') || id,
    author: tag('author'),
    version: tag('version'),
    description: tag('description'),
    mode: tag('mode'),
    hash: (hash >>> 0).toString(16),
  };
}
