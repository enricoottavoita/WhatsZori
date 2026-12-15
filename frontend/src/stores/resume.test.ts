import { afterEach, describe, expect, it, vi } from 'vitest';
import { startResume } from './resume';
import { composerFor, useUI } from './ui';

describe('resume after the page sleeps', () => {
  afterEach(() => {
    sessionStorage.clear();
    vi.useRealTimers();
  });

  it('keeps the open chat and drafts across a reload', () => {
    vi.useFakeTimers();
    useUI.setState({ activeChat: null, composer: {} });
    const stop = startResume();
    useUI.getState().openChat('a@s.whatsapp.net');
    useUI.getState().setDraft('a@s.whatsapp.net', 'half a thought, @Anna');
    useUI.getState().addMention('a@s.whatsapp.net', '@Anna', 'anna@s.whatsapp.net');
    useUI.getState().setDraft('b@s.whatsapp.net', '   ');
    vi.advanceTimersByTime(500);
    stop();

    // "reload": the stores start empty, the page starts over
    useUI.setState({ activeChat: null, composer: {} });
    const stop2 = startResume();
    const ui = useUI.getState();
    expect(ui.activeChat).toBe('a@s.whatsapp.net');
    const c = composerFor(ui, 'a@s.whatsapp.net');
    expect(c.draft).toBe('half a thought, @Anna');
    expect(c.mentions['@Anna']).toBe('anna@s.whatsapp.net');
    // empty drafts aren't kept
    expect(ui.composer['b@s.whatsapp.net']).toBeUndefined();
    stop2();
  });
});
