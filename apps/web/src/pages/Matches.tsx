import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Icon } from '../Icon';
import { applicationsApi } from '../applicationsApi';
import { isQuickApplyConnected, openApplicationInBrowser } from '../browserConnection';
import { chatApi } from '../chatApi';
import { api, type MatchCounts, type MatchItem, type MatchStatus, type NewBands, type SetRef, type StatusCounts } from '../api';

const VIEWS: { key: string; label: string; status: MatchStatus; params: Record<string, string> }[] = [
  { key: 'new', label: 'New', status: 'NEW', params: { status: 'NEW' } },
  { key: 'saved', label: 'Saved', status: 'SAVED', params: { status: 'SAVED' } },
  { key: 'applied', label: 'Applied', status: 'APPLIED', params: { status: 'APPLIED', includeExpired: 'true' } },
  { key: 'hidden', label: 'Hidden', status: 'HIDDEN', params: { status: 'HIDDEN' } },
];

const EMPTY: Record<string, string> = {
  new: 'No matches yet. Describe what you want under Sources → Criteria sets, then press Check now.',
  saved: 'Nothing saved yet. Press Save on a job to keep it here.',
  applied: 'No applications yet. After you apply, the job moves here.',
  hidden: 'Nothing hidden.',
};

type NewFilter = 'best' | 'possible' | 'all';

const NEW_FILTERS: { key: NewFilter; label: string; minScore?: string; maxScore?: string }[] = [
  { key: 'best', label: 'Best matches (70+)', minScore: '70' },
  { key: 'possible', label: 'Possible (50–69)', minScore: '50', maxScore: '69' },
  { key: 'all', label: 'All new' },
];

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Why the Best or Possible band is empty, from the band counts: nothing new at all, jobs still being
 * re-scored, or every job scored outside the band (and where those jobs are).
 */
export function bandEmptyText(filter: 'best' | 'possible', bands?: NewBands): string {
  const label = filter === 'best' ? 'No strong matches (70+)' : 'No possible matches (50–69)';
  if (!bands) return `${label}. Check All new.`;
  const total = bands.best + bands.possible + bands.low;
  if (total === 0) return 'No new jobs yet. They appear here after the next check of your sources.';
  const parts: string[] = [];
  if (filter === 'possible' && bands.best) parts.push(`${plural(bands.best, 'job')} scored 70+ (see Best matches)`);
  const lower = filter === 'best' ? bands.possible + bands.low : bands.low;
  if (lower) parts.push(`${plural(lower, 'job')} scored ${filter === 'best' ? 'below 70' : 'below 50'}`);
  if (filter === 'best' && bands.possible) parts.push(`${bands.possible} of them in Possible`);
  const rescoring = bands.rescoring ? ` ${plural(bands.rescoring, 'job is', 'jobs are')} being scored again against your latest criteria, so this can change.` : '';
  const hint = filter === 'best' && !bands.possible && bands.low
    ? ' If that keeps happening, your sources may not post jobs like the ones you want: add sources, or widen your criteria.'
    : '';
  return `${label}: ${parts.join('; ')}. See All new for everything.${rescoring}${hint}`;
}

/** "Deadline unknown", "Closes today", "3 days left"; soon = 3 days or fewer. */
export function deadlineLabel(deadline: string | null, now = new Date()): { text: string; soon: boolean } {
  if (!deadline) return { text: 'Deadline unknown', soon: false };
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((Date.parse(`${deadline}T00:00:00Z`) - today) / 86_400_000);
  if (days < 0) return { text: 'Closed', soon: false };
  if (days === 0) return { text: 'Closes today', soon: true };
  return { text: `${days} ${days === 1 ? 'day' : 'days'} left`, soon: days <= 3 };
}

/** The best way to apply: the job's link, else an e-mail, else a Telegram contact, else the post itself. */
export function applyRoute(m: MatchItem): { href: string; label: string } {
  const emails = m.contacts?.emails ?? [];
  const telegram = m.contacts?.telegram ?? [];
  if (m.job.applyUrl) return { href: m.job.applyUrl, label: 'Apply' };
  if (emails[0]) return { href: `mailto:${emails[0]}?subject=${encodeURIComponent(`Application: ${m.job.title}`)}`, label: 'Apply by e-mail' };
  if (telegram[0]) return { href: `https://t.me/${telegram[0]}`, label: `Message @${telegram[0]}` };
  return { href: m.sightings[0]?.postUrl ?? '#', label: 'Open post' };
}

const scoreClass = (s: number) => (s >= 75 ? 'fit-score score-high' : s >= 50 ? 'fit-score score-mid' : 'fit-score score-weak');

const STATE_LABEL: Record<MatchStatus, string> = { NEW: 'New', SAVED: 'Saved', APPLIED: 'Applied', HIDDEN: 'Hidden' };

const foundOn = (m: MatchItem) => {
  const at = m.sightings[0]?.postedAt;
  return at ? new Date(at).toLocaleDateString([], { day: 'numeric', month: 'short' }) : '';
};

/** How many jobs the "All" view shows per set before "See all". */
const PER_SET = 5;

const setLabel = (s: SetRef) => `${s.name}${s.archived ? ' (archived)' : ''}`;

/** The side panel for one job: why it fits, the post, and everything you can do with it. */
export function JobDrawer({ m, onClose }: { m: MatchItem; onClose: () => void }) {
  const qc = useQueryClient();
  const [askApplied, setAskApplied] = useState(false);
  const setStatus = useMutation({
    mutationFn: (status: MatchStatus) => api.setStatus(m.id, status),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['matches'] });
      void qc.invalidateQueries({ queryKey: ['counts'] });
      void qc.invalidateQueries({ queryKey: ['applications'] });
      void qc.invalidateQueries({ queryKey: ['application'] });
      onClose();
    },
  });
  const draft = useMutation({
    mutationFn: () => applicationsApi.draft(m.job.id),
    onSuccess: (app) => {
      void qc.invalidateQueries({ queryKey: ['matches'] });
      void qc.invalidateQueries({ queryKey: ['applications'] });
      window.location.hash = `applications/${app.id}`;
    },
  });
  const start = useMutation({
    mutationFn: async (openBrowser: boolean) => {
      const id = m.applicationId ?? (await applicationsApi.start(m.job.id)).id;
      if (!openBrowser) return { id };
      const routes = await applicationsApi.routes(id).catch(() => ({ items: [] }));
      const browserRoutes = routes.items.filter(route => route.kind === 'website' || route.kind === 'telegram-mini-app');
      const applicationLinks = browserRoutes.filter(route => route.label !== 'Original job posting');
      const route = browserRoutes.length === 1 ? browserRoutes[0] : applicationLinks.length === 1 ? applicationLinks[0] : undefined;
      if (route && await isQuickApplyConnected()) {
        try {
          const ticket = await applicationsApi.launch(id, route.url, false);
          await openApplicationInBrowser(ticket.code);
        } catch (error) {
          return { id, launchError: error instanceof Error ? error.message : 'Quick Apply could not open the application.' };
        }
      }
      return { id };
    },
    onSuccess: ({ id, launchError }) => {
      void qc.invalidateQueries({ queryKey: ['matches'] });
      void qc.invalidateQueries({ queryKey: ['applications'] });
      void qc.invalidateQueries({ queryKey: ['application-review'] });
      if (launchError) return;
      window.location.hash = `applications/${id}?focus=browser`;
    },
  });
  const chat = useMutation({
    mutationFn: () => chatApi.openThread(m.job.id),
    onSuccess: thread => {
      void qc.invalidateQueries({ queryKey: ['chat-threads'] });
      window.location.hash = `chat/${thread.id}`;
    },
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const deadline = deadlineLabel(m.job.deadline);
  const facts = [...new Set([m.job.company, m.job.location, m.job.employmentType, m.job.workArrangement, m.job.salaryText].filter(Boolean))];
  const route = applyRoute(m);
  const other = [
    ...(m.contacts?.emails ?? []).map((e) => ({ href: `mailto:${e}?subject=${encodeURIComponent(`Application: ${m.job.title}`)}`, text: e })),
    ...(m.contacts?.telegram ?? []).map((t) => ({ href: `https://t.me/${t}`, text: `@${t}` })),
  ].filter((c) => c.href !== route.href);
  const busy = setStatus.isPending;

  return (
    <>
      <div className="drawer-scrim" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-label={m.job.title}>
        <header className="drawer-header">
          <span className="mini-label">{STATE_LABEL[m.status]} job</span>
          <button type="button" className="icon-button" aria-label="Close job details" onClick={onClose}>✕</button>
        </header>
        <div className="drawer-content">
          <h2>{m.job.title}</h2>
          {facts.length > 0 && <p className="drawer-company">{facts.join(', ')}</p>}
          <div className="drawer-badges">
            <span className={m.stale ? `${scoreClass(m.score)} score-stale` : scoreClass(m.score)} aria-label={m.stale ? `Previous score ${m.score} out of 100, being updated` : `Match score ${m.score} out of 100`}>
              {m.score}<span>/100</span>
            </span>
            <span className={deadline.soon ? 'pill pill-warn deadline-soon' : 'pill'}>{deadline.text}</span>
            {m.reasons.eligibility === 'ineligible' && <span className="pill pill-warn">Not eligible</span>}
          </div>
          {m.stale && <p className="stale-note small">Updating score · last scored by {setLabel(m.scoredBy)} v{m.scoredBy.version}</p>}

          <section className="drawer-section">
            <h3>Why it matched</h3>
            {m.rejectedBy ? (
              <p className="reason-concern">Hidden by your rule: {m.rejectedBy.replace(/_/g, ' ')}</p>
            ) : (
              <ul className="reasons">
                {m.reasons.fits.map((r) => <li key={`f${r}`} className="reason-fit">{r}</li>)}
                {m.reasons.concerns.map((r) => <li key={`c${r}`} className="reason-concern">{r}</li>)}
                {m.reasons.unknown.map((r) => <li key={`u${r}`} className="reason-unknown">{r}</li>)}
              </ul>
            )}
          </section>

          {m.job.description && (
            <section className="drawer-section">
              <h3>Description</h3>
              <p className="job-description">{m.job.description}</p>
            </section>
          )}

          <section className="drawer-section source-links">
            <h3>Original sources</h3>
            {other.length > 0 && (
              <p className="job-meta">
                <span>
                  Also:{' '}
                  {other.map((c, i) => (
                    <span key={c.href}>
                      {i > 0 && ', '}
                      <a href={c.href} target="_blank" rel="noreferrer">{c.text}</a>
                    </span>
                  ))}
                </span>
              </p>
            )}
            {m.sightings.map((s) => (
              <a key={s.postUrl} href={s.postUrl} target="_blank" rel="noreferrer">{s.label}</a>
            ))}
          </section>
        </div>

        <footer className="drawer-footer">
          {draft.error && <p className="error small" role="alert">{(draft.error as Error).message}</p>}
          {start.error && <p className="error small" role="alert">{start.error.message}</p>}
          {start.data?.launchError && <p className="error small" role="alert">{start.data.launchError} <a href={`#applications/${start.data.id}?focus=browser`}>Open application options</a></p>}
          {chat.error && <p className="error small" role="alert">{chat.error.message}</p>}
          <button type="button" className="quiet" disabled={chat.isPending} onClick={() => chat.mutate()}>Ask about this job</button>
          {askApplied && m.status !== 'APPLIED' && (
            <div className="ask" role="status">
              <span>Did you apply?</span>
              <button type="button" className="primary small" onClick={() => setStatus.mutate('APPLIED')} disabled={busy}>Yes, mark applied</button>
              <button type="button" className="quiet small" onClick={() => setAskApplied(false)}>Not yet</button>
            </div>
          )}
          <div className="job-actions">
            {m.status !== 'APPLIED' && m.job.status === 'OPEN' && deadline.text !== 'Closed' && (
              <button type="button" className="primary" disabled={start.isPending || draft.isPending} onClick={() => start.mutate(true)}>
                {start.isPending ? 'Opening application…' : 'Prepare application'}
              </button>
            )}
            {m.status === 'APPLIED' ? (
              <span className="applied-badge">✓ Applied</span>
            ) : (
              <a className="button" href={route.href} target="_blank" rel="noreferrer" onClick={() => setAskApplied(true)}>
                {route.label}
              </a>
            )}
            {m.applicationId ? (
              <a className="button" href={`#applications/${m.applicationId}`}>Open application</a>
            ) : (
              <button type="button" onClick={() => draft.mutate()} disabled={draft.isPending || start.isPending}>
                {draft.isPending ? 'Drafting…' : 'Draft application'}
              </button>
            )}
            {!m.applicationId && m.status !== 'APPLIED' && m.job.status === 'OPEN' && deadline.text !== 'Closed' && (
              <button type="button" className="quiet" disabled={start.isPending || draft.isPending} onClick={() => start.mutate(false)}>Application options</button>
            )}
            {m.status === 'NEW' && (
              <>
                <button type="button" onClick={() => setStatus.mutate('SAVED')} disabled={busy}>Save</button>
                <button type="button" className="quiet" onClick={() => setStatus.mutate('HIDDEN')} disabled={busy}>Hide</button>
              </>
            )}
            {m.status === 'SAVED' && <button type="button" onClick={() => setStatus.mutate('NEW')} disabled={busy}>Unsave</button>}
            {m.status === 'HIDDEN' && <button type="button" onClick={() => setStatus.mutate('NEW')} disabled={busy}>Unhide</button>}
            {m.status === 'APPLIED' && <button type="button" className="quiet" onClick={() => setStatus.mutate('NEW')} disabled={busy}>Undo</button>}
            {m.status !== 'APPLIED' && !askApplied && (
              <button type="button" className="quiet" onClick={() => setStatus.mutate('APPLIED')} disabled={busy}>Mark applied</button>
            )}
          </div>
        </footer>
      </aside>
    </>
  );
}

/** The jobs table: one row per job; the title opens the side panel. */
function JobTable({ items, onOpen, showSet }: { items: MatchItem[]; onOpen: (m: MatchItem) => void; showSet: boolean }) {
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>Role &amp; company</th>
            <th>Location</th>
            <th>Fit</th>
            <th>Status</th>
            <th>Deadline</th>
            <th>Found</th>
          </tr>
        </thead>
        <tbody>
          {items.map((m) => {
            const deadline = deadlineLabel(m.job.deadline);
            return (
              <tr key={m.id} className={m.status === 'HIDDEN' ? 'row-muted' : undefined}>
                <td>
                  <button type="button" className="job-title" onClick={() => onOpen(m)}>{m.job.title}</button>
                  <span className="company">
                    {m.job.company ?? 'Company not stated'}
                    {m.sightings[0] && <span className="origin-pill">{m.sightings[0].label}</span>}
                    {showSet && <span className="origin-pill set-label" title="Criteria set">{m.set.name}</span>}
                  </span>
                </td>
                <td>
                  <span className="location">{m.job.location ?? 'Not stated'}</span>
                  <small>{m.job.workArrangement ?? m.job.employmentType ?? 'Arrangement not stated'}</small>
                </td>
                <td>
                  <span
                    className={m.stale ? `${scoreClass(m.score)} score-stale` : scoreClass(m.score)}
                    aria-label={m.stale ? `Previous score ${m.score} out of 100, being updated` : `Match score ${m.score} out of 100`}
                  >
                    {m.score}<span>/100</span>
                  </span>
                </td>
                <td>
                  <span className={`state-pill state-${m.status.toLowerCase()}`}>{STATE_LABEL[m.status]}</span>
                  {m.reasons.eligibility === 'ineligible' && <small>Not eligible</small>}
                </td>
                <td>
                  <span className={deadline.soon ? 'pill pill-warn deadline-soon' : 'pill'}>{deadline.text}</span>
                </td>
                <td className="date">{foundOn(m)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** One set's best jobs in the "All" view, with a way to see the rest. */
function SetSection({ set, count, params, emptyText, onOpen, onSeeAll }: { set: SetRef; count: number; params: Record<string, string>; emptyText: string; onOpen: (m: MatchItem) => void; onSeeAll?: () => void }) {
  const p = { ...params, set: set.id, limit: String(PER_SET) };
  const { data, error } = useQuery({ queryKey: ['matches', p], queryFn: () => api.matches(p) });
  const items = data?.items;
  const total = data?.total ?? count;
  return (
    <section className="set-section" aria-label={setLabel(set)}>
      <header className="set-section-head">
        <h3>{setLabel(set)} <span className="count">{total}</span></h3>
        {onSeeAll && total > PER_SET && <button type="button" className="link-button" onClick={onSeeAll}>See all {total} in {set.name}</button>}
      </header>
      {error && <p className="error">Could not load jobs: {(error as Error).message}</p>}
      {items && items.length === 0 && <p className="muted small panel-note">{emptyText}</p>}
      {items && items.length > 0 && <JobTable items={items} onOpen={onOpen} showSet={false} />}
    </section>
  );
}

export function Matches() {
  const route = window.location.hash.split('/');
  const source = route[1] === 'source' ? route[2] : undefined;
  const [view, setView] = useState(['saved', 'applied'].includes(route[1] ?? '') ? route[1]! : 'new');
  const [setId, setSetId] = useState('');
  const [minScore, setMinScore] = useState('');
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<MatchItem | null>(null);
  const [newFilter, setNewFilter] = useState<NewFilter>(route[1] === 'possible' ? 'possible' : route[1] === 'all' || source ? 'all' : 'best');
  const [offset, setOffset] = useState(0);
  const current = VIEWS.find((v) => v.key === view)!;
  const counts = useQuery({ queryKey: ['counts'], queryFn: api.matchCounts });
  const sets: MatchCounts['sets'] = counts.data?.sets ?? [];
  const activeSets = sets.filter((s) => !s.archived);
  // One set (and no archived set holding jobs): the page works as it always did, without set tabs.
  const bySet = sets.length > 1;
  const chosen = bySet ? sets.find((s) => s.id === setId) : undefined;
  // New jobs are filtered by the three-way control; the other views keep the "Score at least" select.
  const newMode = view === 'new' ? NEW_FILTERS.find((f) => f.key === newFilter)! : undefined;
  const wantedScore = newMode ? newMode.minScore : minScore;
  const bandsFor = (c?: { newBands?: NewBands }) => c?.newBands;
  const emptyFor = (bands?: NewBands) => newMode && newMode.key !== 'all' ? bandEmptyText(newMode.key, bands) : EMPTY[view]!;
  const emptyText = emptyFor(bandsFor(chosen ?? counts.data));
  const bandCount = (key: NewFilter, b?: NewBands) => !b ? undefined : key === 'best' ? b.best : key === 'possible' ? b.possible : b.best + b.possible + b.low;
  const shownBands = bandsFor(chosen ?? counts.data);
  const base = {
    ...current.params, ...(wantedScore ? { minScore: wantedScore } : {}),
    ...(newMode?.maxScore ? { maxScore: newMode.maxScore } : {}),
    ...(q.trim() ? { q: q.trim() } : {}), ...(source ? { source } : {}),
  };
  const pageSize = 50;
  const params = { ...base, ...(chosen ? { set: chosen.id } : {}), ...(offset ? { offset: String(offset) } : {}) };
  const grouped = bySet && !chosen && !source;
  const { data, isLoading, error } = useQuery({ queryKey: ['matches', params], queryFn: () => api.matches(params), enabled: !grouped && !counts.isLoading });
  const statusCounts: StatusCounts | undefined = chosen ?? counts.data;
  const inView = (c: StatusCounts) => c[current.status];
  const sections = sets.filter((s) => inView(s) > 0);
  const items = data?.items;

  return (
    <section>
      <header className="page-head">
        <h2>Jobs</h2>
        <p className="muted">Matched to your criteria, best fits first. Open a job to see why it fits and to apply.</p>
      </header>
      {bySet && (
        <div className="set-tabs" role="tablist" aria-label="Criteria sets">
          <span className="set-tabs-label">Criteria set</span>
          <button type="button" role="tab" aria-selected={!chosen} className={!chosen ? 'set-tab set-tab-on' : 'set-tab'} onClick={() => { setOffset(0); setSetId(''); }}>
            All
          </button>
          {activeSets.map((s) => (
            <button key={s.id} type="button" role="tab" aria-selected={chosen?.id === s.id} className={chosen?.id === s.id ? 'set-tab set-tab-on' : 'set-tab'} onClick={() => { setOffset(0); setSetId(s.id); }}>
              {s.name}
              <span className="count">{inView(s)}</span>
            </button>
          ))}
        </div>
      )}
      <div className="jobs-panel">
        <div className="filters" role="toolbar" aria-label="Filter jobs">
          <div className="segmented">
            {VIEWS.map((v) => (
              <button key={v.key} type="button" className={v.key === view ? 'seg seg-on' : 'seg'} aria-pressed={v.key === view} onClick={() => { setOffset(0); setView(v.key); }}>
                {v.label}
                {statusCounts && <span className="count">{statusCounts[v.status]}</span>}
              </button>
            ))}
          </div>
          {newMode ? (
            <div className="segmented" role="group" aria-label="Which new jobs">
              {NEW_FILTERS.map((f) => (
                <button key={f.key} type="button" className={f.key === newFilter ? 'seg seg-on' : 'seg'} aria-pressed={f.key === newFilter} onClick={() => { setOffset(0); setNewFilter(f.key); }}>
                  {f.label}
                  {bandCount(f.key, shownBands) !== undefined && <span className="count">{bandCount(f.key, shownBands)}</span>}
                </button>
              ))}
            </div>
          ) : (
            <label className="min-score">
              Score at least
              <select value={minScore} onChange={(e) => { setOffset(0); setMinScore(e.target.value); }}>
                <option value="">any</option>
                <option value="50">50</option>
                <option value="70">70</option>
                <option value="85">85</option>
              </select>
            </label>
          )}
          <label className="search">
            <Icon name="search" size={17} />
            <input aria-label="Search title, company or location" placeholder="Search jobs…" value={q} maxLength={200} onChange={(e) => { setOffset(0); setQ(e.target.value); }} />
          </label>
        </div>
        {grouped ? (
          <>
            {counts.data && sections.length === 0 && <div className="empty">{EMPTY[view]}</div>}
            {sections.map((s) => (
              <SetSection key={s.id} set={s} count={inView(s)} params={base} emptyText={emptyFor(s.newBands)} onOpen={setSelected} onSeeAll={() => { setOffset(0); setSetId(s.id); }} />
            ))}
          </>
        ) : (
          <>
            {isLoading && <p className="muted panel-note">Loading jobs…</p>}
            {error && <p className="error panel-note">Could not load jobs: {(error as Error).message}</p>}
            {items && items.length === 0 && (
              <div className="empty-state">
                <Icon name="jobs" size={30} />
                <p>{q ? 'No jobs match this search.' : emptyText}</p>
              </div>
            )}
            {items && items.length > 0 && <JobTable items={items} onOpen={setSelected} showSet={false} />}
          </>
        )}
        {!grouped && data && (data.total > 0 || offset > 0) && <div className="table-footer">
          <span>{items?.length ? `${offset + 1}–${offset + items.length} of ${data.total}` : 'No jobs on this page'}</span>
          <div className="btn-row">
            <button type="button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - pageSize))}>Previous</button>
            <button type="button" disabled={offset + pageSize >= data.total} onClick={() => setOffset(offset + pageSize)}>Next</button>
          </div>
        </div>}
      </div>
      {selected && <JobDrawer key={selected.id} m={selected} onClose={() => setSelected(null)} />}
    </section>
  );
}
