import { useEffect, useState } from 'react';
import { Icon } from './Icon';
import { Applications } from './pages/Applications';
import { Chat } from './pages/Chat';
import { Criteria } from './pages/Criteria';
import { Dashboard } from './pages/Dashboard';
import { Matches } from './pages/Matches';
import { Profile } from './pages/Profile';
import { RefreshBar } from './pages/RefreshBar';
import { Settings } from './pages/Settings';
import { Sources } from './pages/Sources';

const PAGES = {
  home: Dashboard,
  jobs: Matches,
  applications: Applications,
  chat: Chat,
  sources: Sources,
  preferences: Criteria,
  profile: Profile,
  settings: Settings,
} as const;
type PageKey = keyof typeof PAGES;

/** Sidebar items, same layout as the Job Hunt dashboard; Settings sits at the bottom. */
const NAV: { key: PageKey; label: string; icon: string }[] = [
  { key: 'home', label: 'Dashboard', icon: 'dashboard' },
  { key: 'jobs', label: 'Jobs', icon: 'jobs' },
  { key: 'applications', label: 'Applications', icon: 'applications' },
  { key: 'chat', label: 'Chat', icon: 'chat' },
  { key: 'sources', label: 'Sources', icon: 'sources' },
  { key: 'profile', label: 'Profile', icon: 'profile' },
];

/** Pages grouped under one sidebar item show these tabs (criteria sets live with Sources, as in Job Hunt). */
const GROUPS: Partial<Record<PageKey, { key: PageKey; label: string }[]>> = {
  sources: [
    { key: 'sources', label: 'Sources' },
    { key: 'preferences', label: 'Criteria sets' },
  ],
};
const groupOf = (page: PageKey): PageKey =>
  (Object.keys(GROUPS) as PageKey[]).find((g) => GROUPS[g]!.some((t) => t.key === page)) ?? page;

/** Old addresses keep working. */
const ALIASES: Record<string, PageKey> = { matches: 'jobs', criteria: 'preferences', channels: 'sources', activity: 'settings' };

const fromHash = (hash: string): PageKey => {
  // "#applications/<id>" opens a page with an item selected; the page reads the rest itself.
  const key = hash.replace(/^#/, '').split('/')[0]!;
  const page = ALIASES[key] ?? key;
  return page in PAGES ? (page as PageKey) : 'home';
};

function NavLink({ to, label, icon, active }: { to: PageKey; label: string; icon: string; active: boolean }) {
  return (
    <a href={`#${to}`} aria-current={active ? 'page' : undefined}>
      <Icon name={icon} />
      <span>{label}</span>
    </a>
  );
}

export function App() {
  const [hash, setHash] = useState(() => window.location.hash);
  const page = fromHash(hash);
  useEffect(() => {
    const onHash = () => setHash(window.location.hash);
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const Current = PAGES[page];
  const group = groupOf(page);
  const tabs = GROUPS[group];

  return (
    <div className="app">
      <aside className="sidebar">
        <h1 className="brand">
          <span className="brand-mark" aria-hidden="true"><span /><span /><span /></span>
          <span>Job alerts<small>Find it first</small></span>
        </h1>
        <span className="nav-label">WORKSPACE</span>
        <nav className="tabs" aria-label="Pages">
          {NAV.map((n) => <NavLink key={n.key} to={n.key} label={n.label} icon={n.icon} active={group === n.key} />)}
        </nav>
        <nav className="tabs nav-bottom" aria-label="Settings">
          <NavLink to="settings" label="Settings" icon="settings" active={page === 'settings'} />
        </nav>
        <RefreshBar />
      </aside>
      <main className={page === 'home' ? 'content content-home' : 'content'}>
        {tabs && (
          <div className="page-tabs" role="tablist" aria-label="Pages">
            {tabs.map((t) => (
              <a key={t.key} role="tab" href={`#${t.key}`} aria-selected={t.key === page} className={t.key === page ? 'on' : undefined}>{t.label}</a>
            ))}
          </div>
        )}
        <Current key={page === 'jobs' ? hash : page} />
      </main>
    </div>
  );
}
