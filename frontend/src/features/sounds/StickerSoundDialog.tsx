import { backend, type Message } from '../../api';
import { useSoundLibrary, useSounds } from '../../stores/sounds';
import { Button, Dialog } from '../../ui';
import { t } from '../../i18n';
import { playInPage, SoundPicker } from './SoundPicker';

// "Change sound…" for an audio sticker: every copy of this sticker (by its content) plays the
// chosen sound instead of its own, in every chat
export function StickerSoundDialog({ m, onClose }: { m: Message | null; onClose: () => void }) {
  const lib = useSoundLibrary();
  const key = m?.media?.stickerKey ?? '';
  const value = (key && lib?.stickers[key]) || '';
  return (
    <Dialog
      open={!!m && !!key}
      title={t('Sticker sound')}
      onClose={onClose}
      width={420}
      footer={
        <Button variant="primary" onClick={onClose}>
          {t('Done')}
        </Button>
      }
    >
      <SoundPicker
        value={value}
        extra={[{ id: '', label: t("The sticker's own sound"), preview: '' }]}
        onPreview={(id) => {
          if (id) playInPage(id);
          else if (m) void new Audio(backend.media.soundUrl(m.pk)).play().catch(() => {});
        }}
        onChange={(id) => void useSounds.getState().setSticker(key, id)}
      />
    </Dialog>
  );
}
