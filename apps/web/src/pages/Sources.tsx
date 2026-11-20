import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { api } from '../api';

function TelegramPanel() {
  const { data } = useQuery({ queryKey: ['telegram'], queryFn: api.telegram, refetchInterval: (q) => (q.state.data?.linked ? false : 10_000) });
  if (!data) return null;
  return (
    <div className="panel">
      <h3>Daily digest on Telegram</h3>
      {!data.botUsername ? (
        <p className="muted">No bot is set up. Create one with BotFather in Telegram, put its token in TELEGRAM_BOT_TOKEN in .env, and restart the app.</p>
      ) : data.linked ? (
        <p>Linked. Your best new matches arrive every morning from <a href={`https://t.me/${data.botUsername}`} target="_blank" rel="noreferrer">@{data.botUsername}</a>.</p>
      ) : (
        <p>
          Open <a href={`https://t.me/${data.botUsername}`} target="_blank" rel="noreferrer">@{data.botUsername}</a> and send{' '}
          <code>/start {data.linkCode}</code>
        </p>
      )}
    </div>
  );
}

export function Sources() {
  const qc = useQueryClient();
  const { data, error } = useQuery({ queryKey: ['sources'], queryFn: api.sources });
  const [handle, setHandle] = useState('');
  const add = useMutation({
    mutationFn: () => api.addSource(handle),
    onSuccess: () => {
      setHandle('');
      void qc.invalidateQueries({ queryKey: ['sources'] });
    },
  });
  const toggle = useMutation({
    mutationFn: (s: { id: string; enabled: boolean }) => api.updateSource(s.id, { enabled: s.enabled }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['sources'] }),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (handle.trim()) add.mutate();
  };

  return (
    <section>
      <h2 className="page-title">Channels</h2>
      <p className="muted">Public Telegram channels the app reads. Nothing is posted and no Telegram account is needed.</p>
      {error && <p className="error">Could not load channels: {(error as Error).message}</p>}
      <ul className="sources">
        {data?.items.map((s) => (
          <li key={s.id} className={s.enabled ? '' : 'off'}>
            <div>
              <a href={`https://t.me/s/${s.handle}`} target="_blank" rel="noreferrer">{s.label}</a>
              <span className="muted"> @{s.handle}, {s.posts} {s.posts === 1 ? 'post' : 'posts'} read</span>
              {s.lastError && <p className="error">Last check failed: {s.lastError}</p>}
            </div>
            <label className="check">
              <input type="checkbox" checked={s.enabled} onChange={(e) => toggle.mutate({ id: s.id, enabled: e.target.checked })} />
              Read
            </label>
          </li>
        ))}
      </ul>
      <form className="add-source" onSubmit={submit}>
        <label className="field">
          <span>Channel username or t.me link</span>
          <input value={handle} placeholder="https://t.me/channel_name" onChange={(e) => setHandle(e.target.value)} />
        </label>
        <button type="submit" disabled={add.isPending}>Add channel</button>
        {add.error && <p className="error">{(add.error as Error).message}</p>}
      </form>
      <TelegramPanel />
    </section>
  );
}
