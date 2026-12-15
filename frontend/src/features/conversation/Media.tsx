import { useEffect, useRef, useState } from 'react';
import { RoundVideo } from './RoundVideo';
import { Captions, Download, FileText, Image as ImageIcon, Pause, Play } from 'lucide-react';
import {
  backend,
  type JID,
  type MediaInfo,
  type Message,
  type MessageKind,
  type MessagePK,
} from '../../api';
import { Spinner, type PopoverAnchor } from '../../ui';
import { fraction, seekMedia, useTranscript } from '../voice/useTranscript';
import '../voice/Voice.css';
import { formatDuration, formatFileSize } from '../../lib/format';
import { useUI } from '../../stores/ui';
import { AudioStickerButton } from '../sounds/AudioSticker';

import { t } from '../../i18n';
const MAX_W = 300;
const MAX_H = 340;

function fit(w = 4, h = 3): { width: number; height: number } {
  const scale = Math.min(MAX_W / w, MAX_H / h, 1e9);
  return { width: Math.round(w * scale), height: Math.round(h * scale) };
}

const STICKER = 160;

// the pixels a picture this many CSS px wide needs on this screen
const devicePx = (cssWidth: number) => Math.ceil(cssWidth * (window.devicePixelRatio || 1));

function stickerBox(w = 1, h = 1): { width: number; height: number } {
  const s = Math.min(STICKER / w, STICKER / h);
  return { width: Math.round(w * s), height: Math.round(h * s) };
}

function Placeholder({ kind }: { kind: MessageKind }) {
  return kind === 'video' ? (
    <span className="wz-media__play">
      <Play size={20} strokeWidth={1.75} />
    </span>
  ) : (
    <ImageIcon className="wz-media__icon" size={28} strokeWidth={1.5} />
  );
}

function Visual({
  chatJid,
  pk,
  kind,
  media,
}: {
  chatJid: JID;
  pk: MessagePK;
  kind: MessageKind;
  media: MediaInfo;
}) {
  const { width, height } =
    kind === 'sticker' ? stickerBox(media.width, media.height) : fit(media.width, media.height);
  const url = backend.media.url(pk);
  const thumb = backend.media.url(pk, true);
  const [failed, setFailed] = useState(false);
  const real = url !== '' && !failed;
  const style = {
    width,
    aspectRatio: `${width} / ${height}`,
    // the thumbnail from the message shows until the full picture is there
    backgroundImage: real && kind !== 'sticker' ? `url("${thumb}")` : undefined,
  };

  if (!real) {
    return (
      <div
        className={`wz-media wz-media--${kind}`}
        style={style}
        role="img"
        aria-label={kind === 'video' ? `Video, ${formatDuration(media.duration ?? 0)}` : t('Photo')}
      >
        <Placeholder kind={kind} />
        {kind === 'sticker' && media.sound && <AudioStickerButton pk={pk} media={media} />}
        <span className="wz-media__label">
          {kind === 'video' && media.duration != null ? formatDuration(media.duration) : null}
          {kind === 'image' && media.size ? formatFileSize(media.size) : null}
        </span>
      </div>
    );
  }

  if (kind === 'sticker') {
    // animated Lottie stickers (application/was) can't play here; their PNG preview stands in
    const still = media.mime !== undefined && !media.mime.startsWith('image/');
    return (
      <div className="wz-media wz-media--sticker wz-media--loaded" style={style}>
        <img
          className="wz-media__el"
          src={still ? thumb : url}
          draggable={false}
          alt={t('Sticker')}
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
        />
        {media.sound && <AudioStickerButton pk={pk} media={media} />}
      </div>
    );
  }

  if (kind === 'video' && media.gif) {
    // GIFs loop silently right in the chat, like everywhere else; a click opens them big
    return (
      <button
        type="button"
        className="wz-media wz-media--video wz-media--loaded wz-media--open wz-media--gif"
        style={style}
        onClick={() => useUI.getState().openViewer(chatJid, pk)}
        aria-label={t('Open GIF')}
      >
        <video
          className="wz-media__el"
          src={url}
          poster={thumb}
          autoPlay
          loop
          muted
          playsInline
          onError={() => setFailed(true)}
        />
        <span className="wz-media__label wz-media__gif-badge">GIF</span>
      </button>
    );
  }

  // photos and videos open the viewer; a video in the bubble is just its poster
  return (
    <button
      type="button"
      className={`wz-media wz-media--${kind} wz-media--loaded wz-media--open`}
      style={style}
      onClick={() => useUI.getState().openViewer(chatJid, pk)}
      aria-label={
        kind === 'video'
          ? t('Play video, {0}', { 0: formatDuration(media.duration ?? 0) })
          : t('Open photo')
      }
    >
      {kind === 'video' ? (
        <>
          <span className="wz-media__play">
            <Play size={20} strokeWidth={1.75} />
          </span>
          {media.duration != null && (
            <span className="wz-media__label">{formatDuration(media.duration)}</span>
          )}
        </>
      ) : (
        <img
          className="wz-media__el"
          src={backend.media.sized(pk, devicePx(width)) || url}
          alt={media.caption || t('Photo')}
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setFailed(true)}
        />
      )}
      {media.cleared && kind === 'image' && (
        <span className="wz-media__cleared" title={t('Cleared to free space; opens from WhatsApp')}>
          <Download size={16} />
        </span>
      )}
    </button>
  );
}

// WhatsApp sends 64 amplitudes; that many bars don't fit a bubble, so keep the loudest per bucket
const VOICE_BARS = 40;

export function resampleWave(values: number[], n: number): number[] {
  if (values.length <= n) return values;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const from = Math.floor((i * values.length) / n);
    const to = Math.max(from + 1, Math.floor(((i + 1) * values.length) / n));
    out.push(Math.max(...values.slice(from, to)));
  }
  return out;
}

function Voice({ pk, media }: { pk: MessagePK; media: MediaInfo }) {
  const url = backend.media.url(pk);
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const bars = media.waveform?.length
    ? resampleWave(media.waveform, VOICE_BARS)
    : Array.from({ length: VOICE_BARS }, () => 0.4);

  useEffect(() => {
    const el = audio.current;
    return () => el?.pause();
  }, []);

  const toggle = () => {
    const el = audio.current;
    if (!el) return;
    if (el.paused) void el.play().catch(() => setPlaying(false));
    else el.pause();
  };

  // seeking: click or drag along the wave; while dragging the bars follow the pointer
  const [drag, setDrag] = useState<number | null>(null);
  const seek = (frac: number) => {
    const el = audio.current;
    if (!el) return;
    setProgress(frac);
    seekMedia(el, frac, media.duration);
  };
  const shown = drag ?? progress;

  // voice to text, on this computer
  const { text, busy: transcribing, start: transcribe, dialog } = useTranscript(pk, media);

  return (
    <div className="wz-voice">
      <div className="wz-media wz-media--voice">
        <button
          type="button"
          className="wz-media__voice-play"
          aria-label={playing ? t('Pause voice message') : t('Play voice message')}
          onClick={toggle}
          disabled={!url}
        >
          {playing ? <Pause size={16} strokeWidth={2} /> : <Play size={16} strokeWidth={2} />}
        </button>
        <span
          className={`wz-media__wave${url ? ' wz-media__wave--seek' : ''}`}
          role="slider"
          tabIndex={url ? 0 : -1}
          aria-label={t('Position')}
          aria-valuemin={0}
          aria-valuemax={Math.round(media.duration ?? 0)}
          aria-valuenow={Math.round(shown * (media.duration ?? 0))}
          onPointerDown={(e) => {
            if (!url || e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            setDrag(fraction(e.clientX, e.currentTarget.getBoundingClientRect()));
          }}
          onPointerMove={(e) => {
            if (drag === null) return;
            setDrag(fraction(e.clientX, e.currentTarget.getBoundingClientRect()));
          }}
          onPointerUp={(e) => {
            if (drag === null) return;
            seek(fraction(e.clientX, e.currentTarget.getBoundingClientRect()));
            setDrag(null);
          }}
          onPointerCancel={() => setDrag(null)}
          onKeyDown={(e) => {
            const d = media.duration ?? 0;
            if (!d || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
            e.preventDefault();
            seek(Math.min(1, Math.max(0, progress + (e.key === 'ArrowLeft' ? -5 : 5) / d)));
          }}
        >
          {bars.map((v, i) => (
            <span
              key={i}
              className={`wz-media__bar${i / bars.length < shown ? ' wz-media__bar--played' : ''}`}
              style={{ height: `${Math.max(12, v * 100)}%` }}
            />
          ))}
        </span>
        <span className="wz-media__duration">
          {formatDuration(
            playing || shown > 0
              ? Math.round(shown * (media.duration ?? 0))
              : (media.duration ?? 0),
          )}
        </span>
        {url && !text && (
          <button
            type="button"
            className="wz-voice__transcribe"
            title={t('Transcribe')}
            aria-label={t('Transcribe voice message')}
            disabled={transcribing}
            onClick={transcribe}
          >
            {transcribing ? <Spinner size={12} /> : <Captions size={15} />}
          </button>
        )}
        {url && (
          <audio
            ref={audio}
            src={url}
            preload="none"
            onPlay={() => {
              setPlaying(true);
              void backend.messages.played(pk).catch(() => {});
            }}
            onPause={() => setPlaying(false)}
            onEnded={() => {
              setPlaying(false);
              setProgress(0);
            }}
            onTimeUpdate={(e) => {
              const el = e.currentTarget;
              if (el.duration > 0) setProgress(el.currentTime / el.duration);
            }}
          />
        )}
      </div>
      {text && <p className="wz-voice__text">{text}</p>}
      {dialog}
    </div>
  );
}

function Document({ pk, media }: { pk: MessagePK; media: MediaInfo }) {
  const url = backend.media.url(pk);
  const ext = media.fileName?.split('.').pop()?.toUpperCase();
  const body = (
    <>
      <span className="wz-media__doc-icon">
        <FileText size={20} strokeWidth={1.75} />
      </span>
      <span className="wz-media__doc-text">
        <span className="wz-media__doc-name">{media.fileName ?? t('Document')}</span>
        <span className="wz-media__doc-meta">
          {[media.size != null && formatFileSize(media.size), ext].filter(Boolean).join(' · ')}
        </span>
      </span>
    </>
  );
  return url ? (
    <a
      className="wz-media wz-media--document wz-media--link"
      href={url}
      download={media.fileName ?? true}
      title={t('Save file')}
    >
      {body}
    </a>
  ) : (
    <div className="wz-media wz-media--document">{body}</div>
  );
}

export function MediaBlock({
  chatJid,
  pk,
  kind,
  media,
}: {
  chatJid: JID;
  pk: MessagePK;
  kind: MessageKind;
  media: MediaInfo;
}) {
  if (kind === 'video' && media.round) return <RoundVideo pk={pk} media={media} />;
  if (kind === 'image' || kind === 'video' || kind === 'sticker')
    return <Visual chatJid={chatJid} pk={pk} kind={kind} media={media} />;
  if (kind === 'document') return <Document pk={pk} media={media} />;
  if (kind === 'voice') return <Voice pk={pk} media={media} />;
  return null;
}

// Photos and videos sent together: a grid of up to four, the last tile saying how many more.
// A click opens the viewer on that one, paging through the album; right-click is that one's menu.
export function Album({
  items,
  onMenu,
}: {
  items: Message[];
  onMenu: (m: Message, anchor: PopoverAnchor) => void;
}) {
  const shown = items.slice(0, 4);
  const more = items.length - shown.length;
  return (
    <div
      className={`wz-album wz-album--${shown.length}`}
      role="group"
      aria-label={t('Album, {0} items', { 0: items.length })}
    >
      {shown.map((m, i) => {
        // a tile is at most half a bubble wide
        const full = backend.media.sized(m.pk, devicePx(300)) || backend.media.url(m.pk);
        const thumb = backend.media.url(m.pk, true);
        const video = m.kind === 'video';
        const last = i === shown.length - 1 && more > 0;
        return (
          <button
            key={m.pk}
            type="button"
            className="wz-album__tile"
            style={thumb ? { backgroundImage: `url("${thumb}")` } : undefined}
            onClick={(e) => {
              e.stopPropagation();
              useUI.getState().openViewer(m.chatJid, m.pk, items);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onMenu(m, e.currentTarget.getBoundingClientRect());
            }}
            aria-label={`${video ? 'Video' : 'Photo'} ${i + 1} of ${items.length}`}
          >
            {full && !video && (
              <img src={full} alt="" draggable={false} loading="lazy" decoding="async" />
            )}
            {!full && !thumb && !last && (
              <ImageIcon className="wz-media__icon" size={24} strokeWidth={1.5} />
            )}
            {video && (
              <span className="wz-media__play">
                <Play size={18} strokeWidth={1.75} />
              </span>
            )}
            {video && m.media?.duration != null && !last && (
              <span className="wz-media__label">{formatDuration(m.media.duration)}</span>
            )}
            {last && <span className="wz-album__more">+{more + 1}</span>}
          </button>
        );
      })}
    </div>
  );
}
