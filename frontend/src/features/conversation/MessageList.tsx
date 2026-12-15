import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ChevronDown } from 'lucide-react';
import type { Chat, Message, MessagePK } from '../../api';
import { useMessages } from '../../stores/messages';
import { useUI } from '../../stores/ui';
import { Badge, Spinner, type PopoverAnchor } from '../../ui';
import { MessageMenu } from '../message-menu/MessageMenu';
import { Bubble } from './Bubble';
import { EditHistoryPopover } from './EditHistoryPopover';
import { EmptyChat } from './EmptyStates';
import { buildRows, firstUnread } from './rows';
import { plural } from '../../i18n';
import './MessageList.css';

import { t } from '../../i18n';
const NEAR_BOTTOM = 120;
const LOAD_OLDER_AT = 600;

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export function MessageList({ chat }: { chat: Chat }) {
  const jid = chat.jid;
  const state = useMessages((s) => s.byChat[jid]);
  const focus = useUI((s) => s.focusMessage);
  const selection = useUI((s) => (s.selection?.jid === jid ? s.selection.pks : null));
  const scrollRef = useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = useState(true);
  const [newCount, setNewCount] = useState(0);
  const [floatingDay, setFloatingDay] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<MessagePK | null>(null);
  const [menu, setMenu] = useState<{ m: Message; anchor: PopoverAnchor } | null>(null);
  const [history, setHistory] = useState<{ m: Message; anchor: PopoverAnchor } | null>(null);
  const dayTimer = useRef<number | undefined>(undefined);
  // programmatic scrolls (initial pin, jumps) shouldn't flash the day label
  const userScrollAt = useRef(0);
  const markUserScroll = () => {
    userScrollAt.current = Date.now();
  };
  const initialScrollDone = useRef(false);
  // distance from the bottom before an older page lands, so we can restore it
  const anchorFromBottom = useRef<number | null>(null);

  const items = useMemo(() => state?.items ?? [], [state?.items]);
  // "N unread messages": how many were unread when the chat was opened, and where they start;
  // it stays put while the chat is open
  const [unreadCount] = useState(() => chat.unread);
  const [unreadAt, setUnreadAt] = useState<string | null | undefined>(undefined);
  if (unreadAt === undefined && state?.loaded) setUnreadAt(firstUnread(items, unreadCount));
  const unread = useMemo(
    () => (unreadAt ? { pk: unreadAt, count: unreadCount } : null),
    [unreadAt, unreadCount],
  );
  const rows = useMemo(() => buildRows(items, undefined, unread), [items, unread]);
  // messages that came in while it's open slide in; the ones already there don't
  const [openedAt] = useState(() => Date.now());

  // The virtualizer drops size changes that land during a smooth scroll (a photo loading as the
  // list glides by) and never hears of them again: the rows below then overlap it. So the rendered
  // rows are measured again once it settles: their layout box (the slide-in's transform doesn't count)
  const resyncFrame = useRef(0);
  const resyncSoon = useCallback(() => {
    if (resyncFrame.current) return;
    resyncFrame.current = requestAnimationFrame(() => {
      resyncFrame.current = 0;
      const v = virtualizerRef.current;
      const el = scrollRef.current;
      if (!v || !el || v.isScrolling) return;
      for (const row of el.querySelectorAll<HTMLElement>(':scope > div > [data-index]')) {
        const i = Number(row.dataset.index);
        const h = row.offsetHeight;
        const vi = v.measurementsCache[i];
        if (h > 0 && vi && vi.size !== h) v.resizeItem(i, h);
      }
    });
  }, []);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => (rows[i].type === 'day' ? 40 : 52),
    getItemKey: (i) => rows[i].key,
    overscan: 10,
    paddingStart: 12,
    paddingEnd: 8,
    onChange: (v) => {
      if (!v.isScrolling) resyncSoon();
    },
  });
  const virtualizerRef = useRef(virtualizer);
  virtualizerRef.current = virtualizer;

  useEffect(() => {
    // back from hidden or minimised: nothing was measured while it wasn't drawn
    const onShow = () => document.visibilityState === 'visible' && resyncSoon();
    document.addEventListener('visibilitychange', onShow);
    window.addEventListener('focus', onShow);
    return () => {
      document.removeEventListener('visibilitychange', onShow);
      window.removeEventListener('focus', onShow);
      cancelAnimationFrame(resyncFrame.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once
  }, []);

  useEffect(() => {
    void useMessages.getState().loadInitial(jid);
  }, [jid]);

  const scrollToBottom = useCallback(
    (smooth = false) => {
      if (rows.length === 0) return;
      virtualizer.scrollToIndex(rows.length - 1, {
        align: 'end',
        behavior: smooth && !reducedMotion() ? 'smooth' : 'auto',
      });
    },
    [rows.length, virtualizer],
  );

  // first paint: start at the bottom. measured heights trickle in, so pin a few frames
  useLayoutEffect(() => {
    if (initialScrollDone.current || rows.length === 0) return;
    initialScrollDone.current = true;
    let frames = 0;
    // unread messages: open on the divider, the first unread right under it; else the bottom
    const divider = rows.findIndex((r) => r.type === 'unread');
    const pin = () => {
      const el = scrollRef.current;
      if (divider > 0) virtualizer.scrollToIndex(divider, { align: 'start' });
      else if (el) el.scrollTop = el.scrollHeight;
      if (++frames < 6) requestAnimationFrame(pin);
    };
    pin();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the first rows are there
  }, [rows.length]);

  // older page prepended: keep the same content under the viewport
  const firstKey = rows[0]?.key;
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || anchorFromBottom.current === null) return;
    const dist = anchorFromBottom.current;
    anchorFromBottom.current = null;
    let frames = 0;
    const restore = () => {
      el.scrollTop = el.scrollHeight - dist;
      if (++frames < 3) requestAnimationFrame(restore);
    };
    restore();
  }, [firstKey]);

  // new messages at the end: follow if we were at the bottom or it's ours
  const lastMsg = items[items.length - 1];
  const prevLast = useRef<MessagePK | undefined>(undefined);
  useEffect(() => {
    if (!lastMsg) return;
    const prev = prevLast.current;
    prevLast.current = lastMsg.pk;
    if (!prev || prev === lastMsg.pk || !initialScrollDone.current) return;
    if (atBottom || lastMsg.fromMe) {
      requestAnimationFrame(() => scrollToBottom(true));
    } else {
      setNewCount((n) => n + 1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reacts to the tail only
  }, [lastMsg?.pk]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM;
    if (bottom !== atBottom) setAtBottom(bottom);
    if (bottom && newCount) setNewCount(0);

    if (
      el.scrollTop < LOAD_OLDER_AT &&
      state?.hasMore &&
      !state.loading &&
      initialScrollDone.current
    ) {
      anchorFromBottom.current = el.scrollHeight - el.scrollTop;
      void useMessages.getState().loadOlder(jid);
    }

    const first = virtualizer.getVirtualItems().find((v) => v.end > el.scrollTop + 8);
    if (first && Date.now() - userScrollAt.current < 1000) {
      const row = rows[first.index];
      // find the day this row belongs to
      let label: string | null = null;
      for (let i = first.index; i >= 0; i--) {
        const r = rows[i];
        if (r.type === 'day') {
          label = r.label;
          break;
        }
      }
      setFloatingDay(row && label ? label : null);
      window.clearTimeout(dayTimer.current);
      dayTimer.current = window.setTimeout(() => setFloatingDay(null), 1200);
    }
  };

  useEffect(() => () => window.clearTimeout(dayTimer.current), []);

  // jump to a quoted message (possibly not loaded yet)
  useEffect(() => {
    if (!focus || focus.jid !== jid) return;
    let cancelled = false;
    void (async () => {
      const ok = await useMessages.getState().ensureLoaded(jid, focus.pk);
      if (cancelled || !ok) return;
      requestAnimationFrame(() => {
        const current = buildRows(
          useMessages.getState().byChat[jid]?.items ?? [],
          undefined,
          unread,
        );
        const i = current.findIndex(
          (r) =>
            r.type === 'msg' && (r.key === focus.pk || !!r.album?.some((x) => x.pk === focus.pk)),
        );
        if (i < 0) return;
        virtualizer.scrollToIndex(i, { align: 'center' });
        setHighlight(focus.pk);
        // done: a chat mounted again later (back from another view) shouldn't jump here again
        if (useUI.getState().focusMessage === focus) useUI.setState({ focusMessage: null });
        window.setTimeout(() => setHighlight((h) => (h === focus.pk ? null : h)), 1700);
      });
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- nonce drives this
  }, [focus?.nonce]);

  const onMenu = useCallback((m: Message, anchor: PopoverAnchor) => setMenu({ m, anchor }), []);
  const onHistory = useCallback(
    (m: Message, anchor: PopoverAnchor) => setHistory({ m, anchor }),
    [],
  );
  const onJump = useCallback((pk: MessagePK) => useUI.getState().jumpTo(jid, pk), [jid]);
  const onReact = useCallback(
    (m: Message, emoji: string) => void useMessages.getState().react(jid, m.pk, emoji),
    [jid],
  );
  const closeMenu = useCallback(() => setMenu(null), []);
  const closeHistory = useCallback(() => setHistory(null), []);

  if (state?.loaded && items.length === 0) return <EmptyChat />;

  const vitems = virtualizer.getVirtualItems();

  return (
    <div className="wz-message-list">
      {floatingDay && (
        <div className="wz-message-list__floating-day" aria-hidden="true">
          <span className="wz-day">{floatingDay}</span>
        </div>
      )}
      <div
        ref={scrollRef}
        className="wz-message-list__scroll"
        onScroll={onScroll}
        onWheel={markUserScroll}
        onPointerDown={markUserScroll}
        onKeyDown={markUserScroll}
        onTouchMove={markUserScroll}
        // a picture or video that loaded may have changed its row's height
        onLoadCapture={resyncSoon}
        onLoadedMetadataCapture={resyncSoon}
        role="log"
        aria-label={t('Messages with {0}', { 0: chat.name })}
        aria-live="polite"
        aria-relevant="additions"
      >
        {!state?.loaded && (
          <div className="wz-message-list__loading">
            <Spinner size={18} />
          </div>
        )}
        {state?.loading && state.loaded && (
          <div className="wz-message-list__loading-older">
            <Spinner size={14} label={t('Loading older messages')} />
          </div>
        )}
        <div style={{ height: virtualizer.getTotalSize(), position: 'relative', width: '100%' }}>
          {vitems.map((vi) => {
            const row = rows[vi.index];
            return (
              <div
                key={vi.key}
                data-index={vi.index}
                ref={virtualizer.measureElement}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: '100%',
                  transform: `translateY(${vi.start}px)`,
                }}
              >
                {row.type === 'day' ? (
                  <div className="wz-day-separator" role="separator" aria-label={row.label}>
                    <span className="wz-day">{row.label}</span>
                  </div>
                ) : row.type === 'unread' ? (
                  <div className="wz-unread-separator" role="separator">
                    <span>{plural(row.count, '{n} unread message', '{n} unread messages')}</span>
                  </div>
                ) : (
                  <Bubble
                    fresh={row.message.timestamp > openedAt}
                    message={row.message}
                    album={row.album}
                    showSender={chat.isGroup && row.groupStart}
                    groupStart={row.groupStart}
                    groupEnd={row.groupEnd}
                    highlighted={highlight === row.message.pk}
                    selecting={!!selection}
                    selected={!!selection?.includes(row.message.pk)}
                    onMenu={onMenu}
                    onReact={onReact}
                    onJump={onJump}
                    onHistory={onHistory}
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>

      {!atBottom && (
        <button
          type="button"
          className="wz-jump-bottom"
          aria-label={
            newCount ? t('Jump to latest, {0} new', { 0: newCount }) : t('Jump to latest')
          }
          onClick={() => {
            setNewCount(0);
            scrollToBottom(true);
          }}
        >
          <ChevronDown size={20} strokeWidth={1.75} />
          {newCount > 0 && <Badge count={newCount} label={`${newCount} new`} />}
        </button>
      )}

      <MessageMenu
        chat={chat}
        target={menu}
        onClose={closeMenu}
        onShowHistory={(m, a) => setHistory({ m, anchor: a })}
      />
      <EditHistoryPopover target={history} onClose={closeHistory} />
    </div>
  );
}
