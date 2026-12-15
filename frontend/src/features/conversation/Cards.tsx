import { useEffect, useState } from 'react';
import {
  CalendarClock,
  CalendarX,
  Check,
  Copy,
  MapPin,
  MessageCircle,
  Pencil,
  Plus,
  Sticker,
  Video,
} from 'lucide-react';
import { useStickerPacks } from '../../stores/stickerPacks';
import { Button, Dialog, Spinner } from '../../ui';
import { backend, type ContactCard as Card, type Message } from '../../api';
import { EventDialog } from '../composer/SendDialogs';
import { formatTime, initials, nameHue } from '../../lib/format';
import { useChats } from '../../stores/chats';
import { toastError, useToasts } from '../../stores/toasts';
import './Cards.css';

import { plural, t } from '../../i18n';
// Shared contacts (vCards), events and sticker packs, as cards in the bubble.

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    useToasts.getState().push({ kind: 'info', text: `${what} copied` });
  } catch {
    // it's on screen anyway
  }
}

function OneContact({ c }: { c: Card }) {
  const wa = c.phones.find((p) => p.jid);
  const hue = nameHue(c.name);
  return (
    <div className="wz-vcard">
      <div className="wz-vcard__head">
        <span
          className="wz-vcard__avatar"
          style={{ background: `hsl(${hue} 45% 52%)` }}
          aria-hidden="true"
        >
          {initials(c.name)}
        </span>
        <div className="wz-vcard__who">
          <span className="wz-vcard__name">{c.name || t('Contact')}</span>
          {c.org && <span className="wz-vcard__org">{c.org}</span>}
        </div>
      </div>
      {(c.phones.length > 0 || c.emails.length > 0) && (
        <ul className="wz-vcard__lines">
          {c.phones.map((p, i) => (
            <li key={`p${i}`}>
              <button
                type="button"
                className="wz-vcard__line"
                onClick={() => void copy(p.number, 'Number')}
                title={t('Copy the number')}
              >
                <span className="wz-selectable">{p.number}</span>
                {p.label && <span className="wz-vcard__label">{p.label}</span>}
                <Copy size={12} className="wz-vcard__copy" />
              </button>
            </li>
          ))}
          {c.emails.map((e, i) => (
            <li key={`e${i}`}>
              <a className="wz-vcard__line" href={`mailto:${e}`}>
                <span>{e}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
      <div className="wz-vcard__actions">
        {wa ? (
          <button
            type="button"
            className="wz-loc__action"
            onClick={() => void useChats.getState().openWith(wa.jid!)}
          >
            <MessageCircle size={13} /> {t('Message')}
          </button>
        ) : (
          <span className="wz-vcard__note">{t('Not on WhatsApp')}</span>
        )}
      </div>
    </div>
  );
}

export function ContactCards({ m }: { m: Message }) {
  const list = m.contacts!;
  return (
    <div className="wz-vcards">
      {list.length > 1 && <span className="wz-vcards__count">{list.length} contacts</span>}
      {list.map((c, i) => (
        <OneContact key={i} c={c} />
      ))}
    </div>
  );
}

const MONTH = new Intl.DateTimeFormat(undefined, { month: 'short' });
const DAY_LONG = new Intl.DateTimeFormat(undefined, {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
});

function sameDay(a: number, b: number) {
  return new Date(a).toDateString() === new Date(b).toDateString();
}

export function EventCard({ m }: { m: Message }) {
  const ev = m.event!;
  const start = ev.start || m.timestamp;
  const d = new Date(start);
  const [now] = useState(() => Date.now());
  const past = (ev.end || start) < now;
  let when = `${DAY_LONG.format(d)}, ${formatTime(start)}`;
  if (ev.end) {
    when += sameDay(start, ev.end)
      ? ` – ${formatTime(ev.end)}`
      : ` – ${DAY_LONG.format(new Date(ev.end))}, ${formatTime(ev.end)}`;
  }
  const [editing, setEditing] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const [busy, setBusy] = useState(false);
  // our own events can be changed or called off (scheduled calls are the phone's)
  const mine = m.fromMe && !ev.canceled && !ev.call && !m.deleted;
  const mapUrl =
    ev.lat || ev.lon
      ? `https://www.openstreetmap.org/?mlat=${ev.lat}&mlon=${ev.lon}#map=16/${ev.lat}/${ev.lon}`
      : '';

  return (
    <div
      className={`wz-event${ev.cover ? ' wz-event--cover' : ''}${ev.canceled ? ' wz-event--canceled' : ''}${past ? ' wz-event--past' : ''}`}
    >
      {ev.cover && <img className="wz-event__cover" src={ev.cover} alt="" draggable={false} />}
      <div className="wz-event__head">
        <span className="wz-event__date" aria-hidden="true">
          <span className="wz-event__month">{MONTH.format(d)}</span>
          <span className="wz-event__day">{d.getDate()}</span>
        </span>
        <div className="wz-event__who">
          <span className="wz-event__tag">
            {ev.canceled ? t('Canceled') : ev.call ? t('Scheduled call') : t('Event')}
          </span>
          <span className="wz-event__name">{ev.name || t('Event')}</span>
        </div>
      </div>
      <ul className="wz-event__lines">
        <li>
          <CalendarClock size={14} />
          <span>{when}</span>
        </li>
        {ev.place && (
          <li>
            <MapPin size={14} />
            {mapUrl ? (
              <a href={mapUrl} target="_blank" rel="noreferrer noopener">
                {ev.place}
              </a>
            ) : (
              <span>{ev.place}</span>
            )}
          </li>
        )}
        {ev.joinLink && (
          <li>
            <Video size={14} />
            <a href={ev.joinLink} target="_blank" rel="noreferrer noopener">
              {ev.call ? t('Join the call') : t('Join link')}
            </a>
          </li>
        )}
      </ul>
      {ev.description && (
        <p className="wz-event__desc wz-selectable" dir="auto">
          {ev.description}
        </p>
      )}
      {mine && !past && (
        <div className="wz-event__actions">
          <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
            <Pencil size={14} /> {t('Edit')}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setCanceling(true)}>
            <CalendarX size={14} /> {t('Cancel event')}
          </Button>
        </div>
      )}
      {editing && <EventDialog jid={m.chatJid} edit={m} onClose={() => setEditing(false)} />}
      <Dialog
        open={canceling}
        title={t('Cancel this event?')}
        onClose={() => setCanceling(false)}
        footer={
          <>
            <Button onClick={() => setCanceling(false)}>{t('Keep it')}</Button>
            <Button
              variant="danger"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                backend.messages
                  .cancelEvent(m.pk)
                  .then(() => setCanceling(false))
                  .catch((err) => toastError(err))
                  .finally(() => setBusy(false));
              }}
            >
              {busy ? <Spinner size={14} /> : t('Cancel event')}
            </Button>
          </>
        }
      >
        <p className="wz-dialog-text">
          {t('Everyone in the chat will see that “{0}” is canceled.', { 0: ev.name || t('Event') })}
        </p>
      </Dialog>
    </div>
  );
}

// a sticker pack someone shared: save it whole, then it's a tab in the sticker picker
export function StickerPackCard({ m }: { m: Message }) {
  const info = m.stickerPack!;
  const packs = useStickerPacks((s) => s.packs);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!useStickerPacks.getState().packs) void useStickerPacks.getState().load();
  }, []);
  const saved = !!packs?.some((p) => p.id === info.folder);
  const save = async () => {
    setBusy(true);
    const p = await useStickerPacks.getState().saveShared(m.pk);
    setBusy(false);
    if (p)
      useToasts
        .getState()
        .push({ kind: 'info', text: t('“{0}” is in your stickers', { 0: p.name }) });
  };
  return (
    <div className="wz-packcard">
      <span className="wz-packcard__icon" aria-hidden="true">
        <Sticker size={26} />
      </span>
      <span className="wz-packcard__text">
        <span className="wz-packcard__name">{info.name || t('Sticker pack')}</span>
        <span className="wz-packcard__meta">
          {[info.publisher, plural(info.count, '{n} sticker', '{n} stickers')]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </span>
      <button
        type="button"
        className="wz-packcard__btn"
        disabled={busy || saved}
        onClick={() => void save()}
      >
        {saved ? (
          <>
            <Check size={14} /> {t('Saved')}
          </>
        ) : busy ? (
          <Spinner size={14} />
        ) : (
          <>
            <Plus size={14} /> {t('Save pack')}
          </>
        )}
      </button>
    </div>
  );
}
