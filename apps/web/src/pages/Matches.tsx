import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, type MatchItem } from '../api';
import { RefreshBar } from './RefreshBar';

const VIEWS: { key: string; label: string; params: Record<string, string> }[] = [
  { key: 'new', label: 'New', params: { status: 'NEW' } },
  { key: 'all', label: 'All open', params: {} },
  { key: 'saved', label: 'Saved', params: { status: 'SAVED' } },
  { key: 'applied', label: 'Applied', params: { status: 'APPLIED', includeExpired: 'true' } },
  { key: 'hidden', label: 'Hidden', params: { status: 'HIDDEN' } },
];

/** "Deadline unknown", "Closes today", "3 days left"; soon = 3 days or fewer. */
export function deadlineLabel(deadline: string | null, now = new Date()): { text: string; soon: boolean } {
  if (!deadline) return { text: 'Deadline unknown', soon: false };
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((Date.parse(`${deadline}T00:00:00Z`) - today) / 86_400_000);
  if (days < 0) return { text: 'Closed', soon: false };
  if (days === 0) return { text: 'Closes today', soon: true };
  return { text: `${days} ${days === 1 ? 'day' : 'days'} left`, soon: days <= 3 };
}

function MatchRow({ m }: { m: MatchItem }) {
  const qc = useQueryClient();
  const setStatus = useMutation({
    mutationFn: (status: MatchItem['status']) => api.setStatus(m.id, status),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['matches'] }),
  });
  const deadline = deadlineLabel(m.job.deadline);
  const facts = [...new Set([m.job.company, m.job.location, m.job.employmentType, m.job.workArrangement, m.job.salaryText].filter(Boolean))];
  const actions: { status: MatchItem['status']; label: string }[] = [
    { status: 'SAVED', label: 'Save' },
    { status: 'APPLIED', label: 'Applied' },
    { status: 'HIDDEN', label: 'Hide' },
  ];

  return (
    <li className="match">
      <div className="match-score" aria-label={`Match score ${m.score} out of 100`}>
        <span className={m.score < 50 ? 'score-number score-weak' : 'score-number'}>{m.score}</span>
      </div>
      <div className="match-body">
        <h3 className="match-title">{m.job.title}</h3>
        {facts.length > 0 && <p className="match-facts">{facts.join(', ')}</p>}
        <p className={deadline.soon ? 'deadline deadline-soon' : 'deadline'}>{deadline.text}</p>
        {m.rejectedBy ? (
          <p className="reason-concern">Hidden by your rule: {m.rejectedBy.replace(/_/g, ' ')}</p>
        ) : (
          <ul className="reasons">
            {m.reasons.fits.map((r) => <li key={`f${r}`} className="reason-fit">{r}</li>)}
            {m.reasons.concerns.map((r) => <li key={`c${r}`} className="reason-concern">{r}</li>)}
            {m.reasons.unknown.map((r) => <li key={`u${r}`} className="reason-unknown">{r}</li>)}
          </ul>
        )}
        <p className="match-links">
          {m.job.applyUrl && <a href={m.job.applyUrl} target="_blank" rel="noreferrer">Apply or read more</a>}
          <span className="seen-in">
            Seen in{' '}
            {m.sightings.map((s, i) => (
              <span key={s.postUrl}>
                {i > 0 && ', '}
                <a href={s.postUrl} target="_blank" rel="noreferrer">{s.label}</a>
              </span>
            ))}
          </span>
        </p>
      </div>
      <div className="match-actions">
        {actions.filter((a) => a.status !== m.status).map((a) => (
          <button key={a.status} type="button" onClick={() => setStatus.mutate(a.status)} disabled={setStatus.isPending}>
            {a.label}
          </button>
        ))}
        {m.status !== 'NEW' && (
          <button type="button" className="quiet" onClick={() => setStatus.mutate('NEW')}>Undo</button>
        )}
      </div>
    </li>
  );
}

export function Matches() {
  const [view, setView] = useState('new');
  const [minScore, setMinScore] = useState('');
  const params = { ...VIEWS.find((v) => v.key === view)!.params, ...(minScore ? { minScore } : {}) };
  const { data, isLoading, error } = useQuery({ queryKey: ['matches', params], queryFn: () => api.matches(params) });

  return (
    <section>
      <RefreshBar />
      <div className="filters" role="toolbar" aria-label="Filter matches">
        {VIEWS.map((v) => (
          <button key={v.key} type="button" className={v.key === view ? 'chip chip-on' : 'chip'} aria-pressed={v.key === view} onClick={() => setView(v.key)}>
            {v.label}
          </button>
        ))}
        <label className="min-score">
          Score at least
          <select value={minScore} onChange={(e) => setMinScore(e.target.value)}>
            <option value="">any</option>
            <option value="50">50</option>
            <option value="70">70</option>
            <option value="85">85</option>
          </select>
        </label>
      </div>
      {isLoading && <p className="muted">Loading matches…</p>}
      {error && <p className="error">Could not load matches: {(error as Error).message}</p>}
      {data && data.items.length === 0 && (
        <p className="empty">No matches yet. Describe what you are looking for under Criteria, then press Check channels now.</p>
      )}
      <ul className="match-list">{data?.items.map((m) => <MatchRow key={m.id} m={m} />)}</ul>
    </section>
  );
}
