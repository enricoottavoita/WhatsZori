import { useMemo, useRef, type PointerEvent as RPointerEvent, type KeyboardEvent } from 'react';
import { ChatListPane } from '../features/chat-list/ChatListPane';
import { Conversation } from '../features/conversation/Conversation';
import { ForeignChatView } from '../features/accounts/Unified';
import { NewsView } from '../features/news/NewsView';
import { NEWS_JID } from '../stores/news';
import { UpdateDialog } from '../features/updates/Updates';
import { NoChatSelected } from '../features/conversation/EmptyStates';
import { SettingsView } from '../features/settings/SettingsView';
import { ChangesView } from '../features/changes/ChangesView';
import { CallsView, RingingStrip } from '../features/calls/CallsView';
import { ThemeEditor } from '../features/theme-editor/ThemeEditor';
import { HiddenDialog, openHiddenChats } from '../features/hidden/Hidden';
import { StatusView } from '../features/status/StatusView';
import { SettingsPanel } from '../features/settings/SettingsPanel';
import { NavRail } from '../features/nav-rail/NavRail';
import { useSettings } from '../stores/settings';
import { DevPanel } from '../features/dev/DevPanel';
import { WelcomeCard } from '../features/onboarding/Welcome';
import { isDemo } from '../api';
import { useHotkeys } from '../lib/hotkeys';
import { buildChatList, navigationOrder } from '../stores/chat-selectors';
import { useChats } from '../stores/chats';
import {
  SIDEBAR_COLLAPSE_AT,
  SIDEBAR_COMPACT,
  SIDEBAR_MAX,
  SIDEBAR_MIN,
  useUI,
} from '../stores/ui';
import { ConnectionBanner } from './ConnectionBanner';
import { SafeModeBanner } from './SafeModeBanner';
import { PluginViewHost } from '../plugin-core/host';
import './MainLayout.css';

import { t } from '../i18n';
function Resizer() {
  const width = useUI((s) => s.sidebarWidth);
  const compact = useUI((s) => s.sidebarCompact);
  const start = useRef<{ x: number; w: number } | null>(null);
  // dragging past the narrowest list turns it into a column of avatars, and back
  const setWidth = (w: number) => {
    const ui = useUI.getState();
    if (w < SIDEBAR_COLLAPSE_AT) {
      ui.setSidebarCompact(true);
      return;
    }
    ui.setSidebarCompact(false);
    ui.setSidebarWidth(w);
  };

  const onPointerDown = (e: RPointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    start.current = { x: e.clientX, w: compact ? SIDEBAR_COMPACT : width };
    document.body.classList.add('wz-resizing');
  };
  const onPointerMove = (e: RPointerEvent) => {
    if (!start.current) return;
    setWidth(start.current.w + e.clientX - start.current.x);
  };
  const onPointerUp = () => {
    start.current = null;
    document.body.classList.remove('wz-resizing');
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowLeft') setWidth(compact ? 0 : width - 16);
    else if (e.key === 'ArrowRight') setWidth(compact ? SIDEBAR_MIN : width + 16);
    else return;
    e.preventDefault();
  };

  return (
    <div
      className="wz-resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label={t('Resize sidebar')}
      aria-valuemin={SIDEBAR_MIN}
      aria-valuemax={SIDEBAR_MAX}
      aria-valuenow={width}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={() => setWidth(compact ? width : 340)}
      onKeyDown={onKeyDown}
    />
  );
}

function useGlobalShortcuts() {
  const chats = useChats((s) => s.chats);
  const filter = useChats((s) => s.filter);
  const query = useChats((s) => s.query);
  const showArchived = useChats((s) => s.showArchived);
  const order = useMemo(
    () => navigationOrder(buildChatList(Object.values(chats), filter, query), showArchived),
    [chats, filter, query, showArchived],
  );

  const step = (dir: 1 | -1) => {
    if (order.length === 0) return;
    const { activeChat, openChat } = useUI.getState();
    const i = order.findIndex((c) => c.jid === activeChat);
    const next =
      i < 0 ? (dir === 1 ? 0 : order.length - 1) : Math.min(order.length - 1, Math.max(0, i + dir));
    openChat(order[next].jid);
  };

  useHotkeys({
    'ctrl+k': () => useUI.getState().focusSearch(),
    'ctrl+n': () => useUI.getState().setNewChatOpen(true),
    // hidden chats: show them (after the password), or put them away again
    'ctrl+shift+h': () => {
      const c = useChats.getState();
      if (c.showHidden) c.concealHidden();
      else void openHiddenChats();
    },
    'ctrl+comma': () => {
      const ui = useUI.getState();
      if (ui.view === 'settings') ui.closeSettings();
      else ui.openSettings();
    },
    'alt+arrowup': () => step(-1),
    'alt+arrowdown': () => step(1),
  });
}

export function MainLayout() {
  const compact = useUI((s) => s.sidebarCompact);
  const width = useUI((s) => (s.sidebarCompact ? SIDEBAR_COMPACT : s.sidebarWidth));
  const view = useUI((s) => s.view);
  const activeChat = useUI((s) => s.activeChat);
  const foreign = useUI((s) => s.foreign);
  const settingsSection = useUI((s) => s.settingsSection);
  const themeEditor = useUI((s) => s.themeEditor);
  const rail = useSettings((s) => s.settings.appearance.layout === 'rail');
  useGlobalShortcuts();

  const conversation = foreign ? (
    <ForeignChatView key={foreign.account + foreign.jid} chat={foreign} />
  ) : activeChat === NEWS_JID ? (
    <NewsView />
  ) : activeChat ? (
    <Conversation key={activeChat} jid={activeChat} />
  ) : (
    <NoChatSelected />
  );

  if (rail) {
    const sidebar =
      view === 'settings' ? <SettingsPanel key={settingsSection} /> : <ChatListPane rail />;
    return (
      <div
        className={`wz-app wz-app--rail${compact ? ' wz-app--compact' : ''}`}
        style={{ ['--wz-sidebar-width' as string]: `${width}px` }}
      >
        <ConnectionBanner />
        <SafeModeBanner />
        <RingingStrip />
        <div className="wz-app__body">
          <NavRail />
          <aside className="wz-sidebar" aria-label={t('Sidebar')}>
            {sidebar}
          </aside>
          <Resizer />
          <main className="wz-main">
            {view === 'changes' ? (
              <ChangesView />
            ) : view === 'calls' ? (
              <CallsView />
            ) : view === 'plugin' ? (
              <PluginViewHost />
            ) : view === 'status' ? (
              <StatusView />
            ) : (
              conversation
            )}
          </main>
        </div>
        {isDemo && <DevPanel />}
        <HiddenDialog />
        <UpdateDialog />
        <WelcomeCard />
        {themeEditor && <ThemeEditor target={themeEditor} />}
      </div>
    );
  }

  return (
    <div
      className={`wz-app${compact ? ' wz-app--compact' : ''}`}
      style={{ ['--wz-sidebar-width' as string]: `${width}px` }}
    >
      <ConnectionBanner />
      <SafeModeBanner />
      <RingingStrip />
      <div className="wz-app__body">
        <aside className="wz-sidebar" aria-label={t('Chats')}>
          <ChatListPane />
        </aside>
        <Resizer />
        <main className="wz-main">
          {view === 'settings' ? (
            <SettingsView />
          ) : view === 'changes' ? (
            <ChangesView />
          ) : view === 'calls' ? (
            <CallsView />
          ) : view === 'plugin' ? (
            <PluginViewHost />
          ) : view === 'status' ? (
            <StatusView />
          ) : (
            conversation
          )}
        </main>
      </div>
      {isDemo && <DevPanel />}
      <HiddenDialog />
      <UpdateDialog />
      <WelcomeCard />
      {themeEditor && <ThemeEditor target={themeEditor} />}
    </div>
  );
}
