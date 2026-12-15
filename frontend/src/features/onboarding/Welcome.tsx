import type { ReactNode } from 'react';
import { Bell, Captions, EyeOff, History, Lock, MonitorUp, Palette, Rocket, X } from 'lucide-react';
import { useSettings } from '../../stores/settings';
import { useUI, type SettingsSection } from '../../stores/ui';
import { Button, IconButton, Toggle } from '../../ui';
import { useStartup } from '../settings/sections/NotificationsSection';
import { openHiddenChats } from '../hidden/Hidden';
import { t } from '../../i18n';
import './Welcome.css';

// The card after the first sign-in: start with the computer (maybe straight into the tray), a
// desktop shortcut, and a few things worth knowing about. Shown once; closing it is enough.

export function WelcomeCard() {
  const loaded = useSettings((s) => s.loaded);
  const done = useSettings((s) => !!s.settings.onboarding?.done);
  if (!loaded || done) return null;
  return <Card />;
}

function finish() {
  useSettings.getState().update((s) => ({ ...s, onboarding: { ...s.onboarding, done: true } }));
}

function Card() {
  const { st, setAutostart, createShortcut } = useStartup();
  const go = (section: SettingsSection) => () => {
    useUI.getState().openSettings(section);
    finish();
  };
  const tips: { icon: ReactNode; label: string; hint: string; run: () => void }[] = [
    {
      icon: <Bell size={16} />,
      label: t('Pick a notification sound'),
      hint: t('Or upload your own, even one per chat'),
      run: go('notifications'),
    },
    {
      icon: <Palette size={16} />,
      label: t('Choose a theme'),
      hint: t('Gallery, accents, wallpapers'),
      run: go('appearance'),
    },
    {
      icon: <History size={16} />,
      label: t('Keep deleted messages'),
      hint: t('See what was deleted or edited'),
      run: go('history'),
    },
    {
      icon: <Lock size={16} />,
      label: t('Lock the app'),
      hint: t('A password when WhatsZori opens'),
      run: go('privacy'),
    },
    {
      icon: <EyeOff size={16} />,
      label: t('Hide chats'),
      hint: 'Ctrl+Shift+H',
      run: () => {
        void openHiddenChats();
        finish();
      },
    },
    {
      icon: <Captions size={16} />,
      label: t('Voice notes as text'),
      hint: t('Transcribed on this computer'),
      run: go('voice'),
    },
  ];

  return (
    <aside className="wz-welcome" aria-label={t('Welcome to WhatsZori')}>
      <header className="wz-welcome__head">
        <Rocket size={20} aria-hidden="true" />
        <h2>{t('Welcome to WhatsZori')}</h2>
        <IconButton size="sm" label={t('Close')} icon={<X size={16} />} onClick={finish} />
      </header>
      {st && (st.supported || st.shortcutSupported) && (
        <div className="wz-welcome__startup">
          {st.supported && (
            <>
              <Toggle
                label={t('Start WhatsZori with the computer')}
                checked={st.enabled}
                onChange={(on) => setAutostart(on, st.tray)}
              />
              <Toggle
                label={t('Start in the tray')}
                description={t(
                  'Messages and notifications arrive; the window opens from the tray.',
                )}
                checked={st.tray}
                disabled={!st.enabled}
                onChange={(tray) => setAutostart(true, tray)}
              />
            </>
          )}
          {st.shortcutSupported && (
            <Button
              size="sm"
              icon={<MonitorUp size={14} />}
              disabled={st.shortcutExists}
              onClick={() => void createShortcut()}
            >
              {st.shortcutExists ? t('Shortcut is on the desktop') : t('Create desktop shortcut')}
            </Button>
          )}
        </div>
      )}
      <h3 className="wz-welcome__sub">{t('Worth a try')}</h3>
      <ul className="wz-welcome__tips">
        {tips.map((x) => (
          <li key={x.label}>
            <button type="button" onClick={x.run}>
              <span className="wz-welcome__icon">{x.icon}</span>
              <span className="wz-welcome__text">
                <span>{x.label}</span>
                <small>{x.hint}</small>
              </span>
            </button>
          </li>
        ))}
      </ul>
      <div className="wz-welcome__foot">
        <Button variant="primary" size="sm" onClick={finish}>
          {t('Got it')}
        </Button>
      </div>
    </aside>
  );
}
