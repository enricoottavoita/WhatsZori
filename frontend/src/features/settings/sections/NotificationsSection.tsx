import { useEffect, useState } from 'react';
import { BellRing, Info, MonitorUp } from 'lucide-react';
import { updateNews } from '../../../stores/news';
import { backend, type AppSettings, type StartupState } from '../../../api';
import { useSettings } from '../../../stores/settings';
import { toastError, toastInfo } from '../../../stores/toasts';
import { Button, Segmented, Toggle } from '../../../ui';
import { Group, Page } from './common';
import { SoundPicker } from '../../sounds/SoundPicker';

import { t } from '../../../i18n';
type Notifications = AppSettings['notifications'];

export function NotificationsSection() {
  const newsHidden = useSettings((st) => !!st.settings.news?.hidden);
  const n = useSettings((s) => s.settings.notifications);
  const settings = useSettings((s) => s.settings);
  const update = useSettings((s) => s.update);
  const set = (patch: Partial<Notifications>) =>
    update((s) => ({ ...s, notifications: { ...s.notifications, ...patch } }));
  const [available, setAvailable] = useState<boolean | null>(null);
  const [platform, setPlatform] = useState('');
  useEffect(() => {
    void backend.system
      .platform()
      .then(setPlatform)
      .catch(() => {});
  }, []);
  // WhatsZori's own popups exist on Windows only (Wayland doesn't let a window pick its place)
  const canStyle = platform === 'windows';
  const style = n.style === 'auto' ? (canStyle ? 'whatszori' : 'system') : n.style;

  useEffect(() => {
    let alive = true;
    backend.notifications
      .available()
      .then((v) => alive && setAvailable(v))
      .catch(() => alive && setAvailable(false));
    return () => {
      alive = false;
    };
  }, []);

  return (
    <Page title={t('Notifications')} lead={t('Desktop notifications for new messages.')}>
      <Group>
        <Toggle
          label={t('Show notifications')}
          description={t(
            'For new messages while WhatsZori is in the background, or in a chat you don’t have open. Muted chats stay quiet.',
          )}
          checked={n.enabled}
          onChange={(enabled) => set({ enabled })}
        />
        <Toggle
          label={t('Show sender and text')}
          description={t(
            'Off: the notification only says there’s a new message, so nobody looking at your screen can read it.',
          )}
          checked={n.preview}
          disabled={!n.enabled}
          onChange={(preview) => set({ preview })}
        />
        <Toggle
          label={t('Sound')}
          checked={n.sound}
          disabled={!n.enabled}
          onChange={(sound) => set({ sound })}
        />
        {canStyle && (
          <div className="wz-setting-row">
            <div>
              <div className="wz-setting-row__label">{t('Look')}</div>
              <p className="wz-setting-row__desc">
                {t(
                  'WhatsZori’s own notifications follow your theme and plugins. Windows’ notifications go to the Action Center.',
                )}
              </p>
            </div>
            <Segmented
              label={t('Notification look')}
              size="sm"
              value={style}
              options={[
                { value: 'whatszori', label: 'WhatsZori' },
                { value: 'system', label: t('Windows') },
              ]}
              onChange={(v) => set({ style: v })}
            />
          </div>
        )}
      </Group>
      {n.enabled && n.sound && (
        <Group title={t('Notification sound')}>
          <p className="wz-setting-row__desc">
            {t('Each chat can have its own sound too: chat info → Notification sound.')}
          </p>
          <SoundPicker
            manage
            value={n.soundId ?? ''}
            extra={[{ id: '', label: t('System sound'), preview: 'system' }]}
            onChange={(id) => set({ soundId: id || undefined })}
          />
        </Group>
      )}
      <Group>
        <div className="wz-setting-row">
          <div>
            <div className="wz-setting-row__label">{t('Test')}</div>
            <p className="wz-setting-row__desc">
              {available === false
                ? backend.kind === 'wails'
                  ? t('This desktop has no notification service running.')
                  : t('Desktop notifications work in the desktop app.')
                : t('Shows a sample notification.')}
            </p>
          </div>
          <Button
            icon={<BellRing size={16} />}
            disabled={!available}
            onClick={() => void backend.notifications.test().catch(toastError)}
          >
            {t('Send test')}
          </Button>
        </div>
      </Group>
      <StartupGroup />
      {backend.kind === 'wails' && (
        <Group title={t('Window')}>
          <Toggle
            label={t('Keep running in the tray')}
            description={t(
              'Closing the window hides it; WhatsZori keeps receiving messages and notifying. Quit from the tray icon.',
            )}
            checked={settings.tray.closeToTray}
            onChange={(closeToTray) => update((s) => ({ ...s, tray: { ...s.tray, closeToTray } }))}
          />
        </Group>
      )}
      <p className="wz-note">
        <Info size={16} strokeWidth={1.75} aria-hidden="true" />
        <span>
          {t(
            'Reply right from the notification on Windows and KDE Plasma. On GNOME, Reply opens the chat ready to type. Messages that arrived while WhatsZori was offline are summed up in one notification instead of one each.',
          )}
        </span>
      </p>
      <Group title={t('WhatsZori contact')}>
        <Toggle
          label={t('Show the WhatsZori contact')}
          description={t(
            "News from the app in your chat list: what's new, security notices, tips. You pick which in its Notification settings.",
          )}
          checked={!newsHidden}
          onChange={(on) => updateNews(() => ({ hidden: !on }))}
        />
      </Group>
    </Page>
  );
}

export function useStartup() {
  const [st, setSt] = useState<StartupState | null>(null);
  useEffect(() => {
    let alive = true;
    backend.startup
      .get()
      .then((v) => alive && setSt(v))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  const setAutostart = (on: boolean, tray: boolean) => {
    setSt((cur) => cur && { ...cur, enabled: on, tray: on && tray });
    backend.startup
      .setAutostart(on, tray)
      .catch((err) => {
        toastError(err);
        return backend.startup.get().then(setSt);
      })
      .catch(() => {});
  };
  const createShortcut = () =>
    backend.startup
      .createShortcut()
      .then(() => {
        setSt((cur) => cur && { ...cur, shortcutExists: true });
        toastInfo(t('WhatsZori is on your desktop'));
      })
      .catch((err) => toastError(err));
  return { st, setAutostart, createShortcut };
}

// starting with the computer, and a desktop shortcut
function StartupGroup() {
  const { st, setAutostart, createShortcut } = useStartup();
  if (!st || (!st.supported && !st.shortcutSupported)) return null;
  return (
    <Group title={t('Startup')}>
      {st.supported && (
        <>
          <Toggle
            label={t('Start WhatsZori with the computer')}
            description={t('Messages and notifications arrive without opening the app first.')}
            checked={st.enabled}
            onChange={(on) => setAutostart(on, st.tray)}
          />
          <Toggle
            label={t('Start in the tray')}
            description={t('Without the window; click the tray icon to open it.')}
            checked={st.tray}
            disabled={!st.enabled}
            onChange={(tray) => setAutostart(true, tray)}
          />
        </>
      )}
      {st.shortcutSupported && (
        <div className="wz-setting-row">
          <div>
            <div className="wz-setting-row__label">{t('Desktop shortcut')}</div>
            <p className="wz-setting-row__desc">
              {st.shortcutExists
                ? t('There is one already; creating it again replaces it.')
                : t('Opens WhatsZori from the desktop.')}
            </p>
          </div>
          <Button icon={<MonitorUp size={16} />} onClick={() => void createShortcut()}>
            {t('Create desktop shortcut')}
          </Button>
        </div>
      )}
    </Group>
  );
}
