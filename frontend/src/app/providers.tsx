import { useEffect, type ReactNode } from 'react';
import { backend, devControls, isDemo } from '../api';
import { bindBackendEvents } from '../stores/bind-events';
import { useChats } from '../stores/chats';
import { useConnection } from '../stores/connection';
import { useProfile } from '../stores/profile';
import { useSettings } from '../stores/settings';
import { clampSidebar, useUI } from '../stores/ui';
import { nativeTheme } from '../theme/theme-manager';
import { registerDemoPlugins } from '../plugin-core/demo';
import { registerAppCommands } from '../plugin-core/app-commands';
import { startUpdateChecks } from '../stores/updates';
import { startNews } from '../stores/news';
import { startBlocked, startCalls, useBlocked, useCalls } from '../stores/calls';
import { startStatusRings, useStatusRings } from '../stores/statusRings';
import { startAccounts, useOtherUnread } from '../stores/accounts';
import { loadPlugins } from '../plugin-core/loader';
import { useUserThemes } from '../themes/user-themes';
import { useAppearance } from './useAppearance';
import { chosenLanguage, rememberLanguage } from '../i18n';
import { startResume } from '../stores/resume';

// long enough that a plugin or theme that breaks the UI on load has had its chance to
const BOOT_OK_AFTER = 4000;

// lite: a chat window. It shares the stores' events but leaves the app-wide jobs (update checks,
// the badge, plugins, the boot check) to the main window.
export function AppProviders({ children, lite = false }: { children: ReactNode; lite?: boolean }) {
  const settings = useSettings((s) => s.settings);
  const system = useSettings((s) => s.system);
  const loaded = useSettings((s) => s.loaded);
  const safeMode = useSettings((s) => s.safeMode);
  const authState = useConnection((s) => s.auth.state);
  const userThemes = useUserThemes((s) => s.themes);

  useEffect(() => {
    const offs = [
      bindBackendEvents(backend),
      backend.on('wz:systheme:changed', (p) => useSettings.getState().setSystem(p)),
      backend.on('wz:theme:changed', (c) => useUserThemes.getState().fileChanged(c)),
      startBlocked(),
      startStatusRings(),
      ...(lite
        ? []
        : [
            registerAppCommands(),
            startUpdateChecks(),
            startNews(),
            startAccounts(),
            startCalls(),
            startResume(),
          ]),
    ];
    void useSettings
      .getState()
      .load()
      .then(() => {
        const s = useSettings.getState().settings;
        // the language chosen in settings (a restored backup, another profile) wins over the cached one
        const want = s.appearance.language;
        if (want && want !== chosenLanguage() && rememberLanguage(want)) window.location.reload();
        useUI.setState({
          sidebarWidth: clampSidebar(s.ui.sidebarWidth),
          sidebarCompact: !!s.ui.sidebarCompact,
        });
      });
    void useConnection.getState().init();
    void useUserThemes.getState().load();
    const bootTimer = lite
      ? 0
      : window.setTimeout(() => void backend.system.bootOK().catch(() => {}), BOOT_OK_AFTER);
    return () => {
      offs.forEach((off) => off());
      window.clearTimeout(bootTimer);
    };
    // lite never changes for a page
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useAppearance();

  // the tray icon and taskbar badge count chats like the rail badge: unread, not muted or archived
  const unreadChats = useChats(
    (s) =>
      Object.values(s.chats).filter((c) => c.unread > 0 && !c.muted && !c.archived && !c.hidden)
        .length,
  );
  // and the other accounts' too
  const otherUnread = useOtherUnread();
  useEffect(() => {
    if (backend.kind !== 'wails' || lite) return;
    const mine = authState === 'logged-in' ? unreadChats : 0;
    void backend.window.setUnread(mine + otherUnread).catch(() => {});
  }, [unreadChats, authState, otherUnread, lite]);

  // tell the native window once the page has its real colors, so the title bar and the
  // background behind the webview match (and the next start opens in the right colors)
  useEffect(() => {
    if (!loaded || backend.kind !== 'wails' || lite) return;
    const id = requestAnimationFrame(() => {
      const { dark, background } = nativeTheme();
      void backend.window.setTheme(dark, background).catch(() => {});
    });
    return () => cancelAnimationFrame(id);
  }, [loaded, settings, system, userThemes, lite]);

  // links inside a webview would otherwise open in a second webview window
  useEffect(() => {
    if (backend.kind !== 'wails') return;
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button > 1) return;
      const a = (e.target as Element | null)?.closest?.('a[href]');
      if (!(a instanceof HTMLAnchorElement)) return;
      const url = new URL(a.href, location.href);
      if (url.origin === location.origin) return;
      e.preventDefault();
      void backend.system
        .openExternal(url.href)
        .catch((err) => console.warn('[wz] open link', err));
    };
    document.addEventListener('click', onClick, true);
    document.addEventListener('auxclick', onClick, true);
    return () => {
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('auxclick', onClick, true);
    };
  }, []);

  useEffect(() => {
    if (authState !== 'logged-in') return;
    void useChats.getState().load();
    void useProfile.getState().load();
    void useBlocked.getState().load();
    void useStatusRings.getState().load();
    if (lite) return;
    void useCalls.getState().refreshMissed();
    if (isDemo) devControls?.setDemo(true);
    return () => devControls?.setDemo(false);
  }, [authState, lite]);

  useEffect(() => {
    // safe mode is exactly for "a plugin broke startup", so plugins stay off
    if (!loaded || safeMode || lite) return;
    if (isDemo) return registerDemoPlugins();
    let stop: (() => void) | undefined;
    let cancelled = false;
    void loadPlugins().then((s) => {
      if (cancelled) s();
      else stop = s;
    });
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [loaded, safeMode, lite]);

  return <>{children}</>;
}
