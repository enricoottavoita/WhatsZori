import type { ReactNode } from 'react';
import {
  Bell,
  Brush,
  CircleUser,
  History,
  Info,
  Palette,
  Puzzle,
  ShieldCheck,
  Store,
  Users,
  MessageSquareText,
  ArchiveRestore,
  Captions,
  HardDrive,
} from 'lucide-react';
import type { SettingsSection } from '../../../stores/ui';
import { AboutSection } from './AboutSection';
import { AppearanceSection } from './AppearanceSection';
import { MarketplaceSection, PluginsSection } from './ExtensionsSections';
import { HistorySection } from './HistorySection';
import { NotificationsSection } from './NotificationsSection';
import { PrivacySection } from './PrivacySection';
import { ProfileSection } from './ProfileSection';
import { ThemesSection } from './ThemesSection';
import { Page } from './common';
import { QuickRepliesSection } from './QuickRepliesSection';
import { BackupSection } from './BackupSection';
import { VoiceSection } from '../../voice/VoiceSetup';
import { AccountsSection } from '../../accounts/Accounts';
import { StorageSection } from './StorageSection';

import { t } from '../../../i18n';
export interface SectionInfo {
  id: SettingsSection;
  label: string;
  hint: string;
  icon: ReactNode;
}

export const SECTIONS: SectionInfo[] = [
  {
    id: 'profile',
    label: t('Profile'),
    hint: t('Name, about, phone number'),
    icon: <CircleUser size={18} />,
  },
  {
    id: 'accounts',
    label: t('Accounts'),
    hint: t('Several numbers in one WhatsZori'),
    icon: <Users size={18} />,
  },
  {
    id: 'appearance',
    label: t('Appearance'),
    hint: t('Theme, accent, layout, text size'),
    icon: <Palette size={18} />,
  },
  {
    id: 'quick-replies',
    label: t('Quick replies'),
    hint: t('Saved answers, typed as /shortcut'),
    icon: <MessageSquareText size={18} />,
  },
  {
    id: 'notifications',
    label: t('Notifications'),
    hint: t('Notifications, sounds, startup'),
    icon: <Bell size={18} />,
  },
  {
    id: 'privacy',
    label: t('Privacy'),
    hint: t('Ghost mode, read receipts'),
    icon: <ShieldCheck size={18} />,
  },
  {
    id: 'history',
    label: t('Anti-delete & history'),
    hint: t('Deleted messages, edit history'),
    icon: <History size={18} />,
  },
  {
    id: 'voice',
    label: t('Voice to text'),
    hint: t('Voice notes as text, on this computer'),
    icon: <Captions size={18} />,
  },
  {
    id: 'storage',
    label: t('Storage'),
    hint: t('Space on this computer, clearing files'),
    icon: <HardDrive size={18} />,
  },
  {
    id: 'backup',
    label: t('Backup'),
    hint: t('Every account in one encrypted file'),
    icon: <ArchiveRestore size={18} />,
  },
  { id: 'plugins', label: t('Plugins'), hint: t('Installed plugins'), icon: <Puzzle size={18} /> },
  {
    id: 'themes',
    label: t('Themes'),
    hint: t('Installed themes and their modules'),
    icon: <Brush size={18} />,
  },
  { id: 'marketplace', label: t('Marketplace'), hint: t('Coming soon'), icon: <Store size={18} /> },
  {
    id: 'about',
    label: t('About'),
    hint: t('Version, disclaimer, links, log out'),
    icon: <Info size={18} />,
  },
];

export function SectionBody({ section }: { section: SettingsSection }) {
  switch (section) {
    case 'profile':
      return <ProfileSection />;
    case 'accounts':
      return (
        <Page title={t('Accounts')} lead={t('Add your other numbers: a shop, work, personal.')}>
          <AccountsSection />
        </Page>
      );
    case 'voice':
      return <VoiceSection />;
    case 'backup':
      return <BackupSection />;
    case 'storage':
      return <StorageSection />;
    case 'quick-replies':
      return <QuickRepliesSection />;
    case 'notifications':
      return <NotificationsSection />;
    case 'privacy':
      return <PrivacySection />;
    case 'history':
      return <HistorySection />;
    case 'plugins':
      return <PluginsSection />;
    case 'themes':
      return <ThemesSection />;
    case 'marketplace':
      return <MarketplaceSection />;
    case 'about':
      return <AboutSection />;
    default:
      return <AppearanceSection />;
  }
}
