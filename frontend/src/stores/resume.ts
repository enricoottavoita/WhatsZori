import type { JID } from '../api';
import { useUI } from './ui';

// The page can start over while the app runs: Go puts it to sleep after a while in the tray and
// loads it again when the window comes back. What the user was in the middle of (the open chat,
// unsent drafts with their mentions) rides along in sessionStorage, which survives that reload
// but not a restart.

const KEY = 'wz-resume';

interface Saved {
  activeChat: JID | null;
  drafts: Record<JID, { draft: string; mentions: Record<string, JID> }>;
}

export function startResume(): () => void {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (raw) {
      const s = JSON.parse(raw) as Saved;
      const ui = useUI.getState();
      for (const [jid, d] of Object.entries(s.drafts ?? {})) {
        ui.setDraft(jid, d.draft);
        for (const [label, who] of Object.entries(d.mentions ?? {})) ui.addMention(jid, label, who);
      }
      if (s.activeChat) ui.openChat(s.activeChat);
    }
  } catch {
    // nothing kept, or storage off: start fresh
  }
  let timer = 0;
  const save = () => {
    const { activeChat, composer } = useUI.getState();
    const drafts: Saved['drafts'] = {};
    for (const [jid, c] of Object.entries(composer)) {
      if (c.draft.trim()) drafts[jid] = { draft: c.draft, mentions: c.mentions };
    }
    try {
      sessionStorage.setItem(KEY, JSON.stringify({ activeChat, drafts } satisfies Saved));
    } catch {
      // full or off: only a convenience
    }
  };
  const off = useUI.subscribe((s, prev) => {
    if (s.activeChat === prev.activeChat && s.composer === prev.composer) return;
    window.clearTimeout(timer);
    timer = window.setTimeout(save, 400);
  });
  return () => {
    window.clearTimeout(timer);
    off();
  };
}
