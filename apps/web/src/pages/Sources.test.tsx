import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderWithClient } from '../test-utils';
import { Sources } from './Sources';

const channel = { id: 's1', type: 'telegram_channel', handle: 'freelance_ethio', label: 'Afriwork', enabled: true, jobHost: 'afriworket.com', titleFirstLine: false, companyAfterDivider: true, linkPattern: null, criteriaSetId: 'set1', lastCheckedAt: null, lastError: null, posts: 12 };
const site = { ...channel, id: 's2', type: 'website', handle: 'https://jobs.example/openings', label: 'Example Jobs', jobHost: null, companyAfterDivider: false, posts: 3 };
const runs = { running: false, nextCollectAt: null, aiCallsToday: {}, items: [] };

const routes = {
  'GET /api/sources': { items: [channel, site] },
  'GET /api/telegram/link': { linkCode: 'ab12cd34', linked: false, botUsername: 'sample_digest_bot', tokenSource: 'app', botError: null },
  'GET /api/runs': runs,
  'GET /api/posts/unparsed': { items: [] },
  'POST /api/sources': { ...channel, id: 's3', handle: 'sample_jobs', label: 'Sample Jobs' },
};

test('lists channels and websites separately', async () => {
  mockApi(routes);
  renderWithClient(<Sources />);
  expect(await screen.findByText('Afriwork')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('tab', { name: /Websites/ }));
  expect(screen.getByText('Example Jobs')).toBeInTheDocument();
  expect(screen.getByText(/jobs\.example · 3 pages read/)).toBeInTheDocument();
});

test('adds a channel from a t.me link', async () => {
  const calls = mockApi(routes);
  renderWithClient(<Sources />);
  await userEvent.type(await screen.findByLabelText(/Channel username/), 'https://t.me/sample_jobs');
  await userEvent.click(screen.getByRole('button', { name: 'Add channel' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ type: 'telegram_channel', handle: 'https://t.me/sample_jobs' }));
  expect(await screen.findByText(/Added Sample Jobs/)).toBeInTheDocument();
});

test('tests a website before adding it', async () => {
  const check = { ok: true, title: 'Example Jobs', links: ['https://jobs.example/jobs/1-a'], total: 7, how: 'auto', sample: { url: 'https://jobs.example/jobs/1-a', title: 'Data Analyst', company: 'Sample Bank', readBy: 'structured data' }, message: null };
  const calls = mockApi({ ...routes, 'POST /api/sources/test': check });
  renderWithClient(<Sources />);
  await userEvent.click(await screen.findByRole('tab', { name: 'Website' }));
  await userEvent.type(screen.getByLabelText(/Job listing page/), 'jobs.example/openings');
  await userEvent.type(screen.getByLabelText(/Job links contain/), '/jobs/');
  await userEvent.click(screen.getByRole('button', { name: 'Test' }));
  expect(await screen.findByText(/found 7 job links/)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Data Analyst' })).toBeInTheDocument();
  expect(calls.find((c) => c.url === '/api/sources/test')!.body).toEqual({ type: 'website', url: 'jobs.example/openings', linkPattern: '/jobs/' });
});

test('edits a channel’s job site', async () => {
  const calls = mockApi({ ...routes, 'PATCH /api/sources/s1': { ...channel, jobHost: 'example.com' } });
  renderWithClient(<Sources />);
  const edit = await screen.findAllByRole('button', { name: 'Edit' });
  await userEvent.click(edit[0]!);
  const host = screen.getByLabelText(/Job site domain/);
  await userEvent.clear(host);
  await userEvent.type(host, 'example.com');
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ label: 'Afriwork', jobHost: 'example.com', titleFirstLine: false, companyAfterDivider: true }));
});

test('switches a source off', async () => {
  const calls = mockApi({ ...routes, 'PATCH /api/sources/s1': { ...channel, enabled: false } });
  renderWithClient(<Sources />);
  await userEvent.click(await screen.findByRole('switch', { name: 'Read Afriwork' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ enabled: false }));
});

const set = (id: string, name: string, position: number) => ({ id, name, position, archived: false, criteriaId: `c-${id}`, version: 1, description: '', rules: { salaryNotStated: 'keep' }, sources: 1 });
const twoSets = { 'GET /api/criteria-sets': { items: [set('set1', 'Local', 0), set('set2', 'Remote', 1)] } };

test('with one criteria set there is no set menu', async () => {
  mockApi({ ...routes, 'GET /api/criteria-sets': { items: [set('set1', 'Default', 0)] } });
  renderWithClient(<Sources />);
  expect(await screen.findByText('Afriwork')).toBeInTheDocument();
  expect(screen.queryByLabelText('Criteria set for Afriwork')).not.toBeInTheDocument();
});

test('moves a source to another criteria set', async () => {
  const calls = mockApi({ ...routes, ...twoSets, 'PATCH /api/sources/s1': { ...channel, criteriaSetId: 'set2' } });
  renderWithClient(<Sources />);
  const menu = await screen.findByLabelText('Criteria set for Afriwork');
  expect(menu).toHaveValue('set1');
  await userEvent.selectOptions(menu, 'Remote');
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ criteriaSetId: 'set2' }));
});

test('adds a channel to the chosen criteria set', async () => {
  const calls = mockApi({ ...routes, ...twoSets });
  renderWithClient(<Sources />);
  await userEvent.selectOptions(await screen.findByLabelText('Criteria set for the new channel'), 'Remote');
  await userEvent.type(screen.getByLabelText(/Channel username/), 'sample_jobs');
  await userEvent.click(screen.getByRole('button', { name: 'Add channel' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ type: 'telegram_channel', handle: 'sample_jobs', criteriaSetId: 'set2' }));
});
