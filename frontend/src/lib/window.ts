// Which window this page is: the main one, the notification window, one chat on its own
// (?window=chat&jid=…), or an empty page Go parks a window on to free memory (idle: the
// notification window between notifications; sleep: the main window long in the tray).

const params = typeof location !== 'undefined' ? new URLSearchParams(location.search) : null;

export type WindowKind = 'main' | 'toast' | 'chat' | 'idle' | 'sleep';

const kind = params?.get('window');
export const windowKind: WindowKind =
  kind === 'toast' || kind === 'chat' || kind === 'idle' || kind === 'sleep' ? kind : 'main';

// the chat a chat window shows
export const chatWindowJid: string = windowKind === 'chat' ? (params?.get('jid') ?? '') : '';
