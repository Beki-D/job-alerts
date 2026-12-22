import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { api, type CriteriaSet, type SiteCheck, type Source, type SourcePatch } from '../api';

const ago = (iso: string | null) => {
  if (!iso) return 'not checked yet';
  const min = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (min < 1) return 'checked just now';
  if (min < 60) return `checked ${min} min ago`;
  const h = Math.round(min / 60);
  return h < 48 ? `checked ${h} h ago` : `checked ${Math.round(h / 24)} days ago`;
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function useInvalidateSources() {
  const qc = useQueryClient();
  return () => void qc.invalidateQueries({ queryKey: ['sources'] });
}

/** The active criteria sets, in order. */
function useSets(): CriteriaSet[] {
  return useQuery({ queryKey: ['criteria-sets', 'active'], queryFn: () => api.criteriaSets() }).data?.items ?? [];
}

/** Which criteria set scores a source's jobs. Only shown when there is more than one set. */
function SetSelect({ sets, value, onChange, label, disabled }: { sets: CriteriaSet[]; value: string; onChange: (id: string) => void; label: string; disabled?: boolean }) {
  if (sets.length < 2) return null;
  return (
    <select className="set-select" aria-label={label} title="Criteria set that scores this source’s jobs" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      {sets.map((set) => <option key={set.id} value={set.id}>{set.name}</option>)}
    </select>
  );
}

/** The set chosen in an add form: the first set until the person picks another. */
function useSetChoice(sets: CriteriaSet[]) {
  const [picked, setPicked] = useState('');
  const value = sets.some((s) => s.id === picked) ? picked : (sets[0]?.id ?? '');
  return [value, setPicked] as const;
}

/* ---------- Adding ---------- */

function AddChannel() {
  const refresh = useInvalidateSources();
  const sets = useSets();
  const [setId, setSetId] = useSetChoice(sets);
  const [handle, setHandle] = useState('');
  const add = useMutation({
    mutationFn: () => api.addSource({ type: 'telegram_channel', handle, ...(setId ? { criteriaSetId: setId } : {}) }),
    onSuccess: () => {
      setHandle('');
      refresh();
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (handle.trim()) add.mutate();
  };
  return (
    <form className="add-form" onSubmit={submit}>
      <label className="field grow">
        <span>Channel username or t.me link</span>
        <input value={handle} placeholder="https://t.me/channel_name" onChange={(e) => { add.reset(); setHandle(e.target.value); }} />
        <small>Public channels only. The name and job site are filled in for you.</small>
      </label>
      {sets.length > 1 && (
        <label className="field">
          <span>Criteria set</span>
          <SetSelect sets={sets} value={setId} onChange={setSetId} label="Criteria set for the new channel" />
        </label>
      )}
      <button type="submit" className="primary" disabled={add.isPending || !handle.trim()}>{add.isPending ? 'Checking…' : 'Add channel'}</button>
      {add.error && <p className="error full">{(add.error as Error).message}</p>}
      {add.isSuccess && <p className="ok full">Added {add.data.label}. Its posts are read on the next check.</p>}
    </form>
  );
}

function SiteCheckResult({ check }: { check: SiteCheck }) {
  const how = check.how === 'pattern' ? 'matching your pattern' : check.how === 'structured' ? 'from the page’s job data' : 'detected automatically';
  return (
    <div className={check.ok ? 'check-result' : 'check-result check-bad'}>
      {check.ok ? (
        <>
          <p>
            <strong>{check.title}</strong>: found {plural(check.total, 'job link')} ({how}).
          </p>
          {check.sample && (
            <p className="small">
              First job:{' '}
              <a href={check.sample.url} target="_blank" rel="noreferrer">{check.sample.title ?? check.sample.url}</a>
              {check.sample.company && `, ${check.sample.company}`}
              {check.sample.readBy && <span className="muted"> · read by {check.sample.readBy}</span>}
            </p>
          )}
          <details className="small">
            <summary>Show links found</summary>
            <ul className="link-list">
              {check.links.map((l) => <li key={l}><a href={l} target="_blank" rel="noreferrer">{l}</a></li>)}
            </ul>
          </details>
        </>
      ) : null}
      {check.message && <p className={check.ok ? 'warn small' : 'error small'}>{check.message}</p>}
    </div>
  );
}

function AddWebsite() {
  const refresh = useInvalidateSources();
  const sets = useSets();
  const [setId, setSetId] = useSetChoice(sets);
  const [url, setUrl] = useState('');
  const [pattern, setPattern] = useState('');
  const input = () => ({ type: 'website' as const, url, linkPattern: pattern.trim() || null, ...(setId ? { criteriaSetId: setId } : {}) });
  const test = useMutation({ mutationFn: () => api.testSource<SiteCheck>(input()) });
  const add = useMutation({
    mutationFn: () => api.addSource(input()),
    onSuccess: () => {
      setUrl('');
      setPattern('');
      test.reset();
      refresh();
    },
  });
  const change = (fn: () => void) => {
    add.reset();
    test.reset();
    fn();
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (url.trim()) add.mutate();
  };
  return (
    <form className="add-form" onSubmit={submit}>
      <label className="field grow">
        <span>Job listing page</span>
        <input value={url} placeholder="https://example.com/jobs" onChange={(e) => change(() => setUrl(e.target.value))} />
        <small>The page that lists the newest jobs. Each job’s own page is read; robots.txt is respected.</small>
      </label>
      <label className="field">
        <span>Job links contain <span className="muted">optional</span></span>
        <input value={pattern} placeholder="/job/" onChange={(e) => change(() => setPattern(e.target.value))} />
      </label>
      {sets.length > 1 && (
        <label className="field">
          <span>Criteria set</span>
          <SetSelect sets={sets} value={setId} onChange={setSetId} label="Criteria set for the new website" />
        </label>
      )}
      <div className="btn-row">
        <button type="button" onClick={() => test.mutate()} disabled={test.isPending || !url.trim()}>{test.isPending ? 'Testing…' : 'Test'}</button>
        <button type="submit" className="primary" disabled={add.isPending || !url.trim()}>{add.isPending ? 'Checking…' : 'Add website'}</button>
      </div>
      {test.data && <div className="full"><SiteCheckResult check={test.data} /></div>}
      {test.error && <p className="error full">{(test.error as Error).message}</p>}
      {add.error && <p className="error full">{(add.error as Error).message}</p>}
      {add.isSuccess && <p className="ok full">Added {add.data.label}. Its jobs are read on the next check.</p>}
    </form>
  );
}

function AddSource() {
  const [kind, setKind] = useState<'telegram_channel' | 'website'>('telegram_channel');
  return (
    <div className="card">
      <div className="card-head">
        <h3 className="card-title">Add a source</h3>
        <div className="segmented" role="tablist" aria-label="Source type">
          <button type="button" role="tab" aria-selected={kind === 'telegram_channel'} className={kind === 'telegram_channel' ? 'seg seg-on' : 'seg'} onClick={() => setKind('telegram_channel')}>Telegram channel</button>
          <button type="button" role="tab" aria-selected={kind === 'website'} className={kind === 'website' ? 'seg seg-on' : 'seg'} onClick={() => setKind('website')}>Website</button>
        </div>
      </div>
      {kind === 'telegram_channel' ? <AddChannel /> : <AddWebsite />}
    </div>
  );
}

/* ---------- Listing and editing ---------- */

function SourceSettings({ s, onDone }: { s: Source; onDone: () => void }) {
  const refresh = useInvalidateSources();
  const [form, setForm] = useState({ label: s.label, jobHost: s.jobHost ?? '', titleFirstLine: s.titleFirstLine, companyAfterDivider: s.companyAfterDivider, linkPattern: s.linkPattern ?? '' });
  const website = s.type === 'website';
  const save = useMutation({
    mutationFn: () => {
      const patch: SourcePatch = website
        ? { label: form.label, linkPattern: form.linkPattern.trim() || null }
        : { label: form.label, jobHost: form.jobHost.trim() || null, titleFirstLine: form.titleFirstLine, companyAfterDivider: form.companyAfterDivider };
      return api.updateSource(s.id, patch);
    },
    onSuccess: () => {
      refresh();
      onDone();
    },
  });
  const remove = useMutation({ mutationFn: () => api.removeSource(s.id), onSuccess: refresh });
  const test = useMutation({ mutationFn: () => api.testSource<SiteCheck>({ type: 'website', url: s.handle, linkPattern: form.linkPattern.trim() || null }) });

  return (
    <form className="settings" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <label className="field">
        <span>Name</span>
        <input value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} />
      </label>
      {website ? (
        <>
          <label className="field">
            <span>Job links contain</span>
            <input value={form.linkPattern} placeholder="detected automatically" onChange={(e) => { test.reset(); setForm({ ...form, linkPattern: e.target.value }); }} />
            <small>Part of the address every job page shares, for example /job/. Leave empty to detect it.</small>
          </label>
          {test.data && <SiteCheckResult check={test.data} />}
          {test.error && <p className="error">{(test.error as Error).message}</p>}
        </>
      ) : (
        <>
          <label className="field">
            <span>Job site domain</span>
            <input value={form.jobHost} placeholder="example.com" onChange={(e) => setForm({ ...form, jobHost: e.target.value })} />
            <small>Links to this site are the job’s own page: used as the apply link, and read when a post is cut short.</small>
          </label>
          <label className="check">
            <input type="checkbox" checked={form.titleFirstLine} onChange={(e) => setForm({ ...form, titleFirstLine: e.target.checked })} />
            The first line of a post is the job title
          </label>
          <label className="check">
            <input type="checkbox" checked={form.companyAfterDivider} onChange={(e) => setForm({ ...form, companyAfterDivider: e.target.checked })} />
            The company name comes after a “_____” line
          </label>
        </>
      )}
      <div className="btn-row">
        <button type="submit" className="primary small" disabled={save.isPending || !form.label.trim()}>Save</button>
        {website && <button type="button" className="small" onClick={() => test.mutate()} disabled={test.isPending}>{test.isPending ? 'Testing…' : 'Test'}</button>}
        <button type="button" className="quiet small" onClick={onDone}>Cancel</button>
        <button
          type="button"
          className="danger small push"
          disabled={remove.isPending}
          onClick={() => {
            if (window.confirm(`Remove ${s.label} and jobs collected only from it? Bookmarks and application history are kept.`)) remove.mutate();
          }}
        >
          Remove
        </button>
      </div>
      {save.error && <p className="error">{(save.error as Error).message}</p>}
      {remove.error && <p className="error">{(remove.error as Error).message}</p>}
    </form>
  );
}

function SourceJobs({ id }: { id: string }) {
  const [offset, setOffset] = useState(0);
  const { data, error, isLoading } = useQuery({ queryKey: ['source-jobs', id, offset], queryFn: () => api.sourceJobs(id, offset) });
  return (
    <div className="settings">
      {isLoading && <p className="muted small">Loading jobs…</p>}
      {error && <p className="error small" role="alert">{error.message}</p>}
      {data?.items.length === 0 && <p className="muted small">No jobs collected from this source yet.</p>}
      <ul className="source-results">
        {data?.items.map(job => <li key={job.id}>
          <span>{job.link ? <a href={job.link} target="_blank" rel="noreferrer">{job.title}</a> : job.title}</span>
          <small>{[job.company, job.location, job.rejectedBy ?? (job.score === null ? 'Awaiting score' : `${job.score}% match`), job.availability === 'CLOSED' ? 'Closed' : null].filter(Boolean).join(' · ')}</small>
        </li>)}
      </ul>
      {!!data?.total && <a className="small" href={`#jobs/source/${id}`}>Browse new matches from this source</a>}
      {data && (offset > 0 || data.total > 20) && <div className="btn-row">
        <button type="button" disabled={!offset} onClick={() => setOffset(Math.max(0, offset - 20))}>Previous</button>
        <button type="button" disabled={offset + 20 >= data.total} onClick={() => setOffset(offset + 20)}>Next</button>
      </div>}
    </div>
  );
}

function SourceRow({ s, sets, running }: { s: Source; sets: CriteriaSet[]; running: boolean }) {
  const refresh = useInvalidateSources();
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [showJobs, setShowJobs] = useState(false);
  const check = useMutation({
    mutationFn: () => api.refreshSource(s.id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['runs'] }),
  });
  const toggle = useMutation({ mutationFn: (enabled: boolean) => api.updateSource(s.id, { enabled }), onSuccess: refresh });
  const assign = useMutation({
    mutationFn: (criteriaSetId: string) => api.updateSource(s.id, { criteriaSetId }),
    onSuccess: () => {
      refresh();
      for (const key of ['criteria-sets', 'matches', 'counts']) void qc.invalidateQueries({ queryKey: [key] });
    },
  });
  const website = s.type === 'website';
  const href = website ? s.handle : `https://t.me/s/${s.handle}`;
  const where = website ? new URL(s.handle).hostname.replace(/^www\./, '') : `@${s.handle}`;

  return (
    <li className={s.enabled ? 'source' : 'source source-off'}>
      <div className="source-row">
        <span className={website ? 'type-badge type-web' : 'type-badge type-tg'}>{website ? 'Web' : 'TG'}</span>
        <div className="source-main">
          <a className="source-name" href={href} target="_blank" rel="noreferrer">{s.label}</a>
          <span className="muted small">
            {where} · {plural(s.posts, website ? 'page' : 'post')} read · {ago(s.lastCheckedAt)}
          </span>
          {s.lastError && <span className="error small">Last check: {s.lastError}</span>}
          {s.coverageGapAfterId != null && <span className="error small">Some older posts may be missing. Retry this source to check the gap.</span>}
          {s.coveredSince && <span className="muted small">Coverage since {new Date(s.coveredSince).toLocaleDateString()}</span>}
          {check.error && <span className="error small" role="alert">{check.error.message}</span>}
          {assign.error && <span className="error small">{(assign.error as Error).message}</span>}
        </div>
        <SetSelect sets={sets} value={s.criteriaSetId} onChange={(id) => assign.mutate(id)} label={`Criteria set for ${s.label}`} disabled={assign.isPending} />
        <label className="switch" title={s.enabled ? 'On: read on every check' : 'Off: not read'}>
          <input type="checkbox" role="switch" aria-label={`Read ${s.label}`} checked={s.enabled} onChange={(e) => toggle.mutate(e.target.checked)} />
          <span aria-hidden="true" />
        </label>
        <button type="button" className="quiet small" aria-expanded={editing} onClick={() => setEditing(!editing)}>
          {editing ? 'Close' : 'Edit'}
        </button>
      </div>
      <div className="btn-row">
        <button type="button" className="quiet small" aria-expanded={showJobs} onClick={() => setShowJobs(!showJobs)}>{showJobs ? 'Hide jobs' : 'View jobs'}</button>
        <button type="button" className="quiet small" disabled={!s.enabled || running || check.isPending} onClick={() => check.mutate()}>
          {s.lastError || s.coverageGapAfterId != null ? 'Retry this source' : 'Check this source'}
        </button>
      </div>
      {showJobs && <SourceJobs id={s.id} />}
      {editing && <SourceSettings s={s} onDone={() => setEditing(false)} />}
    </li>
  );
}

/* ---------- Telegram digest bot ---------- */

export function BotPanel() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['telegram'], queryFn: api.telegram, refetchInterval: (q) => (q.state.data?.botUsername && !q.state.data.linked ? 10_000 : false) });
  const [token, setToken] = useState('');
  const [changing, setChanging] = useState(false);
  const done = (d: unknown) => {
    qc.setQueryData(['telegram'], d ?? undefined);
    void qc.invalidateQueries({ queryKey: ['telegram'] });
    setToken('');
    setChanging(false);
  };
  const connect = useMutation({ mutationFn: () => api.setBot(token), onSuccess: done });
  const disconnect = useMutation({ mutationFn: api.removeBot, onSuccess: () => done(undefined) });
  const due = useMutation({
    mutationFn: api.setDigestDue,
    onSuccess: next => qc.setQueryData(['telegram'], next),
  });
  if (!data) return null;
  const bot = data.botUsername;
  const botLink = bot ? <a href={`https://t.me/${bot}`} target="_blank" rel="noreferrer">@{bot}</a> : null;

  return (
    <div className="card">
      <div className="card-head">
        <h3 className="card-title">Daily digest bot</h3>
        {bot && <span className={data.linked ? 'pill pill-ok' : 'pill pill-warn'}>{data.linked ? 'Linked' : 'Not linked yet'}</span>}
      </div>
      <p className="muted small">Your own Telegram bot sends you the best new matches every morning. It never posts in job channels.</p>

      {bot && !changing && (
        <>
          {data.linked ? (
            <p>Linked. Your best new matches arrive every morning from {botLink}.</p>
          ) : (
            <p>
              Open {botLink} and send <code>/start {data.linkCode}</code>
            </p>
          )}
          <div className="btn-row">
            <button type="button" className="small" onClick={() => setChanging(true)}>Use another bot</button>
            {data.tokenSource === 'app' && (
              <button type="button" className="quiet small" onClick={() => disconnect.mutate()} disabled={disconnect.isPending}>Disconnect</button>
            )}
          </div>
        </>
      )}

      {(!bot || changing) && (
        <form className="add-form" onSubmit={(e) => { e.preventDefault(); if (token.trim()) connect.mutate(); }}>
          <ol className="steps small">
            <li>In Telegram, open <a href="https://t.me/BotFather" target="_blank" rel="noreferrer">@BotFather</a> and send <code>/newbot</code>.</li>
            <li>Paste the token it gives you here.</li>
          </ol>
          <label className="field grow">
            <span>Bot token</span>
            <input type="password" autoComplete="off" value={token} placeholder="123456789:AA…" onChange={(e) => { connect.reset(); setToken(e.target.value); }} />
          </label>
          <div className="btn-row">
            <button type="submit" className="primary" disabled={connect.isPending || !token.trim()}>{connect.isPending ? 'Checking…' : 'Connect bot'}</button>
            {changing && <button type="button" className="quiet" onClick={() => setChanging(false)}>Cancel</button>}
          </div>
          {connect.error && <p className="error full">{(connect.error as Error).message}</p>}
        </form>
      )}
      {data.botError && <p className="error small">{data.botError}</p>}
      {data.linked && <label className="check">
        <input type="checkbox" checked={data.includeDue === true} disabled={due.isPending} onChange={e => due.mutate(e.target.checked)} />
        Include follow-ups due and bookmarked deadlines in the next three days
      </label>}
      {due.error && <p className="error small" role="alert">{due.error.message}</p>}
    </div>
  );
}

/* ---------- Page ---------- */

type SourceTab = 'channels' | 'sites';

export function Sources() {
  const runs = useQuery({ queryKey: ['runs'], queryFn: api.runs });
  const { data, error } = useQuery({ queryKey: ['sources'], queryFn: api.sources });
  const sets = useSets();
  const [tab, setTab] = useState<SourceTab>('channels');
  const channels = data?.items.filter((s) => s.type === 'telegram_channel') ?? [];
  const sites = data?.items.filter((s) => s.type === 'website') ?? [];
  const tabs: { key: SourceTab; label: string; items: Source[]; empty: string }[] = [
    { key: 'channels', label: 'Telegram channels', items: channels, empty: 'No channels yet.' },
    { key: 'sites', label: 'Websites', items: sites, empty: 'No websites yet. Add a job board’s listing page above.' },
  ];
  const current = tabs.find((t) => t.key === tab)!;

  return (
    <section className="stack">
      <header className="page-head">
        <h2>Sources</h2>
        <p className="muted">Where new jobs come from. Public Telegram channel pages and job websites are read every few hours; nothing is posted and no login is needed.</p>
        {sets.length > 1 && <p className="muted small">The menu on each source picks the criteria set that scores its jobs. Sets are managed under <a href="#preferences">Criteria sets</a>.</p>}
      </header>

      <AddSource />

      {error && <p className="error">Could not load sources: {(error as Error).message}</p>}
      {data && (
        <section className="card source-tabs" aria-label="Your sources">
          <div className="segmented" role="tablist" aria-label="Source types">
            {tabs.map((t) => (
              <button key={t.key} type="button" role="tab" aria-selected={t.key === tab} className={t.key === tab ? 'seg seg-on' : 'seg'} onClick={() => setTab(t.key)}>
                {t.label}
                <span className="count">{t.items.length}</span>
              </button>
            ))}
          </div>
          <div role="tabpanel" aria-label={current.label}>
            {current.items.length === 0 ? <p className="muted">{current.empty}</p> : <ul className="sources">{current.items.map((s) => <SourceRow key={s.id} s={s} sets={sets} running={runs.data?.running === true} />)}</ul>}
          </div>
        </section>
      )}
    </section>
  );
}
