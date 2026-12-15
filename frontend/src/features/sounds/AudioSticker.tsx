import { useEffect, useRef, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { backend, type MediaInfo, type MessagePK } from '../../api';
import { useSoundLibrary } from '../../stores/sounds';
import { toastError } from '../../stores/toasts';
import { t } from '../../i18n';
import './Sounds.css';

// Audio stickers start muted, like on the phone: the button in the corner plays the sound (on a
// loop) until it's pressed again. Many of them are mastered painfully loud, so each sound is
// measured first and turned down to a sane level when it's too much.

// what loud means: RMS above about -16 dBFS; turned down to about -21 dBFS
const LOUD_RMS = 0.16;
const TARGET_RMS = 0.09;

let ctx: AudioContext | null = null;
let current: { stop: () => void } | null = null;
const decoded = new Map<string, Promise<{ buf: AudioBuffer; gain: number; loud: boolean }>>();

function audio(): AudioContext {
  ctx ??= new AudioContext();
  return ctx;
}

function measure(buf: AudioBuffer): { gain: number; loud: boolean } {
  let sum = 0;
  let n = 0;
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    // every 4th sample is plenty for a level
    for (let i = 0; i < d.length; i += 4) {
      sum += d[i] * d[i];
      n++;
    }
  }
  const rms = n ? Math.sqrt(sum / n) : 0;
  if (rms <= LOUD_RMS) return { gain: 1, loud: false };
  return { gain: TARGET_RMS / rms, loud: true };
}

function load(url: string) {
  let p = decoded.get(url);
  if (!p) {
    p = fetch(url)
      .then((r) => {
        if (!r.ok) throw new Error(t('The sound could not be downloaded'));
        return r.arrayBuffer();
      })
      .then((b) => audio().decodeAudioData(b))
      .then((buf) => ({ buf, ...measure(buf) }));
    p.catch(() => decoded.delete(url));
    decoded.set(url, p);
    // a handful is enough; the oldest goes
    if (decoded.size > 24) decoded.delete(decoded.keys().next().value!);
  }
  return p;
}

// the sound this sticker plays: the user's choice, or its own
export function stickerSoundUrl(
  pk: MessagePK,
  media: MediaInfo,
  stickers?: Record<string, string>,
) {
  const own = media.stickerKey ? stickers?.[media.stickerKey] : undefined;
  return own ? backend.sounds.url(own) : backend.media.soundUrl(pk);
}

export function AudioStickerButton({ pk, media }: { pk: MessagePK; media: MediaInfo }) {
  const stickers = useSoundLibrary()?.stickers;
  const url = stickerSoundUrl(pk, media, stickers);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(0);
  const stopRef = useRef<(() => void) | null>(null);

  // scrolled away, or the sound changed: quiet
  useEffect(() => () => stopRef.current?.(), [url]);

  const start = async () => {
    setBusy(true);
    try {
      const { buf, gain, loud } = await load(url);
      const ac = audio();
      if (ac.state === 'suspended') await ac.resume();
      current?.stop();
      const src = ac.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const g = ac.createGain();
      g.gain.value = gain;
      src.connect(g).connect(ac.destination);
      src.start();
      const stop = () => {
        try {
          src.stop();
        } catch {
          // already stopped
        }
        src.disconnect();
        if (current?.stop === stop) current = null;
        if (stopRef.current === stop) stopRef.current = null;
        setPlaying(false);
      };
      current = { stop };
      stopRef.current = stop;
      setPlaying(true);
      if (loud) setNote(Date.now());
    } catch (err) {
      toastError(err);
    } finally {
      setBusy(false);
    }
  };

  if (!url) return null;
  return (
    <>
      <button
        type="button"
        className={`wz-sticker-sound${playing ? ' wz-sticker-sound--on' : ''}`}
        aria-label={playing ? t('Mute') : t('Unmute')}
        aria-pressed={playing}
        title={playing ? t('Mute') : t('Unmute')}
        disabled={busy}
        onClick={(e) => {
          e.stopPropagation();
          if (playing) stopRef.current?.();
          else void start();
        }}
      >
        {playing ? <Volume2 size={15} /> : <VolumeX size={15} />}
      </button>
      {note > 0 && playing && (
        <span key={note} className="wz-sticker-sound__note" role="status">
          {t('This sticker is very loud, so its sound was turned down')}
        </span>
      )}
    </>
  );
}
