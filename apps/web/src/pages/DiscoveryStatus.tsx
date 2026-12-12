import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, type RunsInfo } from '../api';

const STAGE = { COLLECT: 'Checking sources', EXTRACT: 'Reading posts', MATCH: 'Scoring matches' } as const;

export function discoveryStatusText(runs: RunsInfo | undefined) {
  const run = runs?.discovery;
  if (runs?.running) return run?.status === 'stopping' ? 'Stopping after current work' : STAGE[run?.stage ?? 'COLLECT'];
  if (run?.status === 'cancelled') return 'Discovery paused';
  if (run?.status === 'interrupted') return 'Discovery interrupted';
  if (run?.status === 'failed') return 'Discovery finished with an error';
  return null;
}

export function DiscoveryStatus({ runs }: { runs?: RunsInfo }) {
  const qc = useQueryClient();
  const cancel = useMutation({ mutationFn: api.cancelRun, onSettled: () => void qc.invalidateQueries({ queryKey: ['runs'] }) });
  const resume = useMutation({ mutationFn: api.resumeRun, onSettled: () => void qc.invalidateQueries({ queryKey: ['runs'] }) });
  const run = runs?.discovery;
  if (!run && !runs?.running) return null;
  const status = discoveryStatusText(runs) ?? 'Discovery finished';
  const progress = run?.progress;
  const sources = run?.sources ?? [];
  const issues = sources.filter(source => source.error || source.gap).length;
  const completed = run?.stage === 'COLLECT' && progress?.totalSources !== undefined
    ? `${Math.min(sources.length, progress.totalSources)} of ${progress.totalSources} sources checked`
    : sources.length ? `${sources.length} ${sources.length === 1 ? 'source' : 'sources'} checked` : '';
  const detail = progress?.source?.label ?? (run?.stage === 'EXTRACT' && progress?.posts != null ? `${progress.posts} posts read this session`
    : run?.stage === 'MATCH' && progress?.scoredUsers != null ? `${progress.scoredUsers} of ${progress.totalUsers} profiles scored` : '');
  const error = cancel.error ?? resume.error;
  return <section className="discovery-card" aria-label="Discovery progress">
    <div className="discovery-head">
      <div aria-live="polite"><strong>{status}</strong>{runs?.running && detail && <div className="muted small">{detail}</div>}</div>
      {runs?.running ? run && <button type="button" onClick={() => cancel.mutate(run.id)} disabled={cancel.isPending || run.status !== 'running'}>Cancel run</button>
        : run && ['cancelled', 'interrupted'].includes(run.status) && <button type="button" onClick={() => resume.mutate(run.id)} disabled={resume.isPending}>Resume saved work</button>}
    </div>
    {error && <p className="error small" role="alert">{error.message}</p>}
    {sources.length > 0 && <details className="discovery-results">
      <summary>{completed}{issues > 0 && ` · ${issues} ${issues === 1 ? 'needs' : 'need'} attention`}</summary>
      <ul>{sources.map(source => <li key={source.id}><strong>{source.label}</strong><span>{source.error ? 'Check failed' : `${source.newPosts} new`}{source.gap ? ' · Coverage gap' : ''}</span></li>)}</ul>
    </details>}
    {issues > 0 && <p className="discovery-issues"><a href="#sources">Review source errors and coverage gaps</a></p>}
  </section>;
}
