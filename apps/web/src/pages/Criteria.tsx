import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { api, type CriteriaInput, type CriteriaSet, type Rules } from '../api';

/** Comma list: trimmed, empties dropped, duplicates (ignoring case) removed. */
const list = (s: string) => {
  const seen = new Set<string>();
  return s.split(',').map((x) => x.trim()).filter((x) => {
    const key = x.toLowerCase();
    if (!x || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

type FloorPeriod = 'hour' | 'day' | 'month' | 'year';

interface Form {
  name: string;
  description: string;
  floorAmount: string;
  floorCurrency: string;
  floorPeriod: FloorPeriod;
  employmentTypes: string;
  workArrangements: string;
  locations: string;
  excludeWords: string;
  salaryNotStated: 'keep' | 'hide';
  titleKeywords: string;
  abroadRemote: boolean;
  homeCountry: string;
  localPlaces: string;
  ignoreSalary: boolean;
  /** The rules as loaded, so a save keeps fields this page does not show. */
  loaded: Rules;
}

function toForm(c: CriteriaSet): Form {
  return {
    name: c.name,
    description: c.description,
    floorAmount: c.rules.salaryFloor ? String(c.rules.salaryFloor.amount) : '',
    floorCurrency: c.rules.salaryFloor?.currency ?? 'ETB',
    floorPeriod: c.rules.salaryFloor?.period ?? 'month',
    employmentTypes: (c.rules.employmentTypes ?? []).join(', '),
    workArrangements: (c.rules.workArrangements ?? []).join(', '),
    locations: (c.rules.locations ?? []).join(', '),
    excludeWords: (c.rules.excludeWords ?? []).join(', '),
    salaryNotStated: c.rules.salaryNotStated ?? 'keep',
    titleKeywords: (c.rules.titleKeywords ?? []).join(', '),
    abroadRemote: !!c.rules.remoteOutsideCountry,
    homeCountry: c.rules.remoteOutsideCountry?.countryCode ?? 'ET',
    localPlaces: (c.rules.remoteOutsideCountry?.localLocations ?? []).join(', '),
    ignoreSalary: c.rules.ignoreSalary === true,
    loaded: c.rules,
  };
}

function toCriteria(f: Form): CriteriaInput {
  // Start from the loaded rules so fields this page does not show survive a save, then set what is edited.
  const rules: Rules = { ...f.loaded, salaryNotStated: f.salaryNotStated };
  if (Number(f.floorAmount) > 0) rules.salaryFloor = { amount: Number(f.floorAmount), currency: f.floorCurrency || 'ETB', period: f.floorPeriod };
  else delete rules.salaryFloor;
  for (const [key, value] of [['employmentTypes', f.employmentTypes], ['workArrangements', f.workArrangements], ['locations', f.locations], ['excludeWords', f.excludeWords], ['titleKeywords', f.titleKeywords]] as const) {
    const items = list(value);
    if (items.length) rules[key] = items;
    else delete rules[key];
  }
  if (f.abroadRemote) {
    const places = list(f.localPlaces);
    rules.remoteOutsideCountry = { ...f.loaded.remoteOutsideCountry, countryCode: f.homeCountry };
    if (places.length) rules.remoteOutsideCountry.localLocations = places;
    else delete rules.remoteOutsideCountry.localLocations;
  } else {
    delete rules.remoteOutsideCountry;
  }
  if (f.ignoreSalary) rules.ignoreSalary = true;
  else delete rules.ignoreSalary;
  return { description: f.description, rules };
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function useRefreshAfterChange() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ['criteria-sets'] });
    void qc.invalidateQueries({ queryKey: ['sources'] });
    void qc.invalidateQueries({ queryKey: ['counts'] });
    void qc.invalidateQueries({ queryKey: ['matches'] });
    // Scoring runs in the background; look again once it has had time to work.
    setTimeout(() => {
      void qc.invalidateQueries({ queryKey: ['matches'] });
      void qc.invalidateQueries({ queryKey: ['counts'] });
    }, 5_000);
  };
}

/* ---------- The list of sets ---------- */

function SetList({ sets, selected, onSelect }: { sets: CriteriaSet[]; selected: string; onSelect: (id: string) => void }) {
  const refresh = useRefreshAfterChange();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const reorder = useMutation({ mutationFn: api.reorderSets, onSuccess: refresh });
  const create = useMutation({
    mutationFn: () => api.createSet({ name }),
    onSuccess: (set) => {
      setName('');
      setAdding(false);
      refresh();
      onSelect(set.id);
    },
  });
  const move = (index: number, by: -1 | 1) => {
    const ids = sets.map((s) => s.id);
    [ids[index], ids[index + by]] = [ids[index + by]!, ids[index]!];
    reorder.mutate(ids);
  };

  return (
    <div className="card">
      <div className="card-head">
        <h3 className="card-title">Criteria sets</h3>
        {!adding && <button type="button" className="small" onClick={() => setAdding(true)}>New set</button>}
      </div>
      <p className="muted small">
        Each source belongs to one set, and its jobs are scored only by that set. When the same job appears in sources of several sets, the set higher in this list scores it, so moving a set can change which criteria score such a job.
      </p>
      <ul className="set-list">
        {sets.map((s, i) => (
          <li key={s.id} className={s.id === selected ? 'set-row set-on' : 'set-row'}>
            <button type="button" className="set-pick" aria-pressed={s.id === selected} onClick={() => onSelect(s.id)}>
              <span className="set-name">{s.name}</span>
              <span className="muted small">{plural(s.sources, 'source')}</span>
            </button>
            {sets.length > 1 && (
              <span className="set-move">
                <button type="button" className="quiet small" aria-label={`Move ${s.name} up`} disabled={i === 0 || reorder.isPending} onClick={() => move(i, -1)}>↑</button>
                <button type="button" className="quiet small" aria-label={`Move ${s.name} down`} disabled={i === sets.length - 1 || reorder.isPending} onClick={() => move(i, 1)}>↓</button>
              </span>
            )}
          </li>
        ))}
      </ul>
      {adding && (
        <form className="add-form" onSubmit={(e) => { e.preventDefault(); if (name.trim()) create.mutate(); }}>
          <label className="field grow">
            <span>Name of the new set</span>
            <input value={name} autoFocus placeholder="e.g. Remote developer jobs" onChange={(e) => { create.reset(); setName(e.target.value); }} />
          </label>
          <div className="btn-row">
            <button type="submit" className="primary" disabled={create.isPending || !name.trim()}>Create</button>
            <button type="button" className="quiet" onClick={() => { setAdding(false); setName(''); }}>Cancel</button>
          </div>
          {create.error && <p className="error full">{(create.error as Error).message}</p>}
        </form>
      )}
      {reorder.error && <p className="error">{(reorder.error as Error).message}</p>}
    </div>
  );
}

/* ---------- Editing one set ---------- */

function ArchiveSet({ set, others, onDone }: { set: CriteriaSet; others: CriteriaSet[]; onDone: () => void }) {
  const refresh = useRefreshAfterChange();
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState(others[0]?.id ?? '');
  const archive = useMutation({
    mutationFn: () => api.archiveSet(set.id, target),
    onSuccess: () => {
      refresh();
      onDone();
    },
  });
  if (!others.length) return <p className="muted small">This is your only set, so it cannot be archived.</p>;
  if (!open) return <button type="button" className="danger small" onClick={() => setOpen(true)}>Archive set…</button>;
  return (
    <div className="archive-box">
      <p className="small">
        Archiving keeps old scores (they stay labelled with this set) but stops using it. Its {plural(set.sources, 'source')} and open jobs move to:
      </p>
      <div className="btn-row">
        <select aria-label="Move sources to" value={target} onChange={(e) => setTarget(e.target.value)}>
          {others.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
        <button type="button" className="danger small" disabled={archive.isPending || !target} onClick={() => archive.mutate()}>Archive {set.name}</button>
        <button type="button" className="quiet small" onClick={() => setOpen(false)}>Cancel</button>
      </div>
      {archive.error && <p className="error">{(archive.error as Error).message}</p>}
    </div>
  );
}

const sameForm = (a: Form, b: Form) => a.name === b.name && JSON.stringify(toCriteria(a)) === JSON.stringify(toCriteria(b));

function SetEditor({ set, others, onArchived }: { set: CriteriaSet; others: CriteriaSet[]; onArchived: () => void }) {
  const refresh = useRefreshAfterChange();
  const [form, setForm] = useState<Form>(() => toForm(set));
  // The set the form was built from, and the criteria version a save may replace.
  const [base, setBase] = useState(set);
  const [expected, setExpected] = useState(set.version);
  // The set changed elsewhere (e.g. chat applied a proposal): show it unless the user has unsaved edits.
  // With edits, the old version is kept, so the save is refused (409) instead of overwriting the other change.
  if (set !== base) {
    if (sameForm(form, toForm(base)) || sameForm(form, toForm(set))) {
      setForm(toForm(set));
      setExpected(set.version);
    }
    setBase(set);
  }
  const sources = useQuery({ queryKey: ['sources'], queryFn: api.sources });
  const save = useMutation({
    mutationFn: () => api.updateSet(set.id, { name: form.name, ...toCriteria(form), expectedVersion: expected }),
    onSuccess: (saved) => {
      setExpected(saved.version);
      refresh();
    },
  });
  const preview = useMutation({ mutationFn: () => api.previewSet(set.id, toCriteria(form)) });
  const mine = sources.data?.items.filter((s) => s.criteriaSetId === set.id) ?? [];

  const change = (patch: Partial<Form>) => {
    save.reset();
    setForm({ ...form, ...patch });
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };

  return (
    <>
      <form className="stack" onSubmit={submit}>
        <div className="card">
          <label className="field">
            <span>Set name</span>
            <input value={form.name} maxLength={60} onChange={(e) => change({ name: e.target.value })} />
          </label>
          <label className="field">
            <span>What are you looking for?</span>
            <small>In your own words: roles, skills, seniority, industries, and what you want to avoid. Jobs from this set’s sources are scored 0–100 against it.</small>
            <textarea rows={6} value={form.description} placeholder="e.g. Junior to mid backend developer (Node.js, PostgreSQL), remote or Addis Ababa, no sales roles." onChange={(e) => change({ description: e.target.value })} />
          </label>
        </div>

        <div className="card">
          <h3 className="card-title">Filters <span className="muted small">optional</span></h3>
          <p className="muted small">A job that does not mention something always passes that filter.</p>
          <div className="grid-2">
            <label className="field">
              <span>Employment types</span>
              <input placeholder="Full-time, Contract" value={form.employmentTypes} onChange={(e) => change({ employmentTypes: e.target.value })} />
            </label>
            <label className="field">
              <span>Work arrangements</span>
              <input placeholder="Remote, Hybrid" value={form.workArrangements} onChange={(e) => change({ workArrangements: e.target.value })} />
            </label>
            <label className="field">
              <span>Locations</span>
              <input placeholder="Addis Ababa" value={form.locations} onChange={(e) => change({ locations: e.target.value })} />
              <small>Remote jobs always pass.</small>
            </label>
            <label className="field">
              <span>Words that rule a job out</span>
              <input placeholder="sales, cashier" value={form.excludeWords} onChange={(e) => change({ excludeWords: e.target.value })} />
            </label>
          </div>
          <label className="field">
            <span>Job titles must include</span>
            <input placeholder="developer, engineer" value={form.titleKeywords} onChange={(e) => change({ titleKeywords: e.target.value })} />
            <small>Leave empty to consider every title. Jobs whose title has none of these words are hidden before scoring.</small>
          </label>
          <label className="check">
            <input type="checkbox" checked={form.abroadRemote} onChange={(e) => change({ abroadRemote: e.target.checked })} />
            Work abroad must be remote
          </label>
          {form.abroadRemote && (
            <div className="grid-2">
              <label className="field">
                <span>Home country code</span>
                <input value={form.homeCountry} maxLength={2} placeholder="ET" onChange={(e) => change({ homeCountry: e.target.value.replace(/[^a-z]/gi, '').toUpperCase() })} />
                <small>Two letters. On-site and hybrid jobs are fine here.</small>
              </label>
              <label className="field">
                <span>Local places</span>
                <input placeholder="Addis Ababa" value={form.localPlaces} onChange={(e) => change({ localPlaces: e.target.value })} />
                <small>Jobs in another country must be remote.</small>
              </label>
            </div>
          )}
          <label className="check">
            <input type="checkbox" checked={form.ignoreSalary} onChange={(e) => change({ ignoreSalary: e.target.checked })} />
            Ignore salary
          </label>
          {form.ignoreSalary && <p className="muted small">Salary is shown but never hides or lowers a job.</p>}
          <div className="row">
            <label className="field grow">
              <span>Lowest salary</span>
              <input inputMode="numeric" placeholder="none" disabled={form.ignoreSalary} value={form.floorAmount} onChange={(e) => change({ floorAmount: e.target.value.replace(/[^\d]/g, '') })} />
            </label>
            <label className="field tiny">
              <span>Currency</span>
              <input value={form.floorCurrency} maxLength={3} disabled={form.ignoreSalary} onChange={(e) => change({ floorCurrency: e.target.value.toUpperCase() })} />
            </label>
            <label className="field tiny">
              <span>Per</span>
              <select value={form.floorPeriod} disabled={form.ignoreSalary} onChange={(e) => change({ floorPeriod: e.target.value as FloorPeriod })}>
                <option value="hour">hour</option>
                <option value="day">day</option>
                <option value="month">month</option>
                <option value="year">year</option>
              </select>
            </label>
          </div>
          <label className="check">
            <input type="checkbox" checked={form.salaryNotStated === 'hide'} disabled={form.ignoreSalary} onChange={(e) => change({ salaryNotStated: e.target.checked ? 'hide' : 'keep' })} />
            Hide jobs that do not state a salary (most posts do not)
          </label>
        </div>

        <div className="actions sticky-actions">
          <button type="submit" className="primary" disabled={save.isPending || !form.name.trim() || (form.abroadRemote && form.homeCountry.length !== 2)}>Save {form.name.trim() || 'set'}</button>
          <button type="button" onClick={() => preview.mutate()} disabled={preview.isPending}>Preview on this set’s jobs</button>
          {save.isSuccess && <span className="ok">Saved. This set’s open jobs are being scored again.</span>}
          {save.error && <span className="error">{(save.error as Error).message}</span>}
        </div>
      </form>

      {preview.isPending && <p className="muted">Scoring this set’s newest jobs…</p>}
      {preview.error && <p className="error">{(preview.error as Error).message}</p>}
      {preview.data && (
        <div className="card">
          <h3 className="card-title">Preview: the newest jobs from this set’s sources</h3>
          {preview.data.items.length === 0 ? (
            <p className="muted">{preview.data.reason ?? 'No jobs to preview.'}</p>
          ) : (
            <ul className="preview">
              {preview.data.items.map((p) => (
                <li key={p.jobId}>
                  <span className={p.score >= 75 ? 'score-chip score-high' : p.score >= 50 ? 'score-chip score-mid' : 'score-chip score-weak'}>{p.score}</span>
                  <span>
                    {p.title}
                    {p.company ? <span className="muted">, {p.company}</span> : ''}
                    {p.rejectedBy && <em className="reason-concern"> hidden by filter: {p.rejectedBy.replace(/_/g, ' ')}</em>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="card">
        <h3 className="card-title">Sources in this set <span className="muted small">{mine.length}</span></h3>
        {mine.length === 0 ? (
          <p className="muted small">No sources yet. Choose this set for a source under <a href="#sources">Sources</a>.</p>
        ) : (
          <p className="small">
            {mine.map((s) => s.label).join(', ')} · <a href="#sources">change under Sources</a>
          </p>
        )}
        <ArchiveSet set={set} others={others} onDone={onArchived} />
      </div>
    </>
  );
}

/* ---------- Page ---------- */

/** What the person wants, per criteria set: their own words for the AI plus optional filters applied without AI. */
export function Criteria() {
  const all = useQuery({ queryKey: ['criteria-sets', 'all'], queryFn: () => api.criteriaSets(true) });
  const [picked, setPicked] = useState<string | null>(null);

  if (!all.data) return <p className="muted">{all.error ? `Could not load preferences: ${(all.error as Error).message}` : 'Loading…'}</p>;
  const active = all.data.items.filter((s) => !s.archived);
  const archived = all.data.items.filter((s) => s.archived);
  const selected = active.find((s) => s.id === picked) ?? active[0]!;

  return (
    <section className="narrow stack">
      <header className="page-head">
        <h2>Criteria sets</h2>
        <p className="muted">Every job is scored 0–100 against the criteria set of the source it came from. Filters hide jobs without asking the AI.</p>
      </header>

      <SetList sets={active} selected={selected.id} onSelect={setPicked} />
      {/* Keyed by set: switching sets starts the form from that set. */}
      <SetEditor key={selected.id} set={selected} others={active.filter((s) => s.id !== selected.id)} onArchived={() => setPicked(null)} />

      {archived.length > 0 && (
        <details className="card">
          <summary className="card-title">Archived sets <span className="muted small">{archived.length}</span></summary>
          <p className="muted small">No longer used. Old scores keep their names so you can tell where they came from.</p>
          <ul className="archived-list small">
            {archived.map((s) => <li key={s.id}>{s.name} <span className="muted">· version {s.version}</span></li>)}
          </ul>
        </details>
      )}
    </section>
  );
}
