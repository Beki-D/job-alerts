import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { api } from '../api';
import { Icon } from '../Icon';
import { discoveryStatusText } from './DiscoveryStatus';

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** At the bottom of the sidebar: when sources were last checked, the next check, and a button to check now. */
export function RefreshBar() {
  const qc = useQueryClient();
  const runs = useQuery({ queryKey: ['runs'], queryFn: api.runs, refetchInterval: (q) => (q.state.data?.running ? 3_000 : 60_000) });
  const refresh = useMutation({ mutationFn: api.refresh, onSuccess: () => void qc.invalidateQueries({ queryKey: ['runs'] }) });
  const finished = runs.data?.items.find(r => r.finishedAt && ['COLLECT', 'EXTRACT', 'MATCH'].includes(r.kind))?.finishedAt;
  const isRunning = runs.data?.running;
  useEffect(() => {
    if (!finished || isRunning) return;
    for (const key of ['matches', 'counts', 'sources', 'source-jobs', 'unparsed']) {
      void qc.invalidateQueries({ queryKey: [key] });
    }
  }, [finished, isRunning, qc]);
  const last = runs.data?.items.find((r) => r.kind === 'COLLECT' && r.finishedAt);
  const running = runs.data?.running || refresh.isPending;
  const status = discoveryStatusText(runs.data) ?? (running
    ? 'Checking sources…'
    : last
      ? `Checked ${time(last.finishedAt!)}${runs.data?.nextCollectAt ? ` · next ${time(runs.data.nextCollectAt)}` : ''}`
      : 'Not checked yet');

  return (
    <div className="refresh">
      <span className="refresh-status" aria-live="polite">
        {running ? <span className="spinner" aria-hidden="true" /> : <span className="live-dot" aria-hidden="true" />}
        {status}
      </span>
      <button type="button" className="primary" onClick={() => refresh.mutate()} disabled={running}>
        <Icon name="refresh" size={16} />
        Check now
      </button>
    </div>
  );
}
