import { useCallback, useState } from 'react';
import {
  AppWindow,
  Archive,
  ArchiveRestore,
  Bell,
  BellOff,
  CheckCheck,
  Eye,
  EyeOff,
  Ghost,
  Info,
  MoreVertical,
  Pin,
  PinOff,
  Search,
  Timer,
} from 'lucide-react';
import type { Chat } from '../../api';
import { timerLabel } from '../chat-info/Disappearing';
import '../chat-list/CommunityChannel.css';
import { formatLastSeen, pluralize } from '../../lib/format';
import { PluginSlot } from '../../plugin-core/slots';
import { PanelButtons } from '../../plugin-core/host';
import { useChats } from '../../stores/chats';
import { useSettings } from '../../stores/settings';
import { useUI } from '../../stores/ui';
import { useStatusRings } from '../../stores/statusRings';
import { hideChat } from '../hidden/Hidden';
import { backend } from '../../api';
import { windowKind } from '../../lib/window';
import { toastError } from '../../stores/toasts';
import {
  Avatar,
  IconButton,
  Menu,
  type MenuEntry,
  type PopoverAnchor,
  VerifiedTick,
} from '../../ui';
import { toPluginChat } from './plugin-adapters';

import { t } from '../../i18n';
const COMPACT = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
export const compact = (n: number) => COMPACT.format(n);

function statusLine(chat: Chat, typing: string[]): { text: string; accent: boolean } {
  if (typing.length) {
    if (!chat.isGroup) return { text: t('typing…'), accent: true };
    const first = typing[0].split(' ')[0];
    return {
      text:
        typing.length === 1
          ? `${first} is typing…`
          : `${first} and ${typing.length - 1} more are typing…`,
      accent: true,
    };
  }
  if (chat.official) return { text: t('Official WhatsApp account'), accent: false };
  if (chat.channel)
    return {
      text: t('Channel · {0} followers', { 0: compact(chat.channel.followers) }),
      accent: false,
    };
  if (chat.isGroup && chat.community)
    return {
      text: `${chat.community.name} · ${pluralize(chat.memberCount ?? 0, 'member')}`,
      accent: false,
    };
  if (chat.isGroup) return { text: pluralize(chat.memberCount ?? 0, 'member'), accent: false };
  if (chat.online) return { text: t('online'), accent: false };
  return { text: formatLastSeen(chat.lastSeen ?? null), accent: false };
}

export function ConversationHeader({ chat }: { chat: Chat }) {
  const typingMap = useChats((s) => s.typing[chat.jid]);
  const typing = typingMap ? Object.values(typingMap) : [];
  const status = statusLine(chat, typing);
  const infoOpen = useUI((s) => s.chatInfoOpen);
  const searchOpen = useUI((s) => s.chatSearchOpen);
  const ghostChats = useSettings((s) => s.ghost.ghostChats);
  const ghosted = ghostChats.includes(chat.jid);
  const [menu, setMenu] = useState<PopoverAnchor | null>(null);
  const close = useCallback(() => setMenu(null), []);
  const chats = useChats.getState();

  const items: MenuEntry[] = [
    {
      id: 'info',
      label: chat.isGroup ? t('Group info') : t('Contact info'),
      icon: <Info />,
      onSelect: () => useUI.getState().setChatInfoOpen(true),
    },
    ...(windowKind === 'main'
      ? [
          {
            id: 'window',
            label: t('Open in a new window'),
            icon: <AppWindow />,
            onSelect: () =>
              void backend.window.openChat(chat.jid, chat.name).catch((err) => toastError(err)),
          },
        ]
      : []),
    { kind: 'separator', id: 's-info' },
    {
      id: 'pin',
      label: chat.pinned ? t('Unpin chat') : t('Pin chat'),
      icon: chat.pinned ? <PinOff /> : <Pin />,
      onSelect: () => void chats.setPinned(chat.jid, !chat.pinned),
    },
    {
      id: 'archive',
      label: chat.archived ? t('Unarchive') : t('Archive'),
      icon: chat.archived ? <ArchiveRestore /> : <Archive />,
      onSelect: () => void chats.setArchived(chat.jid, !chat.archived),
    },
    {
      id: 'read',
      label: t('Mark as read'),
      icon: <CheckCheck />,
      disabled: chat.unread === 0,
      onSelect: () => void chats.markRead(chat.jid),
    },
    {
      id: 'hide',
      label: chat.hidden ? t('Unhide') : t('Hide chat'),
      icon: chat.hidden ? <Eye /> : <EyeOff />,
      onSelect: () => void (chat.hidden ? chats.setHidden(chat.jid, false) : hideChat(chat.jid)),
    },
    { kind: 'separator', id: 's-ghost' },
    {
      id: 'ghost',
      label: ghosted ? t('Turn off ghost mode here') : t('Ghost mode in this chat'),
      icon: <Ghost />,
      onSelect: () =>
        useSettings.getState().setGhost({
          ghostChats: ghosted
            ? ghostChats.filter((j) => j !== chat.jid)
            : [...ghostChats, chat.jid],
        }),
    },
  ];

  const ring = useStatusRings((st) => st.rings[chat.jid]);
  return (
    <header className="wz-conv-header">
      <button
        type="button"
        className="wz-conv-header__identity"
        aria-label={`${chat.name}, ${chat.isGroup ? 'group' : 'contact'} info`}
        aria-expanded={infoOpen}
        onClick={() => useUI.getState().setChatInfoOpen(!infoOpen)}
      >
        {ring ? (
          // a click on a ringed avatar opens their status, not the info
          <span
            className="wz-conv-header__ring"
            title={t('Show the status')}
            onClick={(e) => {
              e.stopPropagation();
              useUI.getState().openStatus(chat.jid);
            }}
          >
            <Avatar name={chat.name} jid={chat.jid} size={36} group={chat.isGroup} ring={ring} />
          </span>
        ) : (
          <Avatar name={chat.name} jid={chat.jid} size={36} group={chat.isGroup} />
        )}
        <span className="wz-conv-header__text">
          <span className="wz-conv-header__name">
            {chat.name}
            <VerifiedTick chat={chat} />
            {!!chat.disappearing && (
              <span
                className="wz-conv-header__ghost"
                title={t('Disappearing messages: {0}. WhatsZori keeps them.', {
                  0: timerLabel(chat.disappearing),
                })}
              >
                <Timer size={14} aria-label={t('Disappearing messages on')} />
              </span>
            )}
            {ghosted && (
              <span className="wz-conv-header__ghost" title={t('Ghost mode in this chat')}>
                <Ghost size={14} aria-label={t('Ghost mode')} />
              </span>
            )}
          </span>
          <span
            className={`wz-conv-header__status${status.accent ? ' wz-conv-header__status--accent' : ''}`}
            aria-live="polite"
          >
            {status.text}
          </span>
        </span>
      </button>
      <div className="wz-conv-header__actions">
        <PluginSlot name="chat.header.actions" props={{ chat: toPluginChat(chat) }} />
        <PanelButtons chat={chat} />
        <IconButton
          label={t('Search in chat')}
          hint="Ctrl F"
          icon={<Search size={18} />}
          active={searchOpen}
          onClick={() => useUI.getState().setChatSearchOpen(!searchOpen)}
        />
        <IconButton
          label={chat.muted ? t('Unmute') : t('Mute')}
          icon={chat.muted ? <BellOff size={18} /> : <Bell size={18} />}
          onClick={() => void chats.setMuted(chat.jid, !chat.muted)}
        />
        <IconButton
          label={t('More')}
          icon={<MoreVertical size={18} />}
          aria-haspopup="menu"
          aria-expanded={!!menu}
          onClick={(e) => setMenu(e.currentTarget.getBoundingClientRect())}
        />
      </div>
      <Menu
        open={!!menu}
        anchor={menu}
        onClose={close}
        items={items}
        label={t('Chat actions')}
        placement="bottom-end"
      />
    </header>
  );
}
