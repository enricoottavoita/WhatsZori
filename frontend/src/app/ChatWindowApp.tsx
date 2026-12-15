import { useEffect } from 'react';
import { Window as WailsWindow } from '@wailsio/runtime';
import { backend } from '../api';
import { Conversation } from '../features/conversation/Conversation';
import { LockGate } from '../features/lock/Lock';
import { AvatarViewer } from '../features/media-viewer/AvatarViewer';
import { MediaViewer } from '../features/media-viewer/MediaViewer';
import { t } from '../i18n';
import { chatWindowJid } from '../lib/window';
import { useChats } from '../stores/chats';
import { useConnection } from '../stores/connection';
import { useUI } from '../stores/ui';
import { Logo, Spinner } from '../ui';
import { AppProviders } from './providers';
import { Toasts } from './Toasts';
import './App.css';
import './MainLayout.css';
import './ChatWindow.css';

// A chat on its own, in a window next to the main one. Same stores and events as the main
// window, minus the list, the rail, plugins and the app-wide jobs (updates, the badge).

function closeWindow() {
  if (backend.kind === 'wails') void WailsWindow.Close().catch(() => window.close());
  else window.close();
}

function ChatOnly() {
  const ready = useConnection((s) => s.ready);
  const auth = useConnection((s) => s.auth.state);
  const loaded = useChats((s) => s.loaded);
  const chat = useChats((s) => s.chats[chatWindowJid]);
  const away = useChats((s) => !!s.hiddenAway[chatWindowJid]);

  useEffect(() => {
    useUI.setState({ activeChat: chatWindowJid });
    // the chat belongs to the account that was open; another one has its own chats
    const offs = [
      backend.on('account:switched', closeWindow),
      backend.on('chat:removed', (e) => e.jid === chatWindowJid && closeWindow()),
    ];
    return () => offs.forEach((off) => off());
  }, []);

  // a hidden chat was opened from the hidden list in the main window, so it's shown here
  useEffect(() => {
    if (away) useChats.getState().revealHidden();
  }, [away]);

  useEffect(() => {
    if (chat) document.title = `${chat.name} — WhatsZori`;
  }, [chat]);

  if (!ready || (auth === 'logged-in' && !loaded))
    return (
      <div className="wz-splash">
        <Logo variant="mark" height={48} />
        <Spinner size={18} />
      </div>
    );
  if (auth !== 'logged-in' || !chat)
    return (
      <div className="wz-splash">
        <p className="wz-empty-text">{t('This chat isn’t available')}</p>
      </div>
    );
  return (
    <div className="wz-app wz-app--chat-window">
      <main className="wz-main">
        <Conversation key={chatWindowJid} jid={chatWindowJid} />
      </main>
    </div>
  );
}

export function ChatWindowApp() {
  return (
    <LockGate>
      <AppProviders lite>
        <ChatOnly />
        <MediaViewer />
        <AvatarViewer />
        <Toasts />
      </AppProviders>
    </LockGate>
  );
}
