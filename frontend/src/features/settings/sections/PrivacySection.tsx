import { Ghost, Info, X } from 'lucide-react';
import type { ReadReceiptMode } from '../../../api';
import { useChats } from '../../../stores/chats';
import { useSettings } from '../../../stores/settings';
import { accountTitle, useAccounts } from '../../../stores/accounts';
import { IconButton, Segmented, Toggle } from '../../../ui';
import { Group, Page, Row } from './common';
import { LockSettings } from '../../lock/LockSettings';
import { HiddenSettings } from '../../hidden/Hidden';
import { BlockedSection } from './BlockedSection';

import { t } from '../../../i18n';
const RECEIPT_HELP: Record<ReadReceiptMode, string> = {
  always: t('Blue ticks are sent as soon as you open a chat.'),
  never: t('Nobody sees when you read their messages. You still see theirs.'),
  'on-reply': t('Messages are marked read only when you reply to that chat.'),
};

export function PrivacySection() {
  const ghost = useSettings((s) => s.ghost);
  const setGhost = useSettings((s) => s.setGhost);
  const linkPreviews = useSettings((s) => s.settings.chat?.linkPreviews !== false);
  const chats = useChats((s) => s.chats);
  // with several numbers, each has its own ghost mode
  const account = useAccounts((s) =>
    s.list.length > 1 ? s.list.find((a) => a.active) : undefined,
  );

  return (
    <Page
      title={t('Privacy')}
      lead={
        account
          ? t(
              'Ghost mode controls what others can see about your activity. These settings are for {0} only; every number has its own.',
              { 0: accountTitle(account) },
            )
          : t('Ghost mode controls what others can see about your activity.')
      }
    >
      <Group title={t('Ghost mode')}>
        <Toggle
          label={t('Hide online status')}
          description={t("Don't send presence updates, so you never appear online.")}
          checked={ghost.hideOnline}
          onChange={(hideOnline) => setGhost({ hideOnline })}
        />
        <Toggle
          label={t('Hide typing')}
          description={t("Don't show “typing…” to others while you write.")}
          checked={ghost.hideTyping}
          onChange={(hideTyping) => setGhost({ hideTyping })}
        />
        <Row label={t('Read receipts')} description={RECEIPT_HELP[ghost.readReceipts]}>
          <Segmented
            label={t('Read receipts')}
            value={ghost.readReceipts}
            onChange={(readReceipts) => setGhost({ readReceipts })}
            options={[
              { value: 'always', label: t('Always') },
              { value: 'never', label: t('Never') },
              { value: 'on-reply', label: t('On reply') },
            ]}
          />
        </Row>
        <Toggle
          label={t('Hide voice note plays')}
          description={t(
            'Don’t send the blue microphone when you listen to a voice or video note.',
          )}
          checked={ghost.hidePlayed}
          onChange={(hidePlayed) => setGhost({ hidePlayed })}
        />
      </Group>
      <Group title={t('Statuses')}>
        <Toggle
          label={t('Ghost mode for statuses')}
          description={t(
            'View statuses without appearing in the viewer list. When off, WhatsZori asks each time you open someone’s status.',
          )}
          checked={ghost.statusGhost}
          onChange={(statusGhost) => setGhost({ statusGhost })}
        />
      </Group>
      <Group title={t('Ghost chats')}>
        <p className="wz-settings-hint">
          {t(
            'Chats in full ghost mode never get read or played receipts or “typing…”, whatever the settings above say. Turn it on from a chat’s menu.',
          )}
        </p>
        {ghost.ghostChats.length === 0 ? (
          <p className="wz-settings-hint">{t('No ghost chats.')}</p>
        ) : (
          <ul className="wz-ghost-chats">
            {ghost.ghostChats.map((jid) => (
              <li key={jid}>
                <Ghost size={16} aria-hidden="true" />
                <span>{chats[jid]?.name ?? jid.split('@')[0]}</span>
                <IconButton
                  label={t('Remove')}
                  size="sm"
                  icon={<X size={14} />}
                  onClick={() =>
                    setGhost({ ghostChats: ghost.ghostChats.filter((j) => j !== jid) })
                  }
                />
              </li>
            ))}
          </ul>
        )}
      </Group>
      <p className="wz-note">
        <Info size={16} strokeWidth={1.75} aria-hidden="true" />
        <span>
          {t(
            'Delivery receipts (the grey double tick) can’t be hidden. Your phone and WhatsApp’s servers send them on their own, so people can always tell a message reached you.',
          )}
        </span>
      </p>
      <Group title={t('Link previews')}>
        <Toggle
          label={t('Make previews of links I send')}
          description={t(
            'WhatsZori opens the page to make the card with its title and picture, as the phone does. The site sees your IP address. Received previews show either way.',
          )}
          checked={linkPreviews}
          onChange={(on) =>
            void useSettings
              .getState()
              .update((s) => ({ ...s, chat: { ...s.chat, linkPreviews: on } }))
          }
        />
      </Group>
      <BlockedSection />
      <LockSettings />
      <HiddenSettings />
    </Page>
  );
}
