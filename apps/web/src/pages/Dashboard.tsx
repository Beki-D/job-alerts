import { useQuery } from '@tanstack/react-query';
import { type FormEvent, type KeyboardEvent, useState } from 'react';
import { api, type MatchItem } from '../api';
import { applicationsApi, type ApplicationReview } from '../applicationsApi';
import { ASK_KEY, chatApi } from '../chatApi';
import { Icon } from '../Icon';
import { JobDrawer } from './Matches';
import { DiscoveryStatus, discoveryStatusText } from './DiscoveryStatus';


type BoardView = 'best' | 'possible' | 'saved' | 'applied' | 'all';

const BOARD: { key: BoardView; label: string; icon: string; params: Record<string, string>; empty: string }[] = [
  { key: 'best', label: 'Best matches', icon: 'spark', params: { status: 'NEW', minScore: '70' }, empty: 'No strong matches right now. Check now reads your sources for new roles.' },
  { key: 'possible', label: 'Possible', icon: 'search', params: { status: 'NEW', minScore: '50', maxScore: '69' }, empty: 'No possible matches right now.' },
  { key: 'saved', label: 'Saved', icon: 'bookmark', params: { status: 'SAVED' }, empty: 'Jobs you save will appear here.' },
  { key: 'applied', label: 'Applied', icon: 'check', params: { status: 'APPLIED', includeExpired: 'true' }, empty: 'Jobs you have applied for will appear here.' },
  { key: 'all', label: 'All new', icon: 'jobs', params: { status: 'NEW' }, empty: 'New jobs will appear here after the next check.' },
];

const STARTERS = ['What are my best matches this week?', 'Which sources bring the most relevant jobs?', 'Remember that I can start in two weeks'];

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

function ask(text: string) {
  sessionStorage.setItem(ASK_KEY, text);
  window.location.hash = 'chat';
}

function Hero() {
  const [text, setText] = useState('');
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (text.trim()) ask(text.trim());
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };
  return (
    <section className="hero" aria-labelledby="dashboard-prompt">
      <h1 id="dashboard-prompt">What’s your next move?</h1>
      <p>Browse new matches, revisit your shortlist, or ask the assistant for help.</p>
      <form className="hero-composer" onSubmit={submit}>
        <label className="sr-only" htmlFor="home-ask">Ask the assistant</label>
        <textarea id="home-ask" rows={2} placeholder="Ask about your job search…" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKeyDown} />
        <div className="hero-composer-foot">
          <span>Opens Chat · Suggested changes wait for your Apply</span>
          <button type="submit" className="send" aria-label="Ask" disabled={!text.trim()}>
            <Icon name="send" size={18} />
          </button>
        </div>
      </form>
    </section>
  );
}

function JobBoard({ onOpen }: { onOpen: (m: MatchItem) => void }) {
  const [view, setView] = useState<BoardView>('best');
  const current = BOARD.find((b) => b.key === view)!;
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['matches', current.params, 'preview'], queryFn: () => api.matches({ ...current.params, limit: '6' }) });
  const jobs = data?.items.slice(0, 6) ?? [];
  const total = data?.total ?? 0;

  return (
    <section className="job-board" aria-label="Job board">
      <div className="board-tabs" role="group" aria-label="Dashboard job filters">
        {BOARD.map((b) => (
          <button key={b.key} type="button" className={view === b.key ? 'selected' : undefined} aria-pressed={view === b.key} onClick={() => setView(b.key)}>
            <Icon name={b.icon} size={16} />
            {b.label}
          </button>
        ))}
      </div>
      <div className="board-heading">
        <span role="status">{data ? (total > jobs.length ? `${jobs.length} of ${total} jobs` : `${total} ${total === 1 ? 'job' : 'jobs'}`) : 'Job preview'}</span>
        <a href={`#jobs/${view}`}>Open Jobs <Icon name="arrow" size={16} /></a>
      </div>
      {error && (
        <div className="board-message" role="alert">
          Couldn’t load jobs. <button type="button" className="link-button" onClick={() => void refetch()}>Try again</button>
        </div>
      )}
      {jobs.length > 0 ? (
        <ul className="jobs-grid">
          {jobs.map((m) => (
            <li key={m.id} className="job-card">
              <div className="card-top">
                <span className="job-mark"><Icon name="jobs" size={18} /></span>
                {m.status === 'APPLIED' ? <span className="tag good">Applied</span> : <span className={m.score >= 70 ? 'tag good' : 'tag'}>{m.score}% match</span>}
              </div>
              <div className="job-summary">
                <h2><button type="button" onClick={() => onOpen(m)}>{m.job.title}</button></h2>
                <p>{m.job.company ?? 'Company not stated'}</p>
              </div>
              <div className="card-bottom">
                <span className="job-location"><Icon name="pin" size={14} /><span>{m.job.location ?? m.job.workArrangement ?? 'Location not stated'}</span></span>
                <button type="button" className="job-action" onClick={() => onOpen(m)}>View job <Icon name="arrow" size={14} /></button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        !error && <p className="board-message" role="status">{isLoading ? 'Loading jobs…' : current.empty}</p>
      )}
    </section>
  );
}

function reviewText(item: ApplicationReview) {
  switch (item.action) {
    case 'questions': return `Answer ${item.unanswered} ${item.unanswered === 1 ? 'question' : 'questions'}`;
    case 'needs_you': return ({ sign_in: 'Sign in to continue', cv_manual: 'Attach your CV in the browser',
      submission_confirmation: 'Check the submission confirmation', form_link_changed: 'Connect to the employer form',
      choose_apply_link: 'Choose the correct Apply link', telegram_sign_in: 'Sign in to Telegram Web',
      open_mini_app: 'Open Afriwork in Telegram', select_mini_app_job: 'Open the selected role in Afriwork',
      open_mini_app_form: 'Open the application form in Afriwork' } as Record<string, string>)[item.reason ?? ''] ?? 'Continue in your browser';
    case 'interrupted': return 'Check the interrupted browser step';
    case 'review': return 'Ready for final review';
    case 'follow_up': return `Follow-up due · ${item.followUp}`;
    case 'paused': return 'Resume paused preparation';
    case 'ready': return 'Continue preparation';
    case 'working': return 'Preparing in your browser';
    case 'draft': return 'Draft';
  }
}

function Reviews() {
  const queue = useQuery({ queryKey: ['application-review'], queryFn: applicationsApi.reviewQueue, refetchInterval: 5000 });
  const chat = useQuery({ queryKey: ['chat', null], queryFn: () => chatApi.list() });
  const proposals = useQuery({ queryKey: ['chat', 'pending'], queryFn: chatApi.pending });
  const items = queue.data?.items ?? [];
  const generalPending = (chat.data?.messages ?? []).flatMap(m => m.proposals).filter(p => p.status === 'PENDING').length;
  const pending = (proposals.data?.items ?? (generalPending ? [{ threadId: null, title: 'Chat', count: generalPending }] : [])).slice(0, 3);

  return (
    <section className="review-panel" aria-labelledby="dashboard-focus">
      <header>
        <h2 id="dashboard-focus"><Icon name="applications" size={18} />Applications &amp; reviews</h2>
        <a className="workspace-link" href="#applications">Open applications <Icon name="arrow" size={15} /></a>
      </header>
      <ul className="work-list">
        {items.map(item => {
          const focus = item.action === 'questions' ? 'questions' : item.action === 'follow_up' ? 'tracking' : item.action === 'draft' ? '' : 'browser';
          return <li key={item.id}><a href={`#applications/${item.id}${focus ? `?focus=${focus}` : ''}`}>
            <span>{item.title}<small>{reviewText(item)}</small></span><Icon name="arrow" size={16} />
          </a></li>;
        })}
        {pending.map(group => (
          <li key={group.threadId ?? 'general'}>
            <a href={group.threadId ? `#chat/${group.threadId}` : '#chat'}>
              <span>{group.title}<small>{group.count} proposed {group.count === 1 ? 'change' : 'changes'} to review</small></span>
              <Icon name="arrow" size={16} />
            </a>
          </li>
        ))}
        {queue.isError && <li className="work-empty">Could not load application actions. <button type="button" className="link-button" onClick={() => void queue.refetch()}>Try again</button></li>}
        {queue.isSuccess && items.length === 0 && pending.length === 0 && <li className="work-empty">Applications and changes that need your review will appear here.</li>}
      </ul>
    </section>
  );
}

/** The first page: a prompt, a preview of the best jobs, and what needs you. Same structure as the Job Hunt dashboard. */
export function Dashboard() {
  const [selected, setSelected] = useState<MatchItem | null>(null);
  const runs = useQuery({ queryKey: ['runs'], queryFn: api.runs, refetchInterval: query => query.state.data?.running ? 2000 : 15000 });
  const last = runs.data?.items.find((r) => r.kind === 'COLLECT' && r.finishedAt);
  const status = discoveryStatusText(runs.data) ?? (last ? `Checked ${time(last.finishedAt!)}` : 'Not checked yet');

  return (
    <div className="overview">
      <header className="dashboard-bar">
        <span className="page-label">Dashboard</span>
        <span className="connection"><span className={runs.isError ? 'connection-dot' : 'connection-dot online'} />{runs.isError ? 'API not reachable' : status}</span>
      </header>
      <Hero />
      <JobBoard onOpen={setSelected} />
      <Reviews />
      <DiscoveryStatus runs={runs.data} />
      <section className="suggestions" aria-labelledby="dashboard-suggestions">
        <h2 id="dashboard-suggestions">Ask next</h2>
        <ul>
          {STARTERS.map((s) => (
            <li key={s}>
              <button type="button" onClick={() => ask(s)}><Icon name="spark" size={15} />{s}</button>
            </li>
          ))}
        </ul>
      </section>
      {selected && <JobDrawer key={selected.id} m={selected} onClose={() => setSelected(null)} />}
    </div>
  );
}
