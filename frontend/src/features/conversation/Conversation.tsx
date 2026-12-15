import { useEffect } from 'react';
import { Paperclip } from 'lucide-react';
import type { JID } from '../../api';
import { AttachPreview } from '../attach/AttachPreview';
import { usePasteAndDrop } from '../attach/usePasteAndDrop';
import { useChats } from '../../stores/chats';
import { ChatSearch } from '../search/ChatSearch';
import { ForwardDialog } from '../selection/ForwardDialog';
import { SelectionBar } from '../selection/SelectionBar';
import { useUI } from '../../stores/ui';
import { ChatInfoPanel } from '../chat-info/ChatInfoPanel';
import { Composer } from '../composer/Composer';
import { ChannelBar } from './ChannelBar';
import { useBlocked } from '../../stores/calls';
import { toastError } from '../../stores/toasts';
import { backend, type Chat } from '../../api';
import { Button } from '../../ui';
import '../chat-list/CommunityChannel.css';
import { ConversationHeader } from './ConversationHeader';
import { MessageList } from './MessageList';
import { toPluginChat } from './plugin-adapters';
import { PluginPanel } from '../../plugin-core/host';
import { PluginSlot } from '../../plugin-core/slots';
import './Bubble.css';
import './Conversation.css';

import { t } from '../../i18n';
export function Conversation({ jid }: { jid: JID }) {
  const chat = useChats((s) => s.chats[jid]);
  const unread = chat?.unread ?? 0;
  const infoOpen = useUI((s) => s.chatInfoOpen);
  const searchOpen = useUI((s) => s.chatSearchOpen);
  const selecting = useUI((s) => s.selection?.jid === jid);
  const dragging = usePasteAndDrop(jid);
  const blocked = useBlocked((s) => !chat?.isGroup && s.jids.has(jid));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        useUI.getState().setChatSearchOpen(true);
        // already open: Ctrl+F again just refocuses the box
        document.querySelector<HTMLInputElement>('.wz-chat-search input')?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // always tell the backend on open, it also uses this as "the chat the user is looking at"
  useEffect(() => {
    void useChats.getState().markRead(jid);
  }, [jid]);

  useEffect(() => {
    if (unread > 0) void useChats.getState().markRead(jid);
  }, [jid, unread]);

  if (!chat) return null;
  return (
    <div className="wz-conversation-wrap">
      <section className="wz-conversation" aria-label={chat.name}>
        <ConversationHeader chat={chat} />
        {searchOpen && (
          <ChatSearch
            key={jid}
            jid={jid}
            onClose={() => useUI.getState().setChatSearchOpen(false)}
          />
        )}
        <PluginSlot name="conversation.banner" props={{ chat: toPluginChat(chat) }} />
        <MessageList chat={chat} />
        {selecting ? (
          <SelectionBar chat={chat} />
        ) : chat.channel ? (
          <ChannelBar chat={chat} />
        ) : chat.official ? (
          <div className="wz-channel-bar">{t('Only WhatsApp can send messages here')}</div>
        ) : blocked ? (
          <BlockedBar chat={chat} />
        ) : chat.adminsOnly ? (
          <div className="wz-channel-bar">{t('Only admins can send messages')}</div>
        ) : (
          <Composer chat={chat} />
        )}
        {dragging && (
          <div className="wz-drop-hint" aria-hidden="true">
            <Paperclip size={28} />
            <span>{t('Drop to send to {0}', { 0: chat.name })}</span>
          </div>
        )}
      </section>
      {infoOpen ? <ChatInfoPanel chat={chat} /> : <PluginPanel chat={chat} />}
      <ForwardDialog />
      <AttachPreview jid={jid} />
    </div>
  );
}

// a contact we blocked: no composer, just the way back
function BlockedBar({ chat }: { chat: Chat }) {
  return (
    <div className="wz-channel-bar wz-blocked-bar">
      <span>{t('You blocked {0}.', { 0: chat.name })}</span>
      <Button
        size="sm"
        onClick={() =>
          void backend.chats
            .setBlocked(chat.jid, false)
            .then(() => useBlocked.getState().load())
            .catch((err) => toastError(err))
        }
      >
        {t('Unblock')}
      </Button>
    </div>
  );
}
