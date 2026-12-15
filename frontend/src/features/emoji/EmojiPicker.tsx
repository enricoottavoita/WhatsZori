import { useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { Check, Clock, ImagePlus, Pencil, Plus, Search, Star, Trash2 } from 'lucide-react';
import { useStickerPacks } from '../../stores/stickerPacks';
import { backend, type JID, type Sticker } from '../../api';
import { useMessages } from '../../stores/messages';
import { toastError } from '../../stores/toasts';
import { Input, Segmented, Spinner } from '../../ui';
import {
  loadEmoji,
  recentEmoji,
  rememberEmoji,
  saveTone,
  savedTone,
  searchEmoji,
  withTone,
  type EmojiGroup,
  type EmojiItem,
} from './emoji-data';
import { makeSticker } from './make-sticker';
import './EmojiPicker.css';

import { t } from '../../i18n';
const TONES = ['✋', '✋🏻', '✋🏼', '✋🏽', '✋🏾', '✋🏿'];

type Tab = 'emoji' | 'stickers';

// The composer's emoji button: the whole emoji set, and a sticker tab.
export function EmojiPicker({
  jid,
  onEmoji,
  onClose,
  emojiOnly,
}: {
  jid: JID;
  onEmoji: (e: string) => void;
  onClose: () => void;
  // a reaction: no sticker tab
  emojiOnly?: boolean;
}) {
  const [tab, setTab] = useState<Tab>('emoji');
  if (emojiOnly)
    return (
      <div className="wz-picker">
        <EmojiTab onEmoji={onEmoji} />
      </div>
    );
  return (
    <div className="wz-picker">
      <div className="wz-picker__tabs">
        <Segmented<Tab>
          label={t('Picker')}
          size="sm"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'emoji', label: t('Emoji') },
            { value: 'stickers', label: t('Stickers') },
          ]}
        />
      </div>
      {tab === 'emoji' ? <EmojiTab onEmoji={onEmoji} /> : <StickerTab jid={jid} onSent={onClose} />}
    </div>
  );
}

function EmojiTab({ onEmoji }: { onEmoji: (e: string) => void }) {
  const [groups, setGroups] = useState<EmojiGroup[] | null>(null);
  const [query, setQuery] = useState('');
  const [tone, setTone] = useState(savedTone);
  const [recent, setRecent] = useState(recentEmoji);
  const body = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    loadEmoji()
      .then((g) => alive && setGroups(g))
      .catch((err) => toastError(err));
    const t = window.setTimeout(() => input.current?.focus(), 0);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, []);

  const results = useMemo(
    () => (groups && query.trim() ? searchEmoji(groups, query) : null),
    [groups, query],
  );

  const pick = (e: string) => {
    rememberEmoji(e);
    setRecent(recentEmoji());
    onEmoji(e);
  };

  const cell = (it: EmojiItem) => {
    const e = withTone(it, tone);
    return (
      <button
        key={it.emoji}
        type="button"
        className="wz-picker__emoji"
        title={it.label}
        aria-label={it.label}
        onClick={() => pick(e)}
      >
        {e}
      </button>
    );
  };

  return (
    <>
      <div className="wz-picker__search">
        <Input
          ref={input}
          icon={<Search size={14} />}
          placeholder={t('Search emoji')}
          aria-label={t('Search emoji')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button
          type="button"
          className="wz-picker__tone"
          title={t('Skin tone')}
          aria-label={t('Skin tone')}
          onClick={() => {
            const next = (tone + 1) % TONES.length;
            setTone(next);
            saveTone(next);
          }}
        >
          {TONES[tone]}
        </button>
      </div>
      {!results && groups && (
        <nav className="wz-picker__groups" aria-label={t('Emoji categories')}>
          {recent.length > 0 && (
            <button
              type="button"
              title={t('Recent')}
              aria-label={t('Recent')}
              onClick={() => body.current?.scrollTo({ top: 0 })}
            >
              <Clock size={16} />
            </button>
          )}
          {groups.map((g) => (
            <button
              key={g.key}
              type="button"
              title={g.label}
              aria-label={g.label}
              onClick={() =>
                body.current
                  ?.querySelector(`[data-group="${g.key}"]`)
                  ?.scrollIntoView({ block: 'start' })
              }
            >
              {g.icon}
            </button>
          ))}
        </nav>
      )}
      <div className="wz-picker__body" ref={body}>
        {!groups && (
          <div className="wz-picker__loading">
            <Spinner size={18} />
          </div>
        )}
        {results &&
          (results.length ? (
            <div className="wz-picker__grid">{results.map(cell)}</div>
          ) : (
            <p className="wz-picker__empty">{t('No emoji found')}</p>
          ))}
        {!results && groups && (
          <>
            {recent.length > 0 && (
              <section>
                <h3 className="wz-picker__heading">{t('Recent')}</h3>
                <div className="wz-picker__grid">
                  {recent.map((e) => (
                    <button
                      key={e}
                      type="button"
                      className="wz-picker__emoji"
                      aria-label={e}
                      onClick={() => pick(e)}
                    >
                      {e}
                    </button>
                  ))}
                </div>
              </section>
            )}
            {groups.map((g) => (
              <section key={g.key} data-group={g.key}>
                <h3 className="wz-picker__heading">{g.label}</h3>
                <div className="wz-picker__grid">{g.items.map(cell)}</div>
              </section>
            ))}
          </>
        )}
      </div>
    </>
  );
}

// which sticker set is open: the recent ones, My stickers, or a pack (its id)
type Shelf = 'recent' | 'mine' | (string & {});

const SHELF_KEY = 'wz-sticker-shelf';

function savedShelf(): Shelf {
  try {
    return localStorage.getItem(SHELF_KEY) || 'mine';
  } catch {
    return 'mine';
  }
}

function StickerTab({ jid, onSent }: { jid: JID; onSent: () => void }) {
  const [mine, setMine] = useState<Sticker[] | null>(null);
  const [recent, setRecent] = useState<Sticker[]>([]);
  const packs = useStickerPacks((s) => s.packs);
  const [shelf, setShelfState] = useState<Shelf>(savedShelf);
  const [busy, setBusy] = useState(false);
  const [naming, setNaming] = useState<{ id: string | null; name: string } | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const setShelf = (s: Shelf) => {
    setShelfState(s);
    try {
      localStorage.setItem(SHELF_KEY, s);
    } catch {
      // only a convenience
    }
  };

  const load = () => {
    backend.stickers
      .mine()
      .then(setMine)
      .catch(() => setMine([]));
    backend.stickers
      .recent()
      .then(setRecent)
      .catch(() => setRecent([]));
    void useStickerPacks.getState().load();
  };
  useEffect(load, []);

  const pack = packs?.find((p) => p.id === shelf);
  // a pack that went away falls back to My stickers
  const open: Shelf = shelf === 'recent' || shelf === 'mine' || pack ? shelf : 'mine';
  const own = !pack || pack.id.startsWith('my-');

  const send = async (s: Sticker) => {
    try {
      const m = await backend.stickers.send(jid, s.id);
      useMessages.getState().receive([m]);
      onSent();
    } catch (err) {
      toastError(err, t('Sticker not sent'));
    }
  };

  const add = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setBusy(true);
    try {
      const picture = await makeSticker(f);
      if (pack) await backend.stickers.addTo(picture, pack.id);
      else await backend.stickers.add(picture);
      load();
    } catch (err) {
      toastError(err, t('Could not make a sticker'));
    } finally {
      setBusy(false);
    }
  };

  const saveName = async () => {
    if (!naming || !naming.name.trim()) return;
    try {
      if (naming.id) {
        await backend.stickers.renamePack(naming.id, naming.name);
      } else {
        const p = await backend.stickers.createPack(naming.name);
        setShelf(p.id);
      }
      setNaming(null);
      void useStickerPacks.getState().load();
    } catch (err) {
      toastError(err);
    }
  };

  const removePack = async (id: string, name: string) => {
    if (!window.confirm(t('Remove the pack “{0}” and its stickers?', { 0: name }))) return;
    try {
      await backend.stickers.removePack(id);
      setShelf('mine');
      void useStickerPacks.getState().load();
    } catch (err) {
      toastError(err);
    }
  };

  const grid = (list: Sticker[], removable: boolean) => (
    <div className="wz-picker__stickers">
      {list.map((s) => (
        <div key={s.id} className="wz-picker__sticker">
          <button
            type="button"
            aria-label={t('Send sticker')}
            onClick={() => void send(s)}
            style={{ backgroundImage: `url("${s.url}")` }}
          />
          {removable && (
            <button
              type="button"
              className="wz-picker__sticker-remove"
              aria-label={t('Remove sticker')}
              title={t('Remove')}
              onClick={() =>
                void backend.stickers
                  .remove(s.id)
                  .then(load)
                  .catch((err) => toastError(err))
              }
            >
              <Trash2 size={12} />
            </button>
          )}
        </div>
      ))}
    </div>
  );

  const addButton = own && (
    <button
      type="button"
      className="wz-picker__add"
      disabled={busy}
      onClick={() => file.current?.click()}
    >
      {busy ? <Spinner size={12} /> : <ImagePlus size={14} />} {t('Add from a picture')}
    </button>
  );

  let body: ReactNode;
  if (naming) {
    body = (
      <form
        className="wz-picker__naming"
        onSubmit={(e) => {
          e.preventDefault();
          void saveName();
        }}
      >
        <h3 className="wz-picker__heading">{naming.id ? t('Rename pack') : t('New pack')}</h3>
        <Input
          autoFocus
          maxLength={64}
          placeholder={t('Pack name')}
          aria-label={t('Pack name')}
          value={naming.name}
          onChange={(e) => setNaming({ ...naming, name: e.target.value })}
        />
        <div className="wz-picker__naming-buttons">
          <button type="button" className="wz-picker__add" onClick={() => setNaming(null)}>
            {t('Cancel')}
          </button>
          <button type="submit" className="wz-picker__add" disabled={!naming.name.trim()}>
            <Check size={14} /> {naming.id ? t('Save') : t('Create')}
          </button>
        </div>
      </form>
    );
  } else if (open === 'recent') {
    body = (
      <section>
        <h3 className="wz-picker__heading">{t('From your chats')}</h3>
        {recent.length === 0 ? (
          <p className="wz-picker__empty">{t('Stickers from your chats show up here.')}</p>
        ) : (
          grid(recent, false)
        )}
      </section>
    );
  } else if (pack) {
    body = (
      <section>
        <h3 className="wz-picker__heading">
          <span className="wz-picker__pack-name" title={pack.publisher}>
            {pack.name}
          </span>
          <span className="wz-picker__pack-actions">
            {addButton}
            {own && (
              <button
                type="button"
                className="wz-picker__icon-btn"
                aria-label={t('Rename pack')}
                title={t('Rename pack')}
                onClick={() => setNaming({ id: pack.id, name: pack.name })}
              >
                <Pencil size={13} />
              </button>
            )}
            <button
              type="button"
              className="wz-picker__icon-btn wz-picker__icon-btn--danger"
              aria-label={t('Remove pack')}
              title={t('Remove pack')}
              onClick={() => void removePack(pack.id, pack.name)}
            >
              <Trash2 size={13} />
            </button>
          </span>
        </h3>
        {pack.stickers.length === 0 ? (
          <p className="wz-picker__empty">
            {t('Add pictures to this pack; each becomes a sticker.')}
          </p>
        ) : (
          grid(pack.stickers, own)
        )}
      </section>
    );
  } else {
    body = (
      <section>
        <h3 className="wz-picker__heading">
          {t('My stickers')}
          {addButton}
        </h3>
        {mine && mine.length === 0 ? (
          <p className="wz-picker__empty">
            {t(
              'Make one from any picture. It becomes a 512×512 sticker with a transparent border.',
            )}
          </p>
        ) : (
          grid(mine ?? [], true)
        )}
      </section>
    );
  }

  return (
    <>
      <div className="wz-picker__shelves" role="tablist" aria-label={t('Sticker packs')}>
        <button
          type="button"
          role="tab"
          aria-selected={open === 'recent' && !naming}
          className="wz-picker__shelf"
          title={t('From your chats')}
          onClick={() => {
            setNaming(null);
            setShelf('recent');
          }}
        >
          <Clock size={18} />
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={open === 'mine' && !naming}
          className="wz-picker__shelf"
          title={t('My stickers')}
          onClick={() => {
            setNaming(null);
            setShelf('mine');
          }}
        >
          <Star size={18} />
        </button>
        {(packs ?? []).map((p) => (
          <button
            key={p.id}
            type="button"
            role="tab"
            aria-selected={open === p.id && !naming}
            className="wz-picker__shelf"
            title={p.name}
            onClick={() => {
              setNaming(null);
              setShelf(p.id);
            }}
            style={p.stickers[0] ? { backgroundImage: `url("${p.stickers[0].url}")` } : undefined}
          >
            {!p.stickers[0] && (
              <span className="wz-picker__shelf-letter">{p.name.slice(0, 1)}</span>
            )}
          </button>
        ))}
        <button
          type="button"
          className="wz-picker__shelf wz-picker__shelf--new"
          title={t('New pack')}
          aria-label={t('New pack')}
          onClick={() => setNaming({ id: null, name: '' })}
        >
          <Plus size={16} />
        </button>
      </div>
      <div className="wz-picker__body">
        <input
          ref={file}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          hidden
          onChange={(e) => void add(e)}
        />
        {body}
      </div>
    </>
  );
}
