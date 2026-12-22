import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ASK_KEY } from '../chatApi';
import { mockApi, renderWithClient } from '../test-utils';
import { Dashboard } from './Dashboard';

const match = (id: string, title: string, score: number) => ({
  id, score, status: 'NEW', set: { id: 's1', name: 'Main', archived: false }, stale: false,
  scoredBy: { id: 's1', name: 'Main', archived: false, version: 1 },
  reasons: { fits: ['Node.js backend'], concerns: [], unknown: [] }, rejectedBy: null,
  job: { id: `j${id}`, title, company: 'Sample Software', location: 'Addis Ababa', employmentType: null, workArrangement: null, salaryText: null, deadline: null, deadlineText: null, applyUrl: 'https://jobs.test/1', description: 'Build APIs.', status: 'OPEN' },
  sightings: [{ channel: 'c', label: 'Afriwork', postUrl: 'https://t.me/c/1', postedAt: '2026-12-08T08:00:00Z' }],
  contacts: { emails: [], telegram: [] },
});

const routes = {
  'GET /api/matches': { total: 2, items: [match('a', 'Backend Developer', 88), match('b', 'Data Engineer', 62)] },
  'GET /api/runs': { running: false, nextCollectAt: null, aiCallsToday: {}, items: [] },
  'GET /api/applications/review-queue': { items: [{ id: 'app1', action: 'review', title: 'Backend Developer', company: 'Sample Software' }] },
  'GET /api/chat': { messages: [{ id: 'c1', role: 'assistant', text: 'x', provider: null, createdAt: '', proposals: [{ id: 'p1', kind: 'criteria', summary: 's', payload: {}, status: 'PENDING', error: null, resolvedAt: null }] }] },
};

test('shows best matches as cards and opens a job in the side panel', async () => {
  const calls = mockApi(routes);
  renderWithClient(<Dashboard />);
  expect(await screen.findByRole('button', { name: 'Backend Developer' })).toBeInTheDocument();
  expect(screen.getByText('88% match')).toBeInTheDocument();
  expect(calls.find((c) => c.url.startsWith('/api/matches?'))!.url).toContain('minScore=70');
  await userEvent.click(screen.getByRole('button', { name: 'Backend Developer' }));
  expect(screen.getByRole('dialog', { name: 'Backend Developer' })).toBeInTheDocument();
  expect(screen.getByText('Node.js backend')).toBeInTheDocument();
});

test('Possible requests the score range from the server', async () => {
  const calls = mockApi({
    ...routes,
    'GET /api/matches': (url: string) => url.includes('maxScore=69') ? { total: 1, items: [match('b', 'Data Engineer', 62)] } : routes['GET /api/matches'],
  });
  renderWithClient(<Dashboard />);
  await userEvent.click(await screen.findByRole('button', { name: 'Possible' }));
  expect(await screen.findByText('Data Engineer')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Backend Developer' })).not.toBeInTheDocument();
  expect(calls.some(c => c.url.includes('minScore=50') && c.url.includes('maxScore=69'))).toBe(true);
});

test('links directly to the browser review and shows changes waiting in chat', async () => {
  mockApi(routes);
  renderWithClient(<Dashboard />);
  expect(await screen.findByRole('link', { name: /Backend Developer\s*Ready for final review/ })).toHaveAttribute('href', '#applications/app1?focus=browser');
  expect(await screen.findByText('1 proposed change to review')).toBeInTheDocument();
});

test('offers cancellation and saved-work recovery for the displayed discovery run', async () => {
  let running = true;
  const calls = mockApi({ ...routes,
    'GET /api/runs': () => ({ ...routes['GET /api/runs'], running, discovery: {
      id: 'run-1', status: running ? 'running' : 'cancelled', stage: 'COLLECT', progress: { source: { label: 'Fixture jobs' }, totalSources: 2 },
      sources: [{ id: 's1', label: 'Earlier source', gap: true, newPosts: 0 }],
    } }),
    'POST /api/runs/run-1/cancel': () => { running = false; return { stopping: true }; },
    'POST /api/runs/run-1/resume': () => { running = true; return { started: true }; },
  });
  renderWithClient(<Dashboard />);
  expect(await screen.findByText('Fixture jobs')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Review source errors and coverage gaps' })).toHaveAttribute('href', '#sources');
  await userEvent.click(screen.getByRole('button', { name: 'Cancel run' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Resume saved work' }));
  await waitFor(() => expect(calls.filter(call => call.method === 'POST').map(call => call.url)).toEqual(['/api/runs/run-1/cancel', '/api/runs/run-1/resume']));
});

test('asking opens Chat with the question', async () => {
  mockApi(routes);
  renderWithClient(<Dashboard />);
  await userEvent.type(screen.getByLabelText('Ask the assistant'), 'Find remote Flutter jobs{Enter}');
  await waitFor(() => expect(window.location.hash).toBe('#chat'));
  expect(sessionStorage.getItem(ASK_KEY)).toBe('Find remote Flutter jobs');
  sessionStorage.clear();
  window.location.hash = '';
});
