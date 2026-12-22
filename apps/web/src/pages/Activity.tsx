import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { DiscoveryStatus } from './DiscoveryStatus';

const KIND: Record<string, string> = { COLLECT: 'Read sources', EXTRACT: 'Read posts', MATCH: 'Scored jobs', DIGEST: 'Sent digest' };

function summary(kind: string, counts: unknown): string {
  const c = (counts ?? {}) as Record<string, unknown>;
  if (kind === 'COLLECT' && Array.isArray(c.sources)) {
    const s = c.sources as { newPosts: number; error?: string }[];
    const failed = s.filter((x) => x.error).length;
    return `${s.reduce((n, x) => n + x.newPosts, 0)} new posts${failed ? `, ${failed} source(s) with problems` : ''}`;
  }
  if (kind === 'EXTRACT') return `${c.byPattern ?? 0} by rules, ${c.byAi ?? 0} by AI, ${c.pendingAi ?? 0} waiting for AI, ${c.unparsed ?? 0} unreadable`;
  if (kind === 'MATCH') {
    // Runs recorded before criteria sets called the jobs left "pending".
    const users = Object.values(c) as { scored?: number; rejected?: number; remaining?: number; pending?: number }[];
    const sum = (get: (u: (typeof users)[number]) => number | undefined) => users.reduce((n, u) => n + (get(u) ?? 0), 0);
    return `${sum((u) => u.scored)} scored, ${sum((u) => u.rejected)} hidden by filters, ${sum((u) => u.remaining ?? u.pending)} waiting for AI`;
  }
  return '';
}

/** Collapsed by default: recent runs, AI use today and posts not read yet. Only for when something looks wrong. */
export function Activity() {
  const runs = useQuery({ queryKey: ['runs'], queryFn: api.runs, refetchInterval: query => query.state.data?.running ? 2000 : 15000 });
  const unparsed = useQuery({ queryKey: ['unparsed'], queryFn: api.unparsed });
  const ai = runs.data?.aiCallsToday ?? {};
  const waiting = unparsed.data?.items.length ?? 0;

  return (
    <details className="card activity">
      <summary>
        <span className="card-title">Activity</span>
        <span className="muted small">
          AI calls today: Gemini {ai.gemini ?? 0}, local {ai.ollama ?? 0}
          {waiting > 0 && ` · ${waiting} post${waiting === 1 ? '' : 's'} not read yet`}
        </span>
      </summary>
      <DiscoveryStatus runs={runs.data} />
      <ul className="runs">
        {runs.data?.items.map((r) => (
          <li key={r.id}>
            <span className="run-time">{new Date(r.startedAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}</span>
            <span>{KIND[r.kind] ?? r.kind}</span>
            <span className="muted">{r.errors.length ? <span className="error">{r.errors.join('; ')}</span> : [summary(r.kind, r.counts), r.note].filter(Boolean).join(' · ')}</span>
          </li>
        ))}
        {runs.data?.items.length === 0 && <li className="muted">Nothing has run yet.</li>}
      </ul>
      {waiting > 0 && (
        <>
          <h4>Posts not read yet</h4>
          <ul className="unparsed">
            {unparsed.data?.items.map((p) => (
              <li key={p.id}>
                <p>
                  <a href={p.postUrl} target="_blank" rel="noreferrer">{p.label ?? `@${p.channel}`}</a>{' '}
                  <span className="muted">{p.state === 'PENDING_AI' ? 'waiting for AI' : `could not be read: ${p.note ?? ''}`}</span>
                </p>
                <p className="post-text">{p.text}</p>
              </li>
            ))}
          </ul>
        </>
      )}
    </details>
  );
}
