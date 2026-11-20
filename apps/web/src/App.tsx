import { useEffect, useState } from 'react';
import { Activity } from './pages/Activity';
import { Criteria } from './pages/Criteria';
import { Matches } from './pages/Matches';
import { Sources } from './pages/Sources';

const PAGES = [
  { key: 'matches', label: 'Matches', Page: Matches },
  { key: 'criteria', label: 'Criteria', Page: Criteria },
  { key: 'channels', label: 'Channels', Page: Sources },
  { key: 'activity', label: 'Activity', Page: Activity },
] as const;

const fromHash = () => PAGES.find((p) => `#${p.key}` === window.location.hash)?.key ?? 'matches';

export function App() {
  const [page, setPage] = useState<string>(fromHash());
  useEffect(() => {
    const onHash = () => setPage(fromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const Current = PAGES.find((p) => p.key === page)!.Page;

  return (
    <div className="shell">
      <header className="top">
        <h1>Job alerts</h1>
        <nav aria-label="Pages">
          {PAGES.map((p) => (
            <a key={p.key} href={`#${p.key}`} aria-current={p.key === page ? 'page' : undefined}>
              {p.label}
            </a>
          ))}
        </nav>
      </header>
      <main>
        <Current />
      </main>
    </div>
  );
}
