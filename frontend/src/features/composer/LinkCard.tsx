import { useEffect, useState } from 'react';
import { Link2, X } from 'lucide-react';
import { backend, type LinkPreview } from '../../api';
import { t } from '../../i18n';
import { linkify } from '../../lib/linkify';
import { useSettings } from '../../stores/settings';
import { IconButton, Spinner } from '../../ui';

// The card under a link: made while you type (WhatsZori opens the page, like the phone does),
// shown above the box, and sent with the message unless you close it.

// the first link in the text, as written
export function firstLink(text: string): string | null {
  const part = linkify(text).find((p) => p.type === 'link');
  return part ? part.value : null;
}

const WAIT = 600;

export interface LinkCardState {
  // the link as it's written in the draft, when its card is shown
  link: string | null;
  preview: LinkPreview | null;
  loading: boolean;
  dismiss(): void;
}

export function useLinkCard(text: string): LinkCardState {
  const on = useSettings((s) => s.settings.chat?.linkPreviews !== false);
  const link = on ? firstLink(text) : null;
  const [result, setResult] = useState<{ link: string; preview: LinkPreview | null } | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);

  useEffect(() => {
    if (!link || link === dismissed) return;
    let alive = true;
    const id = window.setTimeout(() => {
      backend.messages
        .linkPreview(link)
        .then((p) => alive && setResult({ link, preview: p }))
        .catch(() => alive && setResult({ link, preview: null }));
    }, WAIT);
    return () => {
      alive = false;
      window.clearTimeout(id);
    };
  }, [link, dismissed]);

  const shown = !!link && link !== dismissed;
  const preview = shown && result?.link === link ? result.preview : null;
  return {
    link: preview ? link : null,
    preview,
    loading: shown && result?.link !== link,
    dismiss: () => setDismissed(link),
  };
}

function host(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

// above the message box
export function LinkCardBar({ card }: { card: LinkCardState }) {
  if (!card.preview && !card.loading) return null;
  const p = card.preview;
  return (
    <div className="wz-composer__bar wz-linkbar" aria-live="polite">
      <span className="wz-linkbar__thumb">
        {p?.image ? (
          <img src={p.image} alt="" />
        ) : card.loading ? (
          <Spinner size={14} />
        ) : (
          <Link2 size={18} />
        )}
      </span>
      <div className="wz-composer__bar-text">
        <span className="wz-composer__bar-title">
          {p ? p.title : t('Getting the link preview…')}
        </span>
        {p && <span className="wz-composer__bar-preview">{p.description || host(p.url)}</span>}
      </div>
      <IconButton
        label={t('Send without the preview')}
        size="sm"
        icon={<X size={16} />}
        onClick={card.dismiss}
        tooltipPlacement="top"
      />
    </div>
  );
}

// in a message bubble
export function LinkCardView({ p }: { p: LinkPreview }) {
  return (
    <a
      className={`wz-linkcard${p.image ? '' : ' wz-linkcard--plain'}`}
      href={p.url}
      target="_blank"
      rel="noreferrer noopener"
      onClick={(e) => e.stopPropagation()}
    >
      {p.image && <img className="wz-linkcard__img" src={p.image} alt="" loading="lazy" />}
      <span className="wz-linkcard__text">
        <span className="wz-linkcard__title">{p.title}</span>
        {p.description && <span className="wz-linkcard__desc">{p.description}</span>}
        <span className="wz-linkcard__host">{host(p.url)}</span>
      </span>
    </a>
  );
}
