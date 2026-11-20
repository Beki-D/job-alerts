import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** When channels were last checked, when they will be next, and a button to check now. */
export function RefreshBar() {
  const qc = useQueryClient();
  const runs = useQuery({ queryKey: ['runs'], queryFn: api.runs, refetchInterval: (q) => (q.state.data?.running ? 3_000 : 60_000) });
  const refresh = useMutation({
    mutationFn: api.refresh,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['runs'] });
      setTimeout(() => void qc.invalidateQueries({ queryKey: ['matches'] }), 5_000);
    },
  });
  const last = runs.data?.items.find((r) => r.kind === 'COLLECT' && r.finishedAt);
  const running = runs.data?.running || refresh.isPending;

  return (
    <div className="refresh-bar">
      <p className="muted">
        {running ? 'Checking channels…' : last ? `Last checked at ${time(last.finishedAt!)}.` : 'Channels have not been checked yet.'}
        {runs.data?.nextCollectAt && !running && ` Next check at ${time(runs.data.nextCollectAt)}.`}
      </p>
      <button type="button" className="primary" onClick={() => refresh.mutate()} disabled={running}>
        Check channels now
      </button>
    </div>
  );
}
