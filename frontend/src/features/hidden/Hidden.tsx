import { useEffect, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { create } from 'zustand';
import { backend, type JID } from '../../api';
import { plural, t } from '../../i18n';
import { useChats } from '../../stores/chats';
import { toastError, toastInfo } from '../../stores/toasts';
import { Button, Dialog } from '../../ui';
import { Group, Row } from '../settings/sections/common';
import '../lock/Lock.css';

// Hidden chats: their own password (not the app lock's). Typing it shows them in the list until
// you go back to the other chats, lock WhatsZori or restart it.

type Mode = 'open' | 'setup' | 'change' | 'off';

interface HiddenDialogState {
  mode: Mode | null;
  // set up the password, then hide this chat
  thenHide: JID | null;
  show(mode: Mode, thenHide?: JID): void;
  close(): void;
}

export const useHiddenDialog = create<HiddenDialogState>((set) => ({
  mode: null,
  thenHide: null,
  show: (mode, thenHide) => set({ mode, thenHide: thenHide ?? null }),
  close: () => set({ mode: null, thenHide: null }),
}));

// the menu's "Hidden chats": the password, or setting one up first
export async function openHiddenChats(): Promise<void> {
  let has: boolean;
  try {
    has = await backend.hidden.hasPassword();
  } catch (err) {
    toastError(err);
    return;
  }
  useHiddenDialog.getState().show(has ? 'open' : 'setup');
}

// "Hide chat": straight away, or after setting up the password
export async function hideChat(jid: JID): Promise<void> {
  let has: boolean;
  try {
    has = await backend.hidden.hasPassword();
  } catch (err) {
    toastError(err);
    return;
  }
  if (!has) {
    useHiddenDialog.getState().show('setup', jid);
    return;
  }
  await useChats.getState().setHidden(jid, true);
  if (!useChats.getState().showHidden)
    toastInfo(t('Chat hidden. Ctrl+Shift+H shows the hidden chats.'));
}

const TEXT: Record<Mode, { title: string; lead: string; ok: string }> = {
  open: {
    title: t('Hidden chats'),
    lead: t('Enter the password for hidden chats.'),
    ok: t('Show'),
  },
  setup: {
    title: t('Set a password for hidden chats'),
    lead: t(
      'Hidden chats leave the list, the unread count and notifications; this password shows them. It’s not the app lock’s password. At least 4 characters.',
    ),
    ok: t('Save'),
  },
  change: {
    title: t('Change password'),
    lead: t('The hidden chats stay hidden.'),
    ok: t('Change'),
  },
  off: {
    title: t('Turn off hidden chats'),
    lead: t('Every hidden chat goes back to the list, and the password is removed.'),
    ok: t('Turn off'),
  },
};

export function HiddenDialog() {
  const mode = useHiddenDialog((s) => s.mode);
  if (!mode) return null;
  return <PasswordDialog key={mode} mode={mode} />;
}

function PasswordDialog({ mode }: { mode: Mode }) {
  const [old, setOld] = useState('');
  const [pw, setPw] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const copy = TEXT[mode];
  const close = () => useHiddenDialog.getState().close();
  const needOld = mode !== 'setup';
  const needNew = mode === 'setup' || mode === 'change';
  const ok = (!needOld || old) && (!needNew || (pw.length >= 4 && pw === again));

  const submit = async () => {
    if (!ok || busy) return;
    setBusy(true);
    setError('');
    try {
      const { thenHide } = useHiddenDialog.getState();
      switch (mode) {
        case 'open':
          await backend.hidden.check(old);
          useChats.getState().revealHidden();
          break;
        case 'setup':
          await backend.hidden.setPassword('', pw);
          if (thenHide) {
            await useChats.getState().setHidden(thenHide, true);
            toastInfo(t('Chat hidden. Ctrl+Shift+H shows the hidden chats.'));
          } else {
            useChats.getState().revealHidden();
          }
          break;
        case 'change':
          await backend.hidden.setPassword(old, pw);
          toastInfo(t('Password changed'));
          break;
        case 'off':
          await backend.hidden.turnOff(old);
          useChats.getState().concealHidden();
          toastInfo(t('Hidden chats are back in the list'));
          break;
      }
      close();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(/wrong password/i.test(msg) ? t('Wrong password') : msg);
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      title={copy.title}
      onClose={busy ? () => {} : close}
      width={420}
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={close}>
            {t('Cancel')}
          </Button>
          <Button
            variant={mode === 'off' ? 'danger' : 'primary'}
            disabled={!ok || busy}
            onClick={() => void submit()}
          >
            {busy ? t('Working…') : copy.ok}
          </Button>
        </>
      }
    >
      <form
        className="wz-lock-set__form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <p className="wz-lock__hint">
          {mode === 'setup' && <EyeOff size={14} />} {copy.lead}
        </p>
        {needOld && (
          <input
            className="wz-lock__input"
            type="password"
            autoFocus
            placeholder={mode === 'change' ? t('Current password') : t('Password')}
            aria-label={mode === 'change' ? t('Current password') : t('Password')}
            value={old}
            onChange={(e) => setOld(e.target.value)}
          />
        )}
        {needNew && (
          <>
            <input
              className="wz-lock__input"
              type="password"
              autoFocus={!needOld}
              autoComplete="new-password"
              placeholder={t('New password')}
              aria-label={t('New password')}
              value={pw}
              onChange={(e) => setPw(e.target.value)}
            />
            <input
              className="wz-lock__input"
              type="password"
              autoComplete="new-password"
              placeholder={t('Repeat it')}
              aria-label={t('Repeat the new password')}
              value={again}
              onChange={(e) => setAgain(e.target.value)}
            />
            {again && pw !== again && (
              <p className="wz-lock__error">{t('The passwords don’t match')}</p>
            )}
          </>
        )}
        <p className="wz-lock__error" role="alert">
          {error}
        </p>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

// Settings → Privacy → Hidden chats
export function HiddenSettings() {
  const [has, setHas] = useState<boolean | null>(null);
  const mode = useHiddenDialog((s) => s.mode);
  const count = useChats(
    (s) => Object.keys(s.hiddenAway).length + Object.values(s.chats).filter((c) => c.hidden).length,
  );
  // asked again whenever a dialog closes (it may have set or removed the password)
  useEffect(() => {
    if (mode) return;
    let alive = true;
    backend.hidden
      .hasPassword()
      .then((v) => alive && setHas(v))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [mode]);
  if (has === null) return null;
  const show = useHiddenDialog.getState().show;
  return (
    <Group title={t('Hidden chats')}>
      <Row
        label={has ? plural(count, '{n} hidden chat', '{n} hidden chats') : t('Hidden chats')}
        description={t(
          'Right-click a chat and choose Hide. Hidden chats leave the list, the unread count, search and notifications until you open them with their own password: Ctrl+Shift+H, or Show here.',
        )}
      >
        <div className="wz-lock-set__buttons">
          {has ? (
            <>
              <Button size="sm" icon={<Eye size={14} />} onClick={() => void openHiddenChats()}>
                {t('Show')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => show('change')}>
                {t('Change password')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => show('off')}>
                {t('Turn off')}
              </Button>
            </>
          ) : (
            <Button size="sm" onClick={() => show('setup')}>
              {t('Set a password')}
            </Button>
          )}
        </div>
      </Row>
    </Group>
  );
}
