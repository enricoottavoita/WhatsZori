import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  CheckCheck,
  CircleDashed,
  EyeOff,
  History,
  LogOut,
  MoreVertical,
  Phone,
  Plus,
  Search,
  Settings,
  SquarePen,
  X,
  PanelLeftOpen,
} from 'lucide-react';
import { backend } from '../../api';
import { PluginSlot } from '../../plugin-core/slots';
import { ViewButtons } from '../../plugin-core/host';
import { ActivityIndicator } from '../../plugin-core/ActivityIndicator';
import { buildChatList, type ChatFilter } from '../../stores/chat-selectors';
import { SectionTabs, useSectionTabs } from './SectionTabs';
import { useNewsChat } from '../../stores/news';
import { UpdateBanner } from '../updates/Updates';
import { AccountSwitcher } from '../accounts/Accounts';
import { UnifiedList } from '../accounts/Unified';
import { useChats } from '../../stores/chats';
import { useUI } from '../../stores/ui';
import { useCalls } from '../../stores/calls';
import { IconButton, Input, Logo, Menu, type MenuEntry, type PopoverAnchor } from '../../ui';
import { NewChatDialog } from '../new-chat/NewChatDialog';
import { MessageHits } from '../search/MessageHits';
import { ChatList } from './ChatList';
import { FilterChips } from './FilterChips';
import { openHiddenChats } from '../hidden/Hidden';
import './ChatListPane.css';

import { t } from '../../i18n';
function markAllRead(): void {
  const { chats, markRead } = useChats.getState();
  for (const c of Object.values(chats)) if (c.unread > 0) void markRead(c.jid);
}

export function ChatListPane({ rail = false }: { rail?: boolean }) {
  const chats = useChats((s) => s.chats);
  const chipFilter = useChats((s) => s.filter);
  const tabs = useSectionTabs();
  const picked = useChats((s) => s.section);
  // a tab that went away (hidden, or nothing in it anymore) falls back to chats
  const section = tabs.includes(picked) ? picked : 'chats';
  const filter: ChatFilter = section === 'chats' || section === 'all' ? chipFilter : section;
  const query = useChats((s) => s.query);
  const showArchived = useChats((s) => s.showArchived);
  const showHidden = useChats((s) => s.showHidden);
  const { setQuery, setShowArchived } = useChats.getState();
  const nonce = useUI((s) => s.searchFocusNonce);
  const view = useUI((s) => s.view);
  const searchRef = useRef<HTMLInputElement>(null);
  const [menu, setMenu] = useState<PopoverAnchor | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);

  const menuItems: MenuEntry[] = [
    {
      id: 'archived',
      label: t('Archived chats'),
      icon: <Archive />,
      onSelect: () => setShowArchived(true),
    },
    {
      id: 'hidden',
      label: t('Hidden chats'),
      icon: <EyeOff />,
      shortcut: 'Ctrl Shift H',
      onSelect: () => void openHiddenChats(),
    },
    { id: 'read', label: t('Mark all as read'), icon: <CheckCheck />, onSelect: markAllRead },
    {
      id: 'calls',
      label: t('Calls'),
      icon: <Phone />,
      onSelect: () => useUI.getState().openCalls(),
    },
    {
      id: 'changes',
      label: t('Deleted & edited'),
      icon: <History />,
      onSelect: () => useUI.getState().openChanges(),
    },
    {
      id: 'settings',
      label: t('Settings'),
      icon: <Settings />,
      shortcut: 'Ctrl ,',
      onSelect: () => useUI.getState().openSettings(),
    },
    { kind: 'separator', id: 's1' },
    {
      id: 'logout',
      label: t('Log out'),
      icon: <LogOut />,
      onSelect: () => void backend.auth.logout(),
    },
  ];

  const newsChat = useNewsChat();
  const list = useMemo(() => {
    // the hidden chats on their own, as one plain list
    if (showHidden)
      return buildChatList(
        Object.values(chats)
          .filter((c) => c.hidden)
          .map((c) => ({ ...c, archived: false })),
        'all',
        query,
      );
    const all = Object.values(chats);
    // the WhatsZori contact sits among the chats (not channels or communities)
    const q = query.trim().toLowerCase();
    if (
      newsChat &&
      section === 'chats' &&
      (filter === 'all' || (filter === 'unread' && newsChat.unread > 0)) &&
      (!q || 'whatszori'.includes(q))
    )
      all.push(newsChat);
    return buildChatList(all, filter, query);
  }, [chats, filter, query, newsChat, section, showHidden]);

  const searching = !showArchived && !showHidden && query.trim().length >= 2;

  useEffect(() => {
    if (nonce === 0) return;
    // a frame later: coming back from another view mounts the chat too, and its message box
    // takes the focus in the same commit
    const id = requestAnimationFrame(() => {
      searchRef.current?.focus();
      searchRef.current?.select();
    });
    return () => cancelAnimationFrame(id);
  }, [nonce]);

  return (
    <div className={`wz-chat-pane${searching ? ' wz-chat-pane--searching' : ''}`}>
      <header
        className={`wz-chat-pane__header${showHidden ? ' wz-chat-pane__header--hidden' : ''}`}
      >
        <IconButton
          label={t('Show the full chat list')}
          className="wz-chat-pane__expand"
          icon={<PanelLeftOpen size={20} />}
          onClick={() => useUI.getState().setSidebarCompact(false)}
        />
        {showHidden ? (
          <>
            <IconButton
              label={t('Back to chats')}
              icon={<ArrowLeft size={18} />}
              onClick={() => useChats.getState().concealHidden()}
            />
            <h1 className="wz-chat-pane__title wz-chat-pane__title--fit">{t('Hidden chats')}</h1>
          </>
        ) : showArchived ? (
          <>
            <IconButton
              label={t('Back to chats')}
              icon={<ArrowLeft size={18} />}
              onClick={() => setShowArchived(false)}
            />
            <h1 className="wz-chat-pane__title">{t('Archived')}</h1>
          </>
        ) : rail ? (
          <h1 className="wz-chat-pane__title wz-chat-pane__title--large">
            {section === 'channels'
              ? t('Channels')
              : section === 'communities'
                ? t('Communities')
                : t('Chats')}
          </h1>
        ) : (
          <>
            <Logo className="wz-wordmark" height={22} />
            {/* a narrow sidebar has room for the buttons only next to the mark */}
            <Logo className="wz-wordmark-mark" variant="mark" height={22} />
          </>
        )}
        <div className="wz-chat-pane__actions">
          <PluginSlot name="sidebar.header" />
          {rail ? (
            <>
              <IconButton
                label={t('Menu')}
                icon={<MoreVertical size={18} />}
                aria-haspopup="menu"
                aria-expanded={!!menu}
                onClick={(e) => setMenu(e.currentTarget.getBoundingClientRect())}
              />
              <IconButton
                label={t('New chat')}
                hint="Ctrl N"
                className="wz-chat-pane__new"
                icon={<Plus size={20} />}
                onClick={() => useUI.getState().setNewChatOpen(true)}
              />
            </>
          ) : (
            <>
              <AccountSwitcher />
              <IconButton
                label={t('Status')}
                icon={<CircleDashed size={18} />}
                active={view === 'status'}
                onClick={() => {
                  const ui = useUI.getState();
                  if (ui.view === 'status') ui.closeStatus();
                  else ui.openStatus();
                }}
              />
              <ActivityIndicator />
              <ViewButtons />
              <CallsButton />
              <IconButton
                label={t('Deleted & edited')}
                icon={<History size={18} />}
                active={view === 'changes'}
                onClick={() => {
                  const ui = useUI.getState();
                  if (ui.view === 'changes') ui.closeChanges();
                  else ui.openChanges();
                }}
              />
              <IconButton
                label={t('New chat')}
                hint="Ctrl N"
                icon={<SquarePen size={18} />}
                onClick={() => useUI.getState().setNewChatOpen(true)}
              />
              <IconButton
                label={t('Settings')}
                hint="Ctrl ,"
                icon={<Settings size={18} />}
                active={view === 'settings'}
                onClick={() => {
                  const ui = useUI.getState();
                  if (ui.view === 'settings') ui.closeSettings();
                  else ui.openSettings();
                }}
              />
            </>
          )}
        </div>
        <Menu
          open={!!menu}
          anchor={menu}
          onClose={closeMenu}
          items={menuItems}
          label={t('Chat list menu')}
          placement="bottom-end"
        />
      </header>

      {!showArchived && !showHidden && <SectionTabs tabs={tabs} />}
      <div className="wz-chat-pane__tools">
        <Input
          ref={searchRef}
          type="search"
          aria-label={t('Search chats')}
          placeholder={rail ? t('Search or start a new chat') : t('Search')}
          icon={<Search size={16} strokeWidth={1.75} />}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && query) {
              e.preventDefault();
              e.stopPropagation();
              setQuery('');
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              document.querySelector<HTMLElement>('.wz-chat-item')?.focus();
            }
          }}
          trailing={
            query ? (
              <IconButton
                label={t('Clear search')}
                size="sm"
                icon={<X size={14} />}
                tooltip={false}
                onClick={() => {
                  setQuery('');
                  searchRef.current?.focus();
                }}
              />
            ) : rail ? undefined : (
              <kbd className="wz-chat-pane__kbd">Ctrl K</kbd>
            )
          }
        />
        {!showArchived && !showHidden && section === 'chats' && <FilterChips />}
      </div>

      {section === 'all' && !showArchived && !showHidden ? (
        <UnifiedList query={query} />
      ) : (
        <>
          <ChatList
            view={list}
            showArchived={showArchived}
            hidden={showHidden}
            query={query}
            filter={showHidden ? 'all' : filter}
          />
          {searching && <MessageHits query={query} />}
        </>
      )}

      <UpdateBanner />
      <NewChatDialog />
      <PluginSlot name="sidebar.footer" className="wz-chat-pane__footer" />
    </div>
  );
}

// Calls in the header, with the number of missed calls nobody looked at
function CallsButton() {
  const missed = useCalls((s) => s.missed);
  const view = useUI((s) => s.view);
  return (
    <span className="wz-calls-button">
      <IconButton
        label={missed ? t('Calls, {0} missed', { 0: missed }) : t('Calls')}
        icon={<Phone size={18} />}
        active={view === 'calls'}
        onClick={() => {
          const ui = useUI.getState();
          if (ui.view === 'calls') ui.closeCalls();
          else ui.openCalls();
        }}
      />
      {missed > 0 && (
        <span className="wz-calls-button__badge" aria-hidden="true">
          {missed > 9 ? '9+' : missed}
        </span>
      )}
    </span>
  );
}
