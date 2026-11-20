import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderWithClient } from '../test-utils';
import { Matches } from './Matches';

const match = (over: Record<string, unknown> = {}) => ({
  id: 'm1',
  score: 88,
  status: 'NEW',
  reasons: { fits: ['Node.js backend'], concerns: ['On-site only'], unknown: ['salary not stated'] },
  rejectedBy: null,
  job: { id: 'j1', title: 'Backend Developer', company: 'Sample Software', location: 'Addis Ababa', employmentType: 'Full-time', workArrangement: null, salaryText: null, deadline: null, deadlineText: null, applyUrl: 'https://jobs.test/1', description: '', status: 'OPEN' },
  sightings: [{ channel: 'freelance_ethio', label: 'Afriwork', postUrl: 'https://t.me/freelance_ethio/9', postedAt: '2026-11-20T08:00:00Z' }],
  ...over,
});

const runs = { running: false, nextCollectAt: null, aiCallsToday: {}, items: [] };

test('Matches renders reasons and deadline unknown', async () => {
  mockApi({ 'GET /api/matches': { total: 1, items: [match()] }, 'GET /api/runs': runs });
  renderWithClient(<Matches />);
  expect(await screen.findByText('Backend Developer')).toBeInTheDocument();
  expect(screen.getByText('88')).toBeInTheDocument();
  expect(screen.getByText('Node.js backend')).toBeInTheDocument();
  expect(screen.getByText('On-site only')).toBeInTheDocument();
  expect(screen.getByText('salary not stated')).toBeInTheDocument();
  expect(screen.getByText('Deadline unknown')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /apply/i })).toHaveAttribute('href', 'https://jobs.test/1');
  expect(screen.getByRole('link', { name: 'Afriwork' })).toHaveAttribute('href', 'https://t.me/freelance_ethio/9');
});

test('shows days left and flags a close deadline', async () => {
  const soon = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  mockApi({ 'GET /api/matches': { total: 1, items: [match({ job: { ...match().job, deadline: soon } })] }, 'GET /api/runs': runs });
  renderWithClient(<Matches />);
  const deadline = await screen.findByText(/days? left/);
  expect(deadline).toHaveClass('deadline-soon');
});

test('status button calls PATCH', async () => {
  const calls = mockApi({ 'GET /api/matches': { total: 1, items: [match()] }, 'GET /api/runs': runs, 'PATCH /api/matches/m1': { id: 'm1', status: 'SAVED' } });
  renderWithClient(<Matches />);
  await userEvent.click(await screen.findByRole('button', { name: 'Save' }));
  await waitFor(() => expect(calls.some((c) => c.method === 'PATCH' && c.url === '/api/matches/m1')).toBe(true));
  expect(calls.find((c) => c.method === 'PATCH')!.body).toEqual({ status: 'SAVED' });
});

test('an empty list says what to do next', async () => {
  mockApi({ 'GET /api/matches': { total: 0, items: [] }, 'GET /api/runs': runs });
  renderWithClient(<Matches />);
  expect(await screen.findByText(/No matches yet/)).toBeInTheDocument();
});

test('does not repeat a fact and mutes a weak score', async () => {
  mockApi({
    'GET /api/matches': { total: 1, items: [match({ score: 34, job: { ...match().job, location: 'Remote', workArrangement: 'Remote' } })] },
    'GET /api/runs': runs,
  });
  renderWithClient(<Matches />);
  expect(await screen.findByText('Sample Software, Remote, Full-time')).toBeInTheDocument();
  expect(screen.getByText('34')).toHaveClass('score-weak');
});
