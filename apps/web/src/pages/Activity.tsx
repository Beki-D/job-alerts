import { useQuery } from '@tanstack/react-query';
import { api } from '../api';

const KIND: Record<string, string> = { COLLECT: 'Read channels', EXTRACT: 'Read posts', MATCH: 'Scored jobs', DIGEST: 'Sent digest' };

function summary(kind: string, counts: unknown): string {
  const c = (counts ?? {}) as Record<string, unknown>;
  if (kind === 'COLLECT' && Array.isArray(c.sources)) {
    const s = c.sources as { newPosts: number; error?: string }[];
    const failed = s.filter((x) => x.error).length;
    return `${s.reduce((n, x) => n + x.newPosts, 0)} new posts${failed ? `, ${failed} channel(s) failed` : ''}`;
  }
  if (kind === 'EXTRACT') return `${c.byPattern ?? 0} read by rules, ${c.byAi ?? 0} by AI, ${c.pendingAi ?? 0} waiting for AI, ${c.unparsed ?? 0} unreadable`;
  if (kind === 'MATCH') {
    const users = Object.values(c) as { scored?: number; rejected?: number; pending?: number }[];
    const sum = (k: 'scored' | 'rejected' | 'pending') => users.reduce((n, u) => n + (u[k] ?? 0), 0);
    return `${sum('scored')} scored, ${sum('rejected')} hidden by rules, ${sum('pending')} waiting for AI`;
  }
  return '';
}

/** What the app did recently, AI use today, and posts it could not read. */
export function Activity() {
  const runs = useQuery({ queryKey: ['runs'], queryFn: api.runs });
  const unparsed = useQuery({ queryKey: ['unparsed'], queryFn: api.unparsed });
  const ai = runs.data?.aiCallsToday ?? {};

  return (
    <section>
      <h2 className="page-title">Activity</h2>
      <p className="muted">AI calls today: Gemini {ai.gemini ?? 0}, local model {ai.ollama ?? 0}.</p>
      <ul className="runs">
        {runs.data?.items.map((r) => (
          <li key={r.id}>
            <span className="run-time">{new Date(r.startedAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}</span>
            <span>{KIND[r.kind] ?? r.kind}</span>
            <span className="muted">{r.errors.length ? <span className="error">{r.errors.join('; ')}</span> : summary(r.kind, r.counts)}</span>
          </li>
        ))}
      </ul>
      <h3>Posts not read yet</h3>
      {unparsed.data?.items.length === 0 && <p className="muted">Every collected post has been read.</p>}
      <ul className="unparsed">
        {unparsed.data?.items.map((p) => (
          <li key={p.id}>
            <p>
              <a href={p.postUrl} target="_blank" rel="noreferrer">@{p.channel}</a>{' '}
              <span className="muted">{p.state === 'PENDING_AI' ? 'waiting for AI' : `could not be read: ${p.note ?? ''}`}</span>
            </p>
            <p className="post-text">{p.text}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
