import { useRef, useState } from 'react';
import { Check, Pencil, Play, Trash2, Upload } from 'lucide-react';
import { backend } from '../../api';
import { useSoundLibrary, useSounds } from '../../stores/sounds';
import { Button, IconButton, Input, Spinner } from '../../ui';
import { formatDuration } from '../../lib/format';
import { t } from '../../i18n';
import './Sounds.css';

export interface SoundChoice {
  id: string;
  label: string;
  // what the play button plays; none: no button
  preview?: string;
}

interface Props {
  value: string;
  onChange: (id: string) => void;
  // choices above the sounds: "Default", "System sound"…
  extra?: SoundChoice[];
  // plays a library sound; the default plays it the way a notification would
  onPreview?: (id: string) => void;
  // the user's sounds can be renamed and deleted here
  manage?: boolean;
}

const BUILTIN: Record<string, string> = {
  chime: 'Chime',
  pop: 'Pop',
  ding: 'Ding',
  bubble: 'Bubble',
  marimba: 'Marimba',
  soft: 'Soft',
  pluck: 'Pluck',
  glass: 'Glass',
};

export function soundName(id: string, name: string): string {
  return BUILTIN[id] ? t(BUILTIN[id]) : name;
}

// a sound from the library, played in the page
export function playInPage(id: string): void {
  const url = backend.sounds.url(id);
  if (url) void new Audio(url).play().catch(() => {});
}

export function SoundPicker({ value, onChange, extra = [], onPreview, manage = false }: Props) {
  const lib = useSoundLibrary();
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const preview = onPreview ?? ((id: string) => void backend.sounds.preview(id));

  const row = (
    id: string,
    label: string,
    opts: { play?: string; own?: boolean; hint?: string },
  ) => (
    <li key={id} className={`wz-sounds__row${value === id ? ' wz-sounds__row--on' : ''}`}>
      {editing?.id === id ? (
        <Input
          className="wz-sounds__rename"
          value={editing.name}
          maxLength={60}
          autoFocus
          onChange={(e) => setEditing({ id, name: e.target.value })}
          onBlur={() => {
            if (editing.name.trim()) void useSounds.getState().rename(id, editing.name.trim());
            setEditing(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            if (e.key === 'Escape') setEditing(null);
          }}
        />
      ) : (
        <button
          type="button"
          className="wz-sounds__pick"
          role="radio"
          aria-checked={value === id}
          onClick={() => {
            onChange(id);
            if (opts.play !== undefined) preview(opts.play);
          }}
        >
          <span className="wz-sounds__check">{value === id && <Check size={14} />}</span>
          <span className="wz-sounds__name">{label}</span>
          {opts.hint && <span className="wz-sounds__hint">{opts.hint}</span>}
        </button>
      )}
      {opts.play !== undefined && (
        <IconButton
          size="sm"
          label={t('Play')}
          icon={<Play size={14} />}
          onClick={() => preview(opts.play!)}
        />
      )}
      {manage && opts.own && (
        <>
          <IconButton
            size="sm"
            label={t('Rename')}
            icon={<Pencil size={14} />}
            onClick={() => setEditing({ id, name: label })}
          />
          <IconButton
            size="sm"
            label={t('Delete')}
            icon={<Trash2 size={14} />}
            onClick={() => {
              if (value === id) onChange(extra[0]?.id ?? '');
              void useSounds.getState().remove(id);
            }}
          />
        </>
      )}
    </li>
  );

  return (
    <div className="wz-sounds">
      {!lib ? (
        <Spinner size={16} />
      ) : (
        <ul className="wz-sounds__list" role="radiogroup">
          {extra.map((c) => row(c.id, c.label, { play: c.preview }))}
          {lib.sounds.map((s) =>
            row(s.id, soundName(s.id, s.name), {
              play: s.id,
              own: !s.builtin,
              hint: s.builtin ? undefined : formatDuration(Math.round(s.duration / 1000)),
            }),
          )}
        </ul>
      )}
      <div className="wz-sounds__add">
        <Button size="sm" disabled={busy} onClick={() => file.current?.click()}>
          {busy ? <Spinner size={14} /> : <Upload size={14} />} {t('Upload a sound…')}
        </Button>
        <span>{t('Up to 30 seconds; a copy is kept, so the original can be deleted.')}</span>
        <input
          ref={file}
          type="file"
          accept="audio/*"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            setBusy(true);
            void useSounds
              .getState()
              .upload(f)
              .then((s) => {
                if (s) onChange(s.id);
              })
              .finally(() => setBusy(false));
          }}
        />
      </div>
    </div>
  );
}
