import { useState } from 'react';
import { Music } from 'lucide-react';
import { backend, type Chat } from '../../api';
import { useSettings } from '../../stores/settings';
import { useSoundLibrary } from '../../stores/sounds';
import { toastError } from '../../stores/toasts';
import { Button, Dialog } from '../../ui';
import { t } from '../../i18n';
import { soundName, SoundPicker } from './SoundPicker';

// chat info's "Notification sound": the default one, or this chat's own
export function ChatSoundRow({ chat }: { chat: Chat }) {
  const [open, setOpen] = useState(false);
  const lib = useSoundLibrary();
  const globalId = useSettings((s) => s.settings.notifications.soundId) ?? '';
  const own = chat.sound ? lib?.sounds.find((s) => s.id === chat.sound) : undefined;
  return (
    <>
      <button
        type="button"
        className="wz-info__row wz-info__row--button"
        onClick={() => setOpen(true)}
      >
        <Music size={20} />
        <span className="wz-info__row-label">{t('Notification sound')}</span>
        <span className="wz-info__row-value">
          {own ? soundName(own.id, own.name) : t('Default')}
        </span>
      </button>
      <Dialog
        open={open}
        title={t('Notification sound')}
        onClose={() => setOpen(false)}
        width={420}
        footer={
          <Button variant="primary" onClick={() => setOpen(false)}>
            {t('Done')}
          </Button>
        }
      >
        <SoundPicker
          value={chat.sound ?? ''}
          extra={[{ id: '', label: t('Default'), preview: globalId || 'system' }]}
          onChange={(id) => void backend.sounds.setChatSound(chat.jid, id).catch(toastError)}
        />
      </Dialog>
    </>
  );
}
