import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderWithClient } from '../test-utils';
import { Applications } from './Applications';

const app = (over: Record<string, unknown> = {}) => ({
  id: 'a1',
  status: 'DRAFT',
  coverLetter: 'Dear team, I build APIs.',
  keyPoints: [{ point: 'Five years of Node.js', source: 'cv' }, { point: 'Remote friendly', source: 'job' }],
  questions: [],
  instruction: null,
  draftedBy: 'Claude',
  editedAt: null,
  createdAt: '2026-12-01T08:00:00Z',
  updatedAt: '2026-12-02T08:00:00Z',
  cv: { id: 'cv1', label: 'Main CV' },
  job: { id: 'j1', title: 'Backend Developer', company: 'Sample Software', location: 'Addis Ababa', deadline: '2026-12-30', applyUrl: 'https://jobs.test/1', status: 'OPEN' },
  matchId: 'm1',
  score: 88,
  ...over,
});

const other = app({ id: 'a2', status: 'APPLIED', job: { ...app().job, id: 'j2', title: 'Data Analyst', company: 'Acme' }, score: null });
const cvs = { items: [{ id: 'cv1', label: 'Main CV', isDefault: true }, { id: 'cv2', label: 'Short CV', isDefault: false }] };

const routes = (selected = app()) => ({
  'GET /api/applications': { items: [selected, other] },
  'GET /api/applications/a1': selected,
  'GET /api/applications/a1/preparation': { preparation: null },
  'GET /api/applications/a1/routes': { items: [] },
  'GET /api/cvs': cvs,
});

beforeEach(() => {
  window.location.hash = '#applications/a1';
});

/** Wraps the fetch installed by mockApi: `handler` answers first, anything it returns undefined for falls through. */
function override(handler: (method: string, path: string) => Promise<Response> | undefined) {
  const base = globalThis.fetch;
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => handler(init?.method ?? 'GET', url.split('?')[0]!) ?? base(url, init));
}

test('lists applications and shows the one picked in the address', async () => {
  mockApi(routes());
  renderWithClient(<Applications />);
  expect(await screen.findByRole('heading', { name: 'Applications' })).toBeInTheDocument();
  const list = await screen.findByRole('list', { name: 'Applications' });
  expect(list).toHaveTextContent('Backend Developer');
  expect(list).toHaveTextContent('Data Analyst');
  expect(list).toHaveTextContent('Draft');
  expect(list).toHaveTextContent('Applied');
  expect(list).toHaveTextContent('Score 88');
  expect(await screen.findByLabelText('Application message')).toHaveValue('Dear team, I build APIs.');
  expect(screen.getByText('Written by Claude')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Open job' })).toHaveAttribute('href', 'https://jobs.test/1');
  expect(screen.getByText('Five years of Node.js')).toBeInTheDocument();
  expect(screen.getByText('CV', { selector: '.app-source' })).toBeInTheDocument();
  expect(screen.getByText('Job', { selector: '.app-source' })).toBeInTheDocument();
});

test('hands off the chosen route to the browser extension with the attachment choice', async () => {
  window.location.hash = '#applications/a1?focus=browser';
  const target = 'https://careers.example.com/jobs/backend';
  const calls = mockApi({ ...routes(), 'GET /api/applications/a1/routes': { items: [{ kind: 'website', url: target, label: 'Application link', evidence: 'Employer' }] },
    'POST /api/applications/a1/launch': { code: 'e'.repeat(32) } });
  const bridge = vi.spyOn(window, 'postMessage').mockImplementation((data: { type: string; requestId: string }) => {
    const checking = data.type === 'job-alerts:check-extension';
    if (!checking && data.type !== 'job-alerts:open-application') return;
    window.dispatchEvent(new MessageEvent('message', { source: window, origin: window.location.origin,
      data: { type: checking ? 'job-alerts:extension-status' : 'job-alerts:application-opened', requestId: data.requestId,
        result: checking ? { connected: true } : { opened: true, mode: 'approval' } } }));
  });
  try {
    renderWithClient(<Applications />);
    expect(await screen.findByText('Quick Apply connected')).toBeInTheDocument();
    expect(screen.queryByText('Pair a form manually')).toBeNull();
    await userEvent.click(screen.getByLabelText('Attach Main CV if the form accepts it'));
    await userEvent.click(screen.getByRole('button', { name: 'Open in Quick Apply' }));
    expect(await screen.findByText('Choose site access in the new browser tab.')).toBeInTheDocument();
    expect(calls.find(call => call.url.endsWith('/launch'))?.body).toEqual({ destination: target, attachCv: true });
  } finally { bridge.mockRestore(); }
});

test('keeps the direct application link available when the extension is missing', async () => {
  window.location.hash = '#applications/a1?focus=browser';
  const target = 'https://careers.example.com/jobs/backend';
  mockApi({ ...routes(), 'GET /api/applications/a1/routes': { items: [{ kind: 'website', url: target, label: 'Application link', evidence: 'Employer' }] } });
  const bridge = vi.spyOn(window, 'postMessage').mockImplementation((data: { type: string; requestId: string }) => {
    if (data.type !== 'job-alerts:check-extension') return;
    window.dispatchEvent(new MessageEvent('message', { source: window, origin: window.location.origin,
      data: { type: 'job-alerts:extension-status', requestId: data.requestId, result: { connected: false } } }));
  });
  try {
    renderWithClient(<Applications />);
    await screen.findByText(/Quick Apply extension required/);
    expect(screen.getByRole('button', { name: 'Open in Quick Apply' })).toBeDisabled();
    expect(screen.getByRole('link', { name: 'Open link directly' })).toHaveAttribute('href', target);
    expect(screen.queryByText('Pair a form manually')).toBeNull();
  } finally { bridge.mockRestore(); }
});

test('an empty list says what to do', async () => {
  window.location.hash = '#applications';
  mockApi({ 'GET /api/applications': { items: [] } });
  renderWithClient(<Applications />);
  expect(await screen.findByText('No applications yet. Use Draft application on a job.')).toBeInTheDocument();
});

test('the Drafts tab asks for drafts only', async () => {
  const calls = mockApi(routes());
  renderWithClient(<Applications />);
  await userEvent.click(await screen.findByRole('button', { name: 'Drafts' }));
  await waitFor(() => expect(calls.some((c) => c.url === '/api/applications?status=DRAFT')).toBe(true));
});

test('Save sends the edited letter and is disabled until it changes', async () => {
  const calls = mockApi({ ...routes(), 'PATCH /api/applications/a1': app({ coverLetter: 'New text', editedAt: '2026-12-03T08:00:00Z' }) });
  renderWithClient(<Applications />);
  const box = await screen.findByLabelText('Application message');
  const save = screen.getByRole('button', { name: 'Save' });
  expect(save).toBeDisabled();
  await userEvent.clear(box);
  await userEvent.type(box, 'New text');
  expect(save).toBeEnabled();
  await userEvent.click(save);
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ coverLetter: 'New text', expectedUpdatedAt: app().updatedAt }));
  expect(await screen.findByText('Written by Claude, edited by you')).toBeInTheDocument();
});

test('Redraft sends the instruction and CV, and shows Drafting… meanwhile', async () => {
  const calls = mockApi({ ...routes(), 'PATCH /api/applications/a1': app({ cv: cvs.items[1] }) });
  let finish: (r: Response) => void = () => undefined;
  override((method, path) =>
    method === 'POST' && path === '/api/jobs/j1/application'
      ? new Promise<Response>((resolve) => { finish = resolve; })
      : undefined);
  const base = globalThis.fetch;
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') calls.push({ method: 'POST', url, body: JSON.parse(String(init.body)) });
    return base(url, init);
  });
  renderWithClient(<Applications />);
  await screen.findByLabelText('Application message');
  await userEvent.selectOptions(await screen.findByLabelText('CV'), 'cv2');
  await userEvent.type(screen.getByLabelText('Instruction for the redraft'), 'shorter');
  await userEvent.click(screen.getByRole('button', { name: 'Redraft' }));
  expect(await screen.findByRole('button', { name: 'Drafting…' })).toBeDisabled();
  expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ instruction: 'shorter', cvId: 'cv2' });
  finish(new Response(JSON.stringify(app({ coverLetter: 'Shorter letter.' })), { status: 200, headers: { 'content-type': 'application/json' } }));
  await waitFor(() => expect(screen.getByLabelText('Application message')).toHaveValue('Shorter letter.'));
  expect(screen.getByRole('button', { name: 'Redraft' })).toBeEnabled();
});

test('a failed redraft shows the error message', async () => {
  mockApi(routes());
  override((method, path) =>
    method === 'POST' && path === '/api/jobs/j1/application'
      ? Promise.resolve(new Response(JSON.stringify({ message: 'No AI model could answer. Try again later.' }), { status: 503, headers: { 'content-type': 'application/json' } }))
      : undefined);
  renderWithClient(<Applications />);
  await screen.findByLabelText('Application message');
  await userEvent.click(screen.getByRole('button', { name: 'Redraft' }));
  expect(await screen.findByText('No AI model could answer. Try again later.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Redraft' })).toBeEnabled();
});

test('Mark applied sends the new status', async () => {
  const calls = mockApi({ ...routes(), 'PATCH /api/applications/a1': app({ status: 'APPLIED' }) });
  renderWithClient(<Applications />);
  await userEvent.click(await screen.findByRole('button', { name: 'Mark applied' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ status: 'APPLIED', expectedUpdatedAt: app().updatedAt }));
  expect(await screen.findByRole('button', { name: 'Undo applied' })).toBeInTheDocument();
});

test('collects missing facts on this application', async () => {
  const fixture = app({ questions: ['Your notice period', 'Your salary range'] });
  const calls = mockApi({ ...routes(fixture), 'PATCH /api/applications/a1': fixture });
  renderWithClient(<Applications />);
  await userEvent.type(await screen.findByLabelText('Your notice period'), 'Two weeks');
  expect(screen.getByLabelText('Your salary range')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(calls.find(c => c.method === 'PATCH')?.body).toMatchObject({
    answers: [{ question: 'Your notice period', answer: 'Two weeks' }],
  }));
});

test('reuses a past answer as an editable draft and saves only when requested', async () => {
  const fixture = app({ questions: ['Notice period'] });
  const calls = mockApi({ ...routes(fixture), 'PATCH /api/applications/a1': fixture,
    'GET /api/applications/submitted-answers': { nextPage: null, items: [{ question: 'Notice period', answer: 'Two weeks', applicationId: 'a2',
      appliedAt: '2026-12-04T13:00:00Z', job: { title: 'Data Analyst', company: 'Acme' } }] },
  });
  renderWithClient(<Applications />);
  await userEvent.click(await screen.findByRole('button', { name: 'Browse past answers' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Use this answer' }));
  expect(screen.getByLabelText('Notice period')).toHaveValue('Two weeks');
  expect(calls.some(call => call.method === 'PATCH')).toBe(false);
  await userEvent.type(screen.getByLabelText('Notice period'), ' after an offer');
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(calls.find(call => call.method === 'PATCH')?.body).toMatchObject({ answers: [{ question: 'Notice period', answer: 'Two weeks after an offer' }] }));
});

test('shows the browser checkpoint and allows saving its required text answer', async () => {
  const question = 'When can you start?';
  const calls = mockApi({ ...routes(), 'PATCH /api/applications/a1': app(),
    'GET /api/applications/a1/preparation': { preparation: {
      origin: 'https://jobs.test', status: 'needs_you', before: null,
      events: [{ id: 3, action: 'filled', at: '2026-12-11T13:00:00Z', detail: { reason: 'required_fields', filled: ['Email address'], missing: [question, 'Sensitive field'] } }],
    } },
  });
  renderWithClient(<Applications />);
  expect(await screen.findByText('Needs your input')).toBeInTheDocument();
  await userEvent.click(screen.getByText('Browser activity'));
  expect(screen.getByRole('list', { name: 'Browser activity' })).toHaveTextContent('Filled Email address');
  expect(screen.queryByLabelText('Sensitive field')).toBeNull();
  await userEvent.type(screen.getByLabelText(question), 'In two weeks');
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(calls.find(c => c.method === 'PATCH')?.body).toMatchObject({
    answers: [{ question, answer: 'In two weeks' }],
  }));
});
