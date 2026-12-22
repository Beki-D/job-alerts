import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderWithClient } from '../test-utils';
import { bandEmptyText, Matches } from './Matches';

const match = (over: Record<string, unknown> = {}) => ({
  id: 'm1',
  score: 88,
  status: 'NEW',
  set: { id: 'set1', name: 'Default', archived: false },
  stale: false,
  scoredBy: { id: 'set1', name: 'Default', archived: false, version: 1 },
  reasons: { fits: ['Node.js backend'], concerns: ['On-site only'], unknown: ['salary not stated'] },
  rejectedBy: null,
  job: { id: 'j1', title: 'Backend Developer', company: 'Sample Software', location: 'Addis Ababa', employmentType: 'Full-time', workArrangement: null, salaryText: null, deadline: null, deadlineText: null, applyUrl: 'https://jobs.test/1', description: 'Build APIs with Node.js.', status: 'OPEN' },
  sightings: [{ channel: 'freelance_ethio', label: 'Afriwork', postUrl: 'https://t.me/freelance_ethio/9', postedAt: '2026-11-20T08:00:00Z' }],
  contacts: { emails: [], telegram: [] },
  ...over,
});

const counts = { NEW: 1, SAVED: 0, APPLIED: 2, HIDDEN: 0, sets: [{ id: 'set1', name: 'Default', archived: false, NEW: 1, SAVED: 0, APPLIED: 2, HIDDEN: 0 }] };
/** Rows show the summary; the title opens the side panel with the reasons and actions. */
const openJob = async (title = 'Backend Developer') => userEvent.click(await screen.findByRole('button', { name: title }));

const routes = (items: unknown[]) => ({ 'GET /api/matches': { total: items.length, items }, 'GET /api/matches/counts': counts });

test('renders a job with its reasons, deadline and apply link', async () => {
  mockApi(routes([match()]));
  renderWithClient(<Matches />);
  expect(await screen.findByText('Backend Developer')).toBeInTheDocument();
  expect(screen.getByText('88')).toBeInTheDocument();
  expect(screen.getByText('Deadline unknown')).toBeInTheDocument();
  await openJob();
  expect(screen.getByText('Node.js backend')).toBeInTheDocument();
  expect(screen.getByText('On-site only')).toBeInTheDocument();
  expect(screen.getByText('salary not stated')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Apply' })).toHaveAttribute('href', 'https://jobs.test/1');
  expect(screen.getByRole('link', { name: 'Afriwork' })).toHaveAttribute('href', 'https://t.me/freelance_ethio/9');
});

test('opens browser preparation from the job drawer without drafting a letter', async () => {
  const calls = mockApi({ ...routes([match()]), 'POST /api/jobs/j1/application/start': { id: 'app-1' } });
  renderWithClient(<Matches />);
  await openJob();
  await userEvent.click(screen.getByRole('button', { name: 'Prepare application' }));
  await waitFor(() => expect(window.location.hash).toBe('#applications/app-1?focus=browser'));
  expect(calls.filter(call => call.method === 'POST').map(call => call.url)).toEqual(['/api/jobs/j1/application/start']);
  window.location.hash = '';
});

test('launches a clear route directly from the job when Quick Apply is connected', async () => {
  const target = 'https://careers.example.com/jobs/backend';
  const calls = mockApi({ ...routes([match()]), 'POST /api/jobs/j1/application/start': { id: 'app-1' },
    'GET /api/applications/app-1/routes': { items: [{ kind: 'website', url: target, label: 'Application link', evidence: 'Employer' }] },
    'POST /api/applications/app-1/launch': { code: 'x'.repeat(32) },
  });
  const bridge = vi.spyOn(window, 'postMessage').mockImplementation((data: { type: string; requestId: string }) => {
    const checking = data.type === 'job-alerts:check-extension';
    if (!checking && data.type !== 'job-alerts:open-application') return;
    window.dispatchEvent(new MessageEvent('message', { source: window, origin: window.location.origin,
      data: { type: checking ? 'job-alerts:extension-status' : 'job-alerts:application-opened', requestId: data.requestId,
        result: checking ? { connected: true } : { opened: true, mode: 'preparing' } } }));
  });
  try {
    renderWithClient(<Matches />);
    await openJob();
    await userEvent.click(screen.getByRole('button', { name: 'Prepare application' }));
    await waitFor(() => expect(window.location.hash).toBe('#applications/app-1?focus=browser'));
    expect(calls.find(call => call.url.endsWith('/launch'))?.body).toEqual({ destination: target, attachCv: false });
  } finally {
    bridge.mockRestore();
    window.location.hash = '';
  }
});

test('shows counts on the tabs', async () => {
  mockApi(routes([match()]));
  renderWithClient(<Matches />);
  expect(await screen.findByRole('button', { name: /Applied\s*2/ })).toBeInTheDocument();
});

test('the score-band tabs show their counts, and an empty Best tab says why instead of "scores arrive"', async () => {
  const lowOnly = { ...counts, NEW: 80, newBands: { best: 0, possible: 0, low: 80, rescoring: 0 }, sets: [{ ...counts.sets[0]!, NEW: 80, newBands: { best: 0, possible: 0, low: 80, rescoring: 0 } }] };
  mockApi({ 'GET /api/matches': { total: 0, items: [] }, 'GET /api/matches/counts': lowOnly });
  renderWithClient(<Matches />);
  expect(await screen.findByRole('button', { name: /Best matches \(70\+\)\s*0/ })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Possible \(50–69\)\s*0/ })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /All new\s*80/ })).toBeInTheDocument();
  expect(await screen.findByText(/80 jobs scored below 70/)).toBeInTheDocument();
  expect(screen.queryByText(/Scores arrive/)).not.toBeInTheDocument();
});

describe('bandEmptyText', () => {
  const b = (best: number, possible: number, low: number, rescoring = 0) => ({ best, possible, low, rescoring });
  test('no new jobs at all', () => expect(bandEmptyText('best', b(0, 0, 0))).toMatch(/^No new jobs yet/));
  test('everything scored low: says so and hints at sources', () => {
    expect(bandEmptyText('best', b(0, 0, 3))).toBe('No strong matches (70+): 3 jobs scored below 70. See All new for everything. If that keeps happening, your sources may not post jobs like the ones you want: add sources, or widen your criteria.');
  });
  test('points to Possible when that is where the jobs are', () => {
    expect(bandEmptyText('best', b(0, 2, 1))).toBe('No strong matches (70+): 3 jobs scored below 70; 2 of them in Possible. See All new for everything.');
  });
  test('Possible points up to Best and mentions re-scoring', () => {
    expect(bandEmptyText('possible', b(1, 0, 0, 1))).toBe('No possible matches (50–69): 1 job scored 70+ (see Best matches). See All new for everything. 1 job is being scored again against your latest criteria, so this can change.');
  });
  test('without band counts (older API) it still reads fine', () => expect(bandEmptyText('best')).toBe('No strong matches (70+). Check All new.'));
});

test('shows days left and flags a close deadline', async () => {
  const soon = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  mockApi(routes([match({ job: { ...match().job, deadline: soon } })]));
  renderWithClient(<Matches />);
  const deadline = await screen.findByText(/days? left/);
  expect(deadline).toHaveClass('deadline-soon');
});

test('Save calls PATCH', async () => {
  const calls = mockApi({ ...routes([match()]), 'PATCH /api/matches/m1': { id: 'm1', status: 'SAVED' } });
  renderWithClient(<Matches />);
  await openJob();
  await userEvent.click(await screen.findByRole('button', { name: 'Save' }));
  await waitFor(() => expect(calls.some((c) => c.method === 'PATCH' && c.url === '/api/matches/m1')).toBe(true));
  expect(calls.find((c) => c.method === 'PATCH')!.body).toEqual({ status: 'SAVED' });
});

test('after Apply it asks whether to mark the job applied', async () => {
  const calls = mockApi({ ...routes([match()]), 'PATCH /api/matches/m1': { id: 'm1', status: 'APPLIED' } });
  renderWithClient(<Matches />);
  await openJob();
  await userEvent.click(await screen.findByRole('link', { name: 'Apply' }));
  await userEvent.click(screen.getByRole('button', { name: 'Yes, mark applied' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ status: 'APPLIED' }));
});

test('without a link it offers the e-mail address from the post', async () => {
  mockApi(routes([match({ job: { ...match().job, applyUrl: null }, contacts: { emails: ['hr@sample.test'], telegram: ['sample_hr'] } })]));
  renderWithClient(<Matches />);
  await openJob();
  const apply = await screen.findByRole('link', { name: 'Apply by e-mail' });
  expect(apply.getAttribute('href')).toMatch(/^mailto:hr@sample\.test\?subject=Application%3A%20Backend%20Developer$/);
  expect(screen.getByRole('link', { name: '@sample_hr' })).toHaveAttribute('href', 'https://t.me/sample_hr');
});

test('Draft application posts for the job and opens the application', async () => {
  window.location.hash = '';
  const calls = mockApi({ ...routes([match()]), 'POST /api/jobs/j1/application': { id: 'app1', status: 'DRAFT' } });
  renderWithClient(<Matches />);
  await openJob();
  await userEvent.click(await screen.findByRole('button', { name: 'Draft application' }));
  await waitFor(() => expect(window.location.hash).toBe('#applications/app1'));
  expect(calls.find((c) => c.method === 'POST')!.body).toEqual({});
});

test('a job with an application links to it', async () => {
  mockApi(routes([match({ applicationId: 'app9' })]));
  renderWithClient(<Matches />);
  await openJob();
  expect(await screen.findByRole('link', { name: 'Open application' })).toHaveAttribute('href', '#applications/app9');
  expect(screen.queryByRole('button', { name: 'Draft application' })).not.toBeInTheDocument();
});

test('shows the description on request', async () => {
  mockApi(routes([match()]));
  renderWithClient(<Matches />);
  await openJob();
  expect(screen.getByText('Build APIs with Node.js.')).toBeInTheDocument();
});

test('an empty list says what to do next', async () => {
  mockApi(routes([]));
  renderWithClient(<Matches />);
  expect(await screen.findByText("No strong matches (70+). Check All new.")).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'All new' }));
  expect(await screen.findByText(/No matches yet/)).toBeInTheDocument();
});

test('New asks for best matches (70+) by default and can widen', async () => {
  const calls = mockApi(routes([match()]));
  renderWithClient(<Matches />);
  await screen.findByText('Backend Developer');
  const matchUrls = () => calls.filter((c) => c.url.startsWith('/api/matches?')).map((c) => new URL(c.url, 'http://x').searchParams);
  expect(matchUrls()[0]!.get('minScore')).toBe('70');
  expect(matchUrls()[0]!.get('status')).toBe('NEW');
  expect(screen.getByRole('button', { name: 'Best matches (70+)' })).toHaveAttribute('aria-pressed', 'true');

  await userEvent.click(screen.getByRole('button', { name: 'All new' }));
  await waitFor(() => expect(matchUrls().some((p) => p.get('status') === 'NEW' && !p.has('minScore'))).toBe(true));
});

test('Possible asks the server for scores from 50 through 69', async () => {
  const strong = match({ id: 'hi', score: 88, job: { ...match().job, id: 'jhi', title: 'Strong Role' } });
  const possible = match({ id: 'mid', score: 62, job: { ...match().job, id: 'jmid', title: 'Maybe Role' } });
  const calls = mockApi({
    ...routes([strong, possible]),
    'GET /api/matches': (url: string) => url.includes('maxScore=69') ? { total: 1, items: [possible] } : { total: 1, items: [strong] },
  });
  renderWithClient(<Matches />);
  expect(await screen.findByText('Strong Role')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Possible (50–69)' }));
  expect(await screen.findByText('Maybe Role')).toBeInTheDocument();
  expect(screen.queryByText('Strong Role')).not.toBeInTheDocument();
  expect(calls.some((c) => c.url.includes('minScore=50') && c.url.includes('maxScore=69'))).toBe(true);
});

test('the score select still filters the other views', async () => {
  const calls = mockApi(routes([match({ status: 'SAVED' })]));
  renderWithClient(<Matches />);
  await userEvent.click(await screen.findByRole('button', { name: /Saved/ }));
  await userEvent.selectOptions(await screen.findByLabelText('Score at least'), '85');
  await waitFor(() => expect(calls.some((c) => c.url.includes('status=SAVED') && c.url.includes('minScore=85'))).toBe(true));
});

test('an ineligible job shows a Not eligible chip', async () => {
  mockApi(routes([
    match({ reasons: { fits: [], concerns: [], unknown: [], eligibility: 'ineligible' } }),
    match({ id: 'm2', job: { ...match().job, id: 'j2', title: 'Other Role' } }),
  ]));
  renderWithClient(<Matches />);
  expect(await screen.findByText('Other Role')).toBeInTheDocument();
  expect(screen.getAllByText('Not eligible')).toHaveLength(1);
});

test('does not repeat a fact and mutes a weak score', async () => {
  mockApi(routes([match({ score: 34, job: { ...match().job, location: 'Remote', workArrangement: 'Remote' } })]));
  renderWithClient(<Matches />);
  expect(await screen.findByLabelText('Match score 34 out of 100')).toHaveClass('score-weak');
  await openJob();
  expect(screen.getByText('Sample Software, Remote, Full-time')).toBeInTheDocument();
});

test('one set: no set tabs', async () => {
  mockApi(routes([match()]));
  renderWithClient(<Matches />);
  expect(await screen.findByText('Backend Developer')).toBeInTheDocument();
  expect(screen.queryByRole('tablist', { name: 'Criteria sets' })).not.toBeInTheDocument();
});

test('a stale score is labelled with the criteria that produced it', async () => {
  mockApi(routes([match({ stale: true, set: { id: 'set2', name: 'Remote', archived: false }, scoredBy: { id: 'set1', name: 'Old', archived: true, version: 3 } })]));
  renderWithClient(<Matches />);
  expect(await screen.findByLabelText('Previous score 88 out of 100, being updated')).toHaveClass('score-stale');
  await openJob();
  expect(screen.getByText('Updating score · last scored by Old (archived) v3')).toBeInTheDocument();
});

describe('with several criteria sets', () => {
  const several = {
    NEW: 8, SAVED: 0, APPLIED: 0, HIDDEN: 0,
    sets: [
      { id: 'set1', name: 'Local', archived: false, NEW: 1, SAVED: 0, APPLIED: 0, HIDDEN: 0 },
      { id: 'set2', name: 'Remote', archived: false, NEW: 7, SAVED: 0, APPLIED: 0, HIDDEN: 0 },
      { id: 'set3', name: 'Empty', archived: false, NEW: 0, SAVED: 0, APPLIED: 0, HIDDEN: 0 },
    ],
  };
  const bySet = (url: string) => {
    const set = new URL(url, 'http://x').searchParams.get('set');
    const items = set === 'set1' ? [match({ id: 'a', job: { ...match().job, id: 'ja', title: 'Local Accountant' } })]
      : set === 'set2' ? [match({ id: 'b', job: { ...match().job, id: 'jb', title: 'Remote Engineer' } })]
      : [];
    return { total: set === 'set2' ? 7 : items.length, items };
  };

  test('All groups jobs by set in set order, with a way to see all of a big set', async () => {
    const calls = mockApi({ 'GET /api/matches': bySet, 'GET /api/matches/counts': several });
    renderWithClient(<Matches />);
    const local = await screen.findByRole('region', { name: 'Local' });
    const remote = await screen.findByRole('region', { name: 'Remote' });
    expect(local.compareDocumentPosition(remote) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(await screen.findByText('Local Accountant')).toBeInTheDocument();
    expect(await screen.findByText('Remote Engineer')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Empty' })).not.toBeInTheDocument();
    expect(calls.filter((c) => c.url.startsWith('/api/matches?')).every((c) => /set=set[12]/.test(c.url))).toBe(true);

    await userEvent.click(screen.getByRole('button', { name: 'See all 7 in Remote' }));
    expect(screen.getByRole('tab', { name: /Remote/ })).toHaveAttribute('aria-selected', 'true');
  });

  test('a set tab lists only that set and shows its counts', async () => {
    const calls = mockApi({ 'GET /api/matches': bySet, 'GET /api/matches/counts': several });
    renderWithClient(<Matches />);
    await userEvent.click(await screen.findByRole('tab', { name: /Local/ }));
    expect(await screen.findByText('Local Accountant')).toBeInTheDocument();
    expect(screen.queryByText('Remote Engineer')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /New\s*1/ })).toBeInTheDocument();
    await waitFor(() => expect(calls.some((c) => c.url.includes('set=set1') && !c.url.includes('limit=5'))).toBe(true));
  });
});
