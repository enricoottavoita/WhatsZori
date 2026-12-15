import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight } from 'lucide-react';
import { t } from '../../i18n';
import { ErrorBoundary } from '../../plugin-core/ErrorBoundary';
import { useUI, type SettingsSection } from '../../stores/ui';
import { SECTIONS, SectionBody } from './sections/registry';

// Search inside Settings, down to single switches. Nobody keeps a list of every setting by hand:
// the first search draws every page once, out of sight, and reads their labels, group titles and
// descriptions. A hit opens its page, scrolls to it and flashes it.

const LABELS = '.wz-setting-row__label, .wz-toggle__label, .wz-settings-group__title';

export interface SettingHit {
  section: SettingsSection;
  // the setting's label
  text: string;
  // its description, if any
  detail: string;
}

// pages that do something when opened (the marketplace goes online, Storage measures the disk)
// are found by their name only
const SKIP = new Set<SettingsSection>(['marketplace', 'storage']);

let built: SettingHit[] | null = null;

function collect(root: HTMLElement): SettingHit[] {
  const out: SettingHit[] = [];
  const seen = new Set<string>();
  for (const page of root.querySelectorAll<HTMLElement>('[data-section]')) {
    const section = page.dataset.section as SettingsSection;
    for (const el of page.querySelectorAll<HTMLElement>(LABELS)) {
      const text = el.textContent?.trim() ?? '';
      if (!text || seen.has(section + text)) continue;
      seen.add(section + text);
      const holder = el.closest('.wz-setting-row, .wz-toggle');
      const detail =
        holder
          ?.querySelector('.wz-setting-row__desc, .wz-toggle__description')
          ?.textContent?.trim() ?? '';
      out.push({ section, text, detail });
    }
  }
  return out;
}

// draws every page once, hidden, and reads them
function Indexer({ onDone }: { onDone: (hits: SettingHit[]) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // a moment for pages that fill in after their first paint
    const id = window.setTimeout(() => {
      if (ref.current) onDone(collect(ref.current));
    }, 250);
    return () => window.clearTimeout(id);
  }, [onDone]);
  return createPortal(
    <div ref={ref} className="wz-settings-indexer" aria-hidden="true" hidden>
      {SECTIONS.filter((s) => !SKIP.has(s.id)).map((s) => (
        <div key={s.id} data-section={s.id}>
          <ErrorBoundary label={`settings index: ${s.id}`} fallback={null}>
            <SectionBody section={s.id} />
          </ErrorBoundary>
        </div>
      ))}
    </div>,
    document.body,
  );
}

// the settings index, built the first time it's needed; render `indexer` while it's being built
export function useSettingsIndex(active: boolean): { hits: SettingHit[]; indexer: ReactNode } {
  const [hits, setHits] = useState<SettingHit[] | null>(built);
  const done = useCallback((h: SettingHit[]) => {
    built = h;
    setHits(h);
  }, []);
  return { hits: hits ?? [], indexer: active && !hits ? <Indexer onDone={done} /> : null };
}

const norm = (s: string) => s.toLowerCase().replace(/ё/g, 'е');

export interface SearchResults {
  sections: typeof SECTIONS;
  settings: SettingHit[];
}

export function searchSettings(query: string, hits: SettingHit[]): SearchResults {
  const q = norm(query.trim());
  if (!q) return { sections: SECTIONS, settings: [] };
  const sections = SECTIONS.filter((s) => norm(`${s.label} ${s.hint}`).includes(q));
  const score = (h: SettingHit) => {
    const text = norm(h.text);
    if (text.startsWith(q)) return 0;
    if (text.includes(q)) return 1;
    if (norm(h.detail).includes(q)) return 2;
    return 3;
  };
  const settings = hits
    .map((h) => ({ h, s: score(h) }))
    .filter((x) => x.s < 3)
    .sort((a, b) => a.s - b.s)
    .slice(0, 30)
    .map((x) => x.h);
  return { sections, settings };
}

// a hit was picked: its page is open; scroll to the setting and flash it
export function useSettingsFind(section: SettingsSection) {
  const find = useUI((s) => s.settingsFind);
  useEffect(() => {
    if (!find || find.section !== section) return;
    let tries = 0;
    let timer: number | undefined;
    const look = () => {
      const scope = '.wz-settings__body, .wz-settings-panel__body';
      const el = [...document.querySelectorAll<HTMLElement>(LABELS)]
        .filter((x) => x.closest(scope))
        .find((x) => x.textContent?.trim() === find.text);
      if (!el) {
        if (++tries < 20) timer = window.setTimeout(look, 50);
        return;
      }
      const target =
        el.closest<HTMLElement>('.wz-setting-row, .wz-toggle, .wz-settings-group') ?? el;
      // at once, and again once the page has filled in (lists load after the first paint)
      target.scrollIntoView({ block: 'center' });
      window.setTimeout(() => target.scrollIntoView({ block: 'center' }), 300);
      target.classList.add('wz-settings-flash');
      timer = window.setTimeout(() => target.classList.remove('wz-settings-flash'), 2000);
      useUI.setState({ settingsFind: null });
    };
    look();
    return () => window.clearTimeout(timer);
  }, [find, section]);
}

export function SettingsResults({
  query,
  hits,
  onPick,
}: {
  query: string;
  hits: SettingHit[];
  onPick: (section: SettingsSection, text?: string) => void;
}) {
  const { sections, settings } = searchSettings(query, hits);
  const label = (id: SettingsSection) => SECTIONS.find((s) => s.id === id)?.label ?? id;
  if (sections.length === 0 && settings.length === 0)
    return <p className="wz-settings-search__empty">{t('Nothing matches “{0}”', { 0: query })}</p>;
  return (
    <ul className="wz-settings-search">
      {sections.map((s) => (
        <li key={'s-' + s.id}>
          <button type="button" className="wz-settings-search__hit" onClick={() => onPick(s.id)}>
            <span className="wz-settings-search__icon">{s.icon}</span>
            <span className="wz-settings-search__text">
              <span className="wz-settings-search__label">{s.label}</span>
              <span className="wz-settings-search__where">{s.hint}</span>
            </span>
            <ChevronRight size={15} className="wz-settings-search__chevron" />
          </button>
        </li>
      ))}
      {settings.map((h) => (
        <li key={h.section + h.text}>
          <button
            type="button"
            className="wz-settings-search__hit"
            onClick={() => onPick(h.section, h.text)}
          >
            <span className="wz-settings-search__icon">
              {SECTIONS.find((s) => s.id === h.section)?.icon}
            </span>
            <span className="wz-settings-search__text">
              <span className="wz-settings-search__label">{h.text}</span>
              <span className="wz-settings-search__where">
                {label(h.section)}
                {h.detail ? ` · ${h.detail}` : ''}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
