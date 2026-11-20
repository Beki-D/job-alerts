import { useMutation, useQuery } from '@tanstack/react-query';
import { type FormEvent, useEffect, useState } from 'react';
import { api, type Criteria as CriteriaT, type Rules } from '../api';

const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);

interface Form {
  description: string;
  floorAmount: string;
  floorCurrency: string;
  floorPeriod: 'month' | 'year';
  employmentTypes: string;
  workArrangements: string;
  locations: string;
  excludeWords: string;
  salaryNotStated: 'keep' | 'hide';
}

function toForm(c: CriteriaT): Form {
  return {
    description: c.description,
    floorAmount: c.rules.salaryFloor ? String(c.rules.salaryFloor.amount) : '',
    floorCurrency: c.rules.salaryFloor?.currency ?? 'ETB',
    floorPeriod: c.rules.salaryFloor?.period === 'year' ? 'year' : 'month',
    employmentTypes: (c.rules.employmentTypes ?? []).join(', '),
    workArrangements: (c.rules.workArrangements ?? []).join(', '),
    locations: (c.rules.locations ?? []).join(', '),
    excludeWords: (c.rules.excludeWords ?? []).join(', '),
    salaryNotStated: c.rules.salaryNotStated ?? 'keep',
  };
}

function toCriteria(f: Form): Omit<CriteriaT, 'version'> {
  const rules: Rules = { salaryNotStated: f.salaryNotStated };
  if (Number(f.floorAmount) > 0) rules.salaryFloor = { amount: Number(f.floorAmount), currency: f.floorCurrency || 'ETB', period: f.floorPeriod };
  for (const [key, value] of [['employmentTypes', f.employmentTypes], ['workArrangements', f.workArrangements], ['locations', f.locations], ['excludeWords', f.excludeWords]] as const) {
    if (list(value).length) rules[key] = list(value);
  }
  return { description: f.description, rules };
}

export function Criteria() {
  const current = useQuery({ queryKey: ['criteria'], queryFn: api.criteria });
  const [form, setForm] = useState<Form | null>(null);
  useEffect(() => {
    if (current.data && !form) setForm(toForm(current.data));
  }, [current.data, form]);
  const save = useMutation({ mutationFn: () => api.saveCriteria(toCriteria(form!)) });
  const preview = useMutation({ mutationFn: () => api.preview(toCriteria(form!)) });

  if (!form) return <p className="muted">{current.error ? `Could not load criteria: ${(current.error as Error).message}` : 'Loading…'}</p>;
  const set = (patch: Partial<Form>) => setForm({ ...form, ...patch });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };

  return (
    <section>
      <h2 className="page-title">Your criteria</h2>
      <form className="criteria" onSubmit={submit}>
        <label className="field">
          <span>What are you looking for?</span>
          <small>In your own words: roles, skills, seniority, industries, what you want to avoid. The AI scores every job against this.</small>
          <textarea rows={7} value={form.description} onChange={(e) => set({ description: e.target.value })} />
        </label>

        <fieldset>
          <legend>Hard rules</legend>
          <p className="muted">Jobs that break a rule are hidden without asking the AI. A job that does not mention something always passes.</p>
          <div className="row">
            <label className="field">
              <span>Lowest salary</span>
              <input inputMode="numeric" value={form.floorAmount} onChange={(e) => set({ floorAmount: e.target.value.replace(/[^\d]/g, '') })} />
            </label>
            <label className="field narrow">
              <span>Currency</span>
              <input value={form.floorCurrency} maxLength={3} onChange={(e) => set({ floorCurrency: e.target.value.toUpperCase() })} />
            </label>
            <label className="field narrow">
              <span>Per</span>
              <select value={form.floorPeriod} onChange={(e) => set({ floorPeriod: e.target.value as 'month' | 'year' })}>
                <option value="month">month</option>
                <option value="year">year</option>
              </select>
            </label>
          </div>
          <label className="check">
            <input type="checkbox" checked={form.salaryNotStated === 'hide'} onChange={(e) => set({ salaryNotStated: e.target.checked ? 'hide' : 'keep' })} />
            Hide jobs that do not state a salary (most posts do not)
          </label>
          <label className="field">
            <span>Employment types (comma-separated)</span>
            <input placeholder="Full-time, Contract" value={form.employmentTypes} onChange={(e) => set({ employmentTypes: e.target.value })} />
          </label>
          <label className="field">
            <span>Work arrangements</span>
            <input placeholder="Remote, Hybrid" value={form.workArrangements} onChange={(e) => set({ workArrangements: e.target.value })} />
          </label>
          <label className="field">
            <span>Locations (remote jobs always pass)</span>
            <input placeholder="Addis Ababa" value={form.locations} onChange={(e) => set({ locations: e.target.value })} />
          </label>
          <label className="field">
            <span>Words that rule a job out</span>
            <input placeholder="sales, cashier" value={form.excludeWords} onChange={(e) => set({ excludeWords: e.target.value })} />
          </label>
        </fieldset>

        <div className="form-actions">
          <button type="submit" className="primary" disabled={save.isPending}>Save criteria</button>
          <button type="button" onClick={() => preview.mutate()} disabled={preview.isPending}>Preview on recent jobs</button>
          {save.isSuccess && <span className="ok">Saved. Open jobs are being scored again.</span>}
          {save.error && <span className="error">{(save.error as Error).message}</span>}
        </div>
      </form>

      {preview.isPending && <p className="muted">Scoring the 10 newest jobs…</p>}
      {preview.error && <p className="error">{(preview.error as Error).message}</p>}
      {preview.data && (
        <ul className="preview">
          {preview.data.items.map((p) => (
            <li key={p.jobId}>
              <span className="score-number small">{p.score}</span>
              <span>
                {p.title}
                {p.company ? `, ${p.company}` : ''}
                {p.rejectedBy && <em className="reason-concern"> hidden by rule: {p.rejectedBy.replace(/_/g, ' ')}</em>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
