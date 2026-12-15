import { useCallback, useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { backend, type StorageKind, type StorageUsage } from '../../../api';
import { plural, t } from '../../../i18n';
import { formatFileSize } from '../../../lib/format';
import { toastError, toastInfo } from '../../../stores/toasts';
import { Avatar, Button, Dialog, Spinner } from '../../../ui';
import { Group, Page } from './common';
import './StorageSection.css';

// Settings → Storage: what the chats take on this computer, and clearing downloaded files. The
// messages stay; a cleared photo keeps its thumbnail and comes back when opened, while WhatsApp
// still has it.

export const STORAGE_KINDS: { id: StorageKind; label: string }[] = [
  { id: 'photos', label: t('Photos') },
  { id: 'videos', label: t('Videos') },
  { id: 'audio', label: t('Voice and audio') },
  { id: 'documents', label: t('Documents') },
  { id: 'stickers', label: t('Stickers') },
];

const AGES = [
  { value: '0', label: t('All of them') },
  { value: '30', label: t('Older than a month') },
  { value: '90', label: t('Older than 3 months') },
  { value: '365', label: t('Older than a year') },
];

function KindBar({ kinds, total }: { kinds: Partial<Record<StorageKind, number>>; total: number }) {
  if (total <= 0) return <div className="wz-storage-bar wz-storage-bar--empty" />;
  return (
    <div className="wz-storage-bar" aria-hidden="true">
      {STORAGE_KINDS.map((k) =>
        kinds[k.id] ? (
          <span
            key={k.id}
            className={`wz-storage-bar__part wz-storage--${k.id}`}
            style={{ flexGrow: kinds[k.id] }}
          />
        ) : null,
      )}
    </div>
  );
}

export function StorageSection() {
  const [usage, setUsage] = useState<StorageUsage | null>(null);
  const [clearing, setClearing] = useState<{ jid: string; name: string } | null>(null);
  const load = useCallback(() => {
    backend.storage
      .usage()
      .then(setUsage)
      .catch((err) => toastError(err));
  }, []);
  useEffect(load, [load]);

  return (
    <Page
      title={t('Storage')}
      lead={t('What your chats take on this computer. Clearing files keeps the messages.')}
    >
      {!usage ? (
        <div className="wz-storage-loading">
          <Spinner size={18} />
        </div>
      ) : (
        <>
          <Group>
            <div className="wz-storage-total">
              <div className="wz-storage-total__num">
                {formatFileSize(usage.media + usage.database + usage.avatars + usage.sounds)}
              </div>
              <KindBar kinds={usage.kinds} total={usage.media} />
              <ul className="wz-storage-legend">
                {STORAGE_KINDS.map((k) => (
                  <li key={k.id}>
                    <span className={`wz-storage-dot wz-storage--${k.id}`} />
                    {k.label} <b>{formatFileSize(usage.kinds[k.id] ?? 0)}</b>
                  </li>
                ))}
                <li>
                  <span className="wz-storage-dot wz-storage--db" />
                  {t('Messages')} <b>{formatFileSize(usage.database)}</b>
                </li>
                <li>
                  <span className="wz-storage-dot wz-storage--db" />
                  {t('Profile photos')} <b>{formatFileSize(usage.avatars)}</b>
                </li>
                {usage.sounds > 0 && (
                  <li>
                    <span className="wz-storage-dot wz-storage--db" />
                    {t('Your sounds')} <b>{formatFileSize(usage.sounds)}</b>
                  </li>
                )}
              </ul>
              <div>
                <Button
                  size="sm"
                  icon={<Trash2 size={14} />}
                  disabled={usage.media === 0 && !usage.sounds}
                  onClick={() => setClearing({ jid: '', name: '' })}
                >
                  {t('Clear files…')}
                </Button>
              </div>
            </div>
          </Group>
          <Group title={t('By chat')}>
            {usage.chats.length === 0 ? (
              <p className="wz-storage-empty">{t('No downloaded files yet.')}</p>
            ) : (
              <ul className="wz-storage-chats">
                {usage.chats.map((c) => (
                  <li key={c.jid} className="wz-storage-chat">
                    <Avatar name={c.name} jid={c.jid} size={36} group={c.isGroup} />
                    <div className="wz-storage-chat__text">
                      <div className="wz-storage-chat__top">
                        <span className="wz-storage-chat__name">{c.name}</span>
                        <span className="wz-storage-chat__size">{formatFileSize(c.bytes)}</span>
                      </div>
                      <KindBar kinds={c.kinds} total={c.bytes} />
                      <span className="wz-storage-chat__files">
                        {plural(c.files, '{n} file', '{n} files')}
                      </span>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={<Trash2 size={14} />}
                      onClick={() => setClearing({ jid: c.jid, name: c.name })}
                    >
                      {t('Clear')}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </Group>
        </>
      )}
      {clearing && (
        <ClearDialog
          jid={clearing.jid}
          name={clearing.name}
          onClose={() => setClearing(null)}
          onDone={() => {
            setClearing(null);
            load();
          }}
        />
      )}
    </Page>
  );
}

function ClearDialog({
  jid,
  name,
  onClose,
  onDone,
}: {
  jid: string;
  name: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [kinds, setKinds] = useState<Set<StorageKind>>(
    () => new Set(['photos', 'videos', 'audio', 'documents']),
  );
  const [age, setAge] = useState('0');
  const [busy, setBusy] = useState(false);
  const toggle = (k: StorageKind) =>
    setKinds((cur) => {
      const next = new Set(cur);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });

  const clear = async () => {
    setBusy(true);
    try {
      const freed = await backend.storage.clear(jid, Number(age), [...kinds]);
      toastInfo(t('{0} freed', { 0: formatFileSize(freed) }));
      onDone();
    } catch (err) {
      toastError(err);
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      title={jid ? t('Clear files in {0}', { 0: name }) : t('Clear files in every chat')}
      onClose={busy ? () => {} : onClose}
      width={440}
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button variant="danger" disabled={busy || kinds.size === 0} onClick={() => void clear()}>
            {busy ? <Spinner size={14} /> : t('Clear')}
          </Button>
        </>
      }
    >
      <div className="wz-storage-clear">
        <p className="wz-storage-clear__lead">
          {t(
            'The files leave this computer; the messages stay. Photos keep a small preview, and anything you open comes back from WhatsApp while WhatsApp still has it.',
          )}
        </p>
        <div className="wz-storage-clear__kinds">
          {STORAGE_KINDS.map((k) => (
            <label key={k.id} className="wz-storage-check">
              <input type="checkbox" checked={kinds.has(k.id)} onChange={() => toggle(k.id)} />
              <span className={`wz-storage-dot wz-storage--${k.id}`} />
              {k.label}
            </label>
          ))}
          {!jid && (
            // the user's own notification and sticker sounds: kept unless asked for
            <label
              className="wz-storage-check"
              title={t('The sounds you uploaded; built-in ones stay')}
            >
              <input
                type="checkbox"
                checked={kinds.has('sounds')}
                onChange={() => toggle('sounds')}
              />
              <span className="wz-storage-dot wz-storage--db" />
              {t('Your sounds')}
            </label>
          )}
        </div>
        <div className="wz-storage-clear__ages" role="radiogroup" aria-label={t('Which files')}>
          {AGES.map((a) => (
            <label key={a.value} className="wz-storage-check">
              <input
                type="radio"
                name="wz-storage-age"
                checked={age === a.value}
                onChange={() => setAge(a.value)}
              />
              {a.label}
            </label>
          ))}
        </div>
      </div>
    </Dialog>
  );
}
