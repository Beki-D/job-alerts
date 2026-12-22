import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { applicationsApi, type ApplicationItem, type ApplicationOutcome, type ApplicationPatch, type ApplicationStatus, type ApplicationView, type BrowserPreparation, type BrowserPreparationEvent, type KeyPoint, type WritingSnapshot } from '../applicationsApi';
import './Applications.css';
import { AnswerLibrary } from './AnswerLibrary';
import { isQuickApplyConnected, openApplicationInBrowser } from '../browserConnection';
import { deadlineLabel } from './Matches';

const FILTERS: { key: string; label: string; status?: ApplicationStatus; view?: ApplicationView }[] = [
  { key: 'all', label: 'All' },
  { key: 'saved', label: 'Bookmarked', view: 'saved' },
  { key: 'drafts', label: 'Drafts', status: 'DRAFT' },
  { key: 'needs-you', label: 'Needs you', view: 'needs-you' },
  { key: 'applied', label: 'Applied', status: 'APPLIED' },
  { key: 'due', label: 'Follow-up due', view: 'due' },
];

const SOURCE_LABEL: Record<KeyPoint['source'], string> = { cv: 'CV', knowledge: 'Profile', job: 'Job' };
const OUTCOMES: Record<ApplicationOutcome, string> = {
  AWAITING_REPLY: 'Awaiting reply', INTERVIEW: 'Interview', OFFER: 'Offer', REJECTED: 'Rejected', WITHDRAWN: 'Withdrawn',
};

function useApplicationRoute() {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const onChange = () => setHash(window.location.hash);
    window.addEventListener('hashchange', onChange);
    onChange();
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  const [path, query] = hash.split('?');
  const match = /^#applications\/([\w-]+)$/.exec(path ?? '');
  return { id: match?.[1] ?? null, focus: new URLSearchParams(query).get('focus') };
}

const day = (iso: string) => new Date(iso).toLocaleDateString();
const statusLabel: Record<ApplicationStatus, string> = { SAVED: 'Saved', APPLIED: 'Applied', DRAFT: 'Draft' };

function Snapshot({ writing }: { writing: WritingSnapshot }) {
  return (
    <div className="app-snapshot">
      {writing.cv && <p className="small">CV: {writing.cv.label}</p>}
      {writing.coverLetter && <p className="app-snapshot-text">{writing.coverLetter}</p>}
      {writing.answers.length > 0 && <dl>{writing.answers.map(({ question, answer }) => <div key={question}><dt>{question}</dt><dd>{answer}</dd></div>)}</dl>}
      {!writing.coverLetter && !writing.answers.length && <p className="muted small">No writing was recorded.</p>}
    </div>
  );
}

const PREPARATION_STATUS: Record<string, string> = {
  ready: 'Ready to continue', working: 'Preparing form', needs_you: 'Needs your input', review: 'Ready for final review',
  paused: 'Paused', interrupted: 'Check your browser', reported_applied: 'Marked applied',
};
const PREPARATION_ACTION: Record<string, string> = {
  paired: 'Browser connected', repaired: 'Browser reconnected', fill_started: 'Started checking form', filled: 'Checked form fields',
  advance_requested: 'Requested Next', arrived: 'Reached a new step', needs_you: 'Paused for your input',
  interrupted: 'A browser step needs checking', paused: 'Paused from Job Alerts', reported_applied: 'You marked this application applied',
  launch_requested: 'Connected to the application starting page', application_link_found: 'Found an Apply link', site_connected: 'Connected to the employer site',
  mini_app_connected: 'Connected to the Afriwork Mini App',
};
const PREPARATION_REASON: Record<string, string> = {
  required_fields: 'Complete the remaining required fields or save your answers below.',
  navigation_manual: 'Check the page and use its Next control yourself if needed.',
  final_review: 'Review the form and click Submit in your browser when ready.',
  sign_in: 'Sign in on the application tab, then continue.', no_form: 'Open the application form in that tab.',
  ambiguous_form: 'Open the specific application form or complete this page yourself.',
  page_not_ready: 'Wait for the page to load, then continue.', different_site: 'Open Quick Apply on the new site to continue.',
  unconfirmed_navigation: 'Check whether the page advanced before continuing.',
  selection_changed: 'The page changed. Inspect the current form before continuing.',
  step_limit: 'Check the page, then continue from the extension.',
  recovery_check: 'Check the current page and advance yourself if needed.',
  browser_error: 'Inspect the current form before continuing.',
  previous_step_unconfirmed: 'Check what the browser completed before continuing.',
  cv_manual: 'Attach your CV using the form, then continue.',
  google_continue: 'Use Next in Google Forms, then continue in the companion.',
  select_form: 'Open the employer form for this job or choose Prepare this form in the extension.',
  choose_apply_link: 'Choose the correct Apply link on the job posting, then continue in the browser.',
  route_not_found: 'Look for the employer’s application form on the original posting.',
  form_link_changed: 'Open the employer form and connect the extension on that site.',
  submission_confirmation: 'The site showed a confirmation. Mark the application applied when you are ready.',
  telegram_sign_in: 'Sign in to Telegram Web in the application tab, then continue.',
  open_mini_app: 'Open Afriwork from Telegram and continue in the same tab.',
  select_mini_app_job: 'Open this exact job in Afriwork and continue.',
  open_mini_app_form: 'Use the ordinary Apply control in Afriwork or open the employer’s form, then continue.',
};

function PreparationActivity({ id, run }: { id: string; run: BrowserPreparation }) {
  const [earlier, setEarlier] = useState<BrowserPreparationEvent[]>([]);
  const [cursor, setCursor] = useState<number | null>();
  const more = useMutation({
    mutationFn: (before: number) => applicationsApi.preparation(id, before),
    onSuccess: ({ preparation }) => {
      setEarlier(current => [...current, ...(preparation?.events ?? [])]);
      setCursor(preparation?.before ?? null);
    },
  });
  const before = cursor === undefined ? run.before : cursor;
  const events = [...new Map([...run.events, ...earlier].map(item => [item.id, item])).values()].sort((a, b) => b.id - a.id);
  return <details className="app-section app-preparation-history">
    <summary>Browser activity</summary>
    <ol aria-label="Browser activity">
      {events.map(item => <li key={item.id}>
        <strong>{PREPARATION_ACTION[item.action] ?? 'Browser update'}</strong>
        <time dateTime={item.at}>{new Date(item.at).toLocaleString()}</time>
        {!!item.detail.filled?.length && <p>Filled {item.detail.filled.join(', ')}</p>}
        {item.detail.cvAttached && <p>Attached the selected CV</p>}
        {item.detail.origin && <p>{item.detail.origin}</p>}
        {!!item.detail.missing?.length && <p>Still required {item.detail.missing.join(', ')}</p>}
        {item.detail.reason && PREPARATION_REASON[item.detail.reason] && <p>{PREPARATION_REASON[item.detail.reason]}</p>}
      </li>)}
    </ol>
    {before && <button type="button" disabled={more.isPending} onClick={() => more.mutate(before)}>Load earlier activity</button>}
    {more.error && <p className="error small" role="alert">{more.error.message}</p>}
  </details>;
}

function QuickApply({ app, dirty, run, loadError }: { app: ApplicationItem; dirty: boolean; run?: BrowserPreparation | null; loadError?: Error | null }) {
  const qc = useQueryClient();
  const [attachCv, setAttachCv] = useState(false);
  const [selectedUrl, setSelectedUrl] = useState('');
  const available = app.status !== 'APPLIED' && app.job.status === 'OPEN';
  const routes = useQuery({ queryKey: ['application-routes', app.id], queryFn: () => applicationsApi.routes(app.id), enabled: available, retry: false });
  const browserRoutes = routes.data?.items.filter(route => route.kind === 'website' || route.kind === 'telegram-mini-app') ?? [];
  const manual = routes.data?.items.filter(route => route.kind !== 'website' && route.kind !== 'telegram-mini-app') ?? [];
  const selected = browserRoutes.find(route => route.url === selectedUrl) ?? browserRoutes[0];
  const connection = useQuery({ queryKey: ['quick-apply-connection'], queryFn: isQuickApplyConnected, enabled: available && Boolean(selected),
    staleTime: 15_000, retry: false });
  const launch = useMutation({ mutationFn: async (url: string) => {
    const ticket = await applicationsApi.launch(app.id, url, attachCv);
    return openApplicationInBrowser(ticket.code);
  }, onSuccess: () => { void qc.invalidateQueries({ queryKey: ['browser-preparation', app.id] }); } });
  const pause = useMutation({ mutationFn: () => applicationsApi.pausePreparation(app.id), onSuccess: () => {
    void qc.invalidateQueries({ queryKey: ['browser-preparation', app.id] });
    void qc.invalidateQueries({ queryKey: ['applications'] });
  } });
  const checkpoint = run?.events.find(item => item.detail.reason && PREPARATION_REASON[item.detail.reason]);
  return (
    <details id="application-browser" className="app-section app-preparation" open={run ? true : undefined}>
      <summary>Quick Apply in your browser</summary>
      {loadError && <p className="error small" role="alert">Could not load browser activity. {loadError.message}</p>}
      {run && <>
        <div className="app-preparation-status">
          <div><strong>{PREPARATION_STATUS[run.status] ?? 'Browser preparation'}</strong><span>{run.origin}</span></div>
          {available && ['working', 'ready', 'needs_you', 'review'].includes(run.status) && <button type="button" disabled={pause.isPending} onClick={() => pause.mutate()}>Pause preparation</button>}
        </div>
        {available && ['needs_you', 'review', 'interrupted'].includes(run.status) && <p className="small">{checkpoint?.detail.reason ? PREPARATION_REASON[checkpoint.detail.reason] : 'Inspect the form before continuing.'}</p>}
        {pause.error && <p className="error small" role="alert">{pause.error.message}</p>}
        <PreparationActivity id={app.id} run={run} />
      </>}
      {available && <div className="app-route">
        {!!selected && <>
          <label className="field"><span>Application route</span>
            <select value={selected.url} onChange={event => { setSelectedUrl(event.target.value); launch.reset(); }}>
              {browserRoutes.map(route => <option key={route.url} value={route.url}>{route.label} · {new URL(route.url).hostname} · {route.evidence}</option>)}
            </select>
          </label>
          <div className="app-browser-connection small" role="status">
            {connection.isFetching ? 'Checking Quick Apply…' : connection.data ? <span className="pill pill-ok">Quick Apply connected</span>
              : <>Quick Apply extension required. Reload it, then refresh Job Alerts. <button type="button" className="link-button" onClick={() => void connection.refetch()}>Check again</button></>}
          </div>
          <div className="btn-row">
            <button type="button" className="primary" disabled={dirty || launch.isPending || connection.data !== true} onClick={() => launch.mutate(selected.url)}>{launch.isPending ? 'Opening browser…' : selected.kind === 'telegram-mini-app' ? 'Prepare via Telegram' : 'Open in Quick Apply'}</button>
            <a href={selected.url} target="_blank" rel="noreferrer">Open link directly</a>
          </div>
          {launch.isSuccess && <p className="small" role="status">{launch.data === 'approval' ? 'Choose site access in the new browser tab.'
            : launch.data === 'tab' ? 'Open Quick Apply from the toolbar in the application tab.' : 'Quick Apply opened the application tab and will check the page.'}</p>}
          {launch.error && <p className="error small" role="alert">{launch.error.message}</p>}
        </>}
        {routes.isError && <p className="error small">Could not load application routes. <button type="button" onClick={() => void routes.refetch()}>Try again</button></p>}
        {routes.isSuccess && !selected && !manual.length && <p className="muted small">The sources for this job did not include an application link.</p>}
        {!!manual.length && <ul className="app-route-manual">
          {manual.map(route => <li key={route.url}>
            <a href={route.kind === 'email' ? `${route.url}?subject=${encodeURIComponent(`Application: ${app.job.title}`)}&body=${encodeURIComponent(app.coverLetter)}` : route.url}
              target="_blank" rel="noreferrer">{route.kind === 'email' ? `Draft email to ${route.label}` : `${route.kind === 'telegram' ? 'Open Telegram' : 'Open source'} · ${route.label}`}</a>
            <small>{route.evidence}</small>
          </li>)}
        </ul>}
        {selected && app.cv && <label className="check"><input type="checkbox" checked={attachCv}
          onChange={e => { setAttachCv(e.target.checked); launch.reset(); }} />
          Attach {app.cv.label} if the form accepts it</label>}
        {selected && dirty && <p className="small muted">Save your changes before opening a preparation.</p>}
      </div>}
      {available && run && <p className="small muted">Continue in the application tab after entering required information. Review and submit the form in your browser.</p>}
    </details>
  );
}

function Detail({ app, focus }: { app: ApplicationItem; focus: string | null }) {
  const qc = useQueryClient();
  const [letter, setLetter] = useState(app.coverLetter);
  const [instruction, setInstruction] = useState('');
  const [cvId, setCvId] = useState(app.cv?.id ?? '');
  const [notes, setNotes] = useState(app.notes ?? '');
  const [bookmarked, setBookmarked] = useState(app.bookmarked === true);
  const [outcome, setOutcome] = useState<ApplicationOutcome | ''>(app.outcome ?? '');
  const [followUp, setFollowUp] = useState(app.followUp ?? '');
  const [answers, setAnswers] = useState(() => Object.fromEntries((app.answers ?? []).map(a => [a.question, a.answer])));
  const [copied, setCopied] = useState(false);
  const [reuseQuestion, setReuseQuestion] = useState<string | null>(null);
  const cvs = useQuery({ queryKey: ['cvs'], queryFn: applicationsApi.cvs });
  const preparation = useQuery({
    queryKey: ['browser-preparation', app.id], queryFn: () => applicationsApi.preparation(app.id),
    refetchInterval: app.status === 'APPLIED' ? false : 3000,
  });
  const run = preparation.data?.preparation;
  const missing = run?.status === 'needs_you' && run.events[0]?.action === 'filled' ? run.events[0].detail.missing ?? [] : [];
  const questions = [...new Set([...app.questions, ...Object.keys(answers), ...missing.filter(question => !/^(sensitive|unlabelled|custom) field$/i.test(question))])];
  const hasQuestions = questions.length > 0;
  useEffect(() => {
    if (!focus || !['questions', 'tracking', 'browser', 'submission'].includes(focus)) return;
    const target = document.getElementById(`application-${focus}`);
    if (target instanceof HTMLDetailsElement) target.open = true;
    target?.scrollIntoView?.({ block: 'nearest' });
    const control = target?.querySelector<HTMLElement>(focus === 'questions' ? 'textarea' : 'summary, h4');
    control?.focus({ preventScroll: true });
  }, [focus, hasQuestions]);

  const store = (next: ApplicationItem) => {
    qc.setQueryData(['application', next.id], next);
    void qc.invalidateQueries({ queryKey: ['applications'] });
    void qc.invalidateQueries({ queryKey: ['matches'] });
    void qc.invalidateQueries({ queryKey: ['counts'] });
    void qc.invalidateQueries({ queryKey: ['browser-preparation', next.id] });
    void qc.invalidateQueries({ queryKey: ['application-review'] });
    void qc.invalidateQueries({ queryKey: ['submitted-answers'] });
  };
  const patch: ApplicationPatch = {};
  if (letter !== app.coverLetter) patch.coverLetter = letter;
  if (cvId !== (app.cv?.id ?? '')) patch.cvId = cvId || null;
  if (notes !== (app.notes ?? '')) patch.notes = notes;
  if (bookmarked !== (app.bookmarked === true)) patch.bookmarked = bookmarked;
  if (outcome !== (app.outcome ?? '')) patch.outcome = outcome || null;
  if (followUp !== (app.followUp ?? '')) patch.followUp = followUp || null;
  const nextAnswers = Object.entries(answers).filter(([, answer]) => answer.trim()).map(([question, answer]) => ({ question, answer }));
  if (JSON.stringify(nextAnswers) !== JSON.stringify(app.answers ?? [])) patch.answers = nextAnswers;
  const changed = Object.keys(patch).length > 0;
  const update = useMutation({
    mutationFn: (status?: 'DRAFT' | 'APPLIED') => applicationsApi.update(app.id, { ...patch, ...(status ? { status } : {}), expectedUpdatedAt: app.updatedAt }),
    onSuccess: store,
  });
  const redraft = useMutation({
    mutationFn: async () => {
      // The redraft request saves its CV choice. Keep other edits if the model is unavailable.
      const { cvId: _draftCv, ...edits } = patch;
      const saved = Object.keys(edits).length ? await applicationsApi.update(app.id, { ...edits, expectedUpdatedAt: app.updatedAt }) : null;
      try {
        return await applicationsApi.draft(app.job.id, { instruction: instruction.trim() || undefined, cvId: cvId || null });
      } catch (error) {
        if (saved) store(saved);
        throw error;
      }
    },
    onSuccess: store,
  });
  const remove = useMutation({
    mutationFn: () => applicationsApi.remove(app.id),
    onSuccess: () => {
      qc.removeQueries({ queryKey: ['application', app.id] });
      void qc.invalidateQueries({ queryKey: ['applications'] });
      void qc.invalidateQueries({ queryKey: ['matches'] });
      void qc.invalidateQueries({ queryKey: ['counts'] });
      void qc.invalidateQueries({ queryKey: ['application-review'] });
      void qc.invalidateQueries({ queryKey: ['submitted-answers'] });
      window.location.hash = 'applications';
    },
  });

  const busy = update.isPending || redraft.isPending || remove.isPending;
  const facts = [app.job.company, app.job.location, app.job.deadline ? deadlineLabel(app.job.deadline).text : null].filter(Boolean);
  const error = update.error ?? redraft.error ?? remove.error;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(letter);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };
  const runRedraft = () => {
    if (app.editedAt && !window.confirm('You edited this message by hand. Redrafting will replace your changes. Continue?')) return;
    redraft.mutate();
  };
  const runDelete = () => {
    if (window.confirm('Delete this application?')) remove.mutate();
  };

  return (
    <article className="card app-detail" aria-label="Application">
      <header>
        <h3>{app.job.title}</h3>
        {facts.length > 0 && <p className="app-facts">{facts.join(', ')}</p>}
        {app.job.applyUrl && (
          <p className="small">
            <a href={app.job.applyUrl} target="_blank" rel="noreferrer">Open job</a>
          </p>
        )}
      </header>

      <label className="field">
        <span>Application message</span>
        <textarea className="app-letter" value={letter} onChange={(e) => setLetter(e.target.value)} />
      </label>
      <div className="btn-row">
        <button type="button" className="primary" onClick={() => update.mutate(undefined)} disabled={!changed || busy}>Save</button>
        <button type="button" onClick={() => void copy()}>{copied ? 'Copied' : 'Copy'}</button>
        {app.status !== 'APPLIED' ? (
          <button type="button" onClick={() => update.mutate('APPLIED')} disabled={busy}>Mark applied</button>
        ) : (
          <button type="button" onClick={() => update.mutate('DRAFT')} disabled={busy}>Undo applied</button>
        )}
        <button type="button" className="danger" onClick={runDelete} disabled={busy}>Delete</button>
      </div>
      <p className="app-meta">
        {app.appliedAt && <>Reported applied {day(app.appliedAt)} · </>}
        {app.draftedBy ? `Written by ${app.draftedBy}${app.editedAt ? ', edited by you' : ''}` : app.coverLetter ? 'Written by you' : 'Application message is empty'}
      </p>

      {app.keyPoints.length > 0 && (
        <section className="app-section">
          <h4>What it used</h4>
          <ul className="app-points">
            {app.keyPoints.map((k, i) => (
              <li key={`${i}-${k.point}`}>
                {k.point}
                <span className="pill app-source">{SOURCE_LABEL[k.source]}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {(app.status !== 'APPLIED' && app.job.status === 'OPEN' || run) && <QuickApply app={app} dirty={changed} run={run} loadError={preparation.error} />}
      {hasQuestions && (
        <section className="app-section" id="application-questions">
          <h4>Application questions</h4>
          {missing.length > 0 && <p className="small muted">You can complete required fields in the browser or save text answers here. Continue in the extension after saving.</p>}
          {questions.map((question, index) => (
            <div className="app-question" key={question}>
              <label className="field">
                <span id={`application-question-label-${index}`}>{question}</span>
                <textarea id={`application-question-answer-${index}`} aria-labelledby={`application-question-label-${index}`} rows={2} maxLength={4000}
                  value={answers[question] ?? ''} onChange={e => setAnswers(prev => ({ ...prev, [question]: e.target.value }))} />
              </label>
              {app.status !== 'APPLIED' && <button type="button" className="link-button small" aria-expanded={reuseQuestion === question}
                onClick={() => setReuseQuestion(current => current === question ? null : question)}>Browse past answers</button>}
              {reuseQuestion === question && <AnswerLibrary initialQuery={question.slice(0, 200)} onUse={item => {
                if (answers[question]?.trim() && !window.confirm('Replace your current answer with this one?')) return;
                setAnswers(prev => ({ ...prev, [question]: item.answer }));
                setReuseQuestion(null);
                document.getElementById(`application-question-answer-${index}`)?.focus({ preventScroll: true });
              }} />}
            </div>
          ))}
        </section>
      )}

      <div className="app-redraft">
        <label className="field">
          <span>CV</span>
          <select value={cvId} onChange={(e) => setCvId(e.target.value)} disabled={busy}>
            <option value="">No CV</option>
            {cvs.data?.items.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
        </label>
        <label className="field grow">
          <span>Instruction for the redraft</span>
          <input value={instruction} onChange={(e) => setInstruction(e.target.value)} placeholder="e.g. shorter, mention my Flutter work" disabled={busy} />
        </label>
        <button type="button" onClick={runRedraft} disabled={busy}>{redraft.isPending ? 'Drafting…' : app.coverLetter ? 'Redraft' : 'Draft message'}</button>
      </div>

      <section className="app-section" id="application-tracking">
        <h4 tabIndex={-1}>Tracking</h4>
        <label className="check"><input type="checkbox" checked={bookmarked} onChange={e => setBookmarked(e.target.checked)} />Bookmark job</label>
        <div className="app-redraft">
          <label className="field"><span>Outcome</span><select value={outcome} onChange={e => setOutcome(e.target.value as ApplicationOutcome | '')}>
            <option value="">No outcome yet</option>
            {Object.entries(OUTCOMES).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
          </select></label>
          <label className="field"><span>Follow-up date</span><input type="date" value={followUp} onChange={e => setFollowUp(e.target.value)} /></label>
        </div>
        <label className="field"><span>Notes</span><textarea rows={3} maxLength={8000} value={notes} onChange={e => setNotes(e.target.value)} /></label>
      </section>
      {app.submission && <details className="app-section" id="application-submission"><summary>Writing recorded when marked applied</summary><Snapshot writing={app.submission} /></details>}
      {!!app.revisions?.length && <details className="app-section"><summary>Earlier writing ({app.revisions.length})</summary>{[...app.revisions].reverse().map((writing, index) => (
        <details className="app-section" key={index}><summary>{new Date(writing.at).toLocaleString()}</summary><Snapshot writing={writing} /></details>
      ))}</details>}
      {error && <p className="error" role="alert">{(error as Error).message}</p>}
    </article>
  );
}

function Selected({ id, focus }: { id: string; focus: string | null }) {
  const { data, isLoading, error } = useQuery({ queryKey: ['application', id], queryFn: () => applicationsApi.get(id) });
  if (isLoading) return <p className="muted">Loading application…</p>;
  if (error) return <p className="error">Could not load the application: {(error as Error).message}</p>;
  if (!data) return null;
  return <Detail key={`${data.id}:${data.updatedAt}:${data.coverLetter}`} app={data} focus={focus} />;
}

export function Applications() {
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const { id: selectedId, focus } = useApplicationRoute();
  const [showAnswers, setShowAnswers] = useState(false);
  useEffect(() => { if (selectedId) setShowAnswers(false); }, [selectedId, focus]);
  const current = FILTERS.find((f) => f.key === filter)!;
  const { data, isLoading, error } = useQuery({
    queryKey: ['applications', current.key, q.trim()],
    queryFn: () => applicationsApi.list(current.status, current.view, q.trim()),
  });

  return (
    <section>
      <header className="page-head">
        <h2>Applications</h2>
        <button type="button" aria-expanded={showAnswers} onClick={() => setShowAnswers(value => !value)}>{showAnswers ? 'Back to applications' : 'Answer library'}</button>
      </header>
      {showAnswers && <AnswerLibrary />}
      <div hidden={showAnswers}>
      <div className="toolbar" role="toolbar" aria-label="Filter applications">
        <div className="segmented">
          {FILTERS.map((f) => (
            <button key={f.key} type="button" className={f.key === filter ? 'seg seg-on' : 'seg'} aria-pressed={f.key === filter} onClick={() => setFilter(f.key)}>
              {f.label}
            </button>
          ))}
        </div>
        <label className="search"><input aria-label="Search applications" value={q} maxLength={200} onChange={e => setQ(e.target.value)} placeholder="Search role, company or location" /></label>
      </div>
      {isLoading && <p className="muted">Loading applications…</p>}
      {error && <p className="error">Could not load applications: {(error as Error).message}</p>}
      {data && data.items.length === 0 && !selectedId && <div className="empty">No applications yet. Use Draft application on a job.</div>}
      {(Boolean(data?.items.length) || selectedId !== null) && (
        <div className="applications">
          <ul className="app-list" aria-label="Applications">
            {data?.items.map((a) => (
              <li key={a.id}>
                <a className={a.id === selectedId ? 'app-row app-row-on' : 'app-row'} href={`#applications/${a.id}`} aria-current={a.id === selectedId ? 'true' : undefined}>
                  <span className="app-row-title">{a.job.title}</span>
                  {a.job.company && <span className="small muted">{a.job.company}</span>}
                  <span className="app-row-meta">
                    <span className={a.status === 'APPLIED' ? 'pill pill-ok' : 'pill'}>{statusLabel[a.status]}</span>
                    {a.score != null && <span>Score {a.score}</span>}
                    {a.outcome && <span>{OUTCOMES[a.outcome]}</span>}
                    {a.followUp && <span>Follow up {a.followUp}</span>}
                  </span>
                </a>
              </li>
            ))}
          </ul>
          <div>
            {selectedId ? <Selected id={selectedId} focus={focus} /> : <p className="muted">Select an application to read it.</p>}
          </div>
        </div>
      )}
      </div>
    </section>
  );
}
