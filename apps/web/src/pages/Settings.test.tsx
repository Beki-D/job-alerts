import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderWithClient } from '../test-utils';
import { Settings } from './Settings';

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

test('shows how to link the digest bot', async () => {
  mockApi(routes);
  renderWithClient(<Settings />);
  expect(await screen.findByText('/start ab12cd34')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: '@sample_digest_bot' })).toHaveAttribute('href', 'https://t.me/sample_digest_bot');
});

test('connects a bot from a token entered in the app', async () => {
  const linked = { linkCode: 'ab12cd34', linked: false, botUsername: 'new_bot', tokenSource: 'app', botError: null };
  const calls = mockApi({ ...routes, 'GET /api/telegram/link': { linkCode: 'ab12cd34', linked: false, botUsername: null, tokenSource: null, botError: null }, 'PUT /api/telegram/bot': linked });
  renderWithClient(<Settings />);
  await userEvent.type(await screen.findByLabelText('Bot token'), '123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
  await userEvent.click(screen.getByRole('button', { name: 'Connect bot' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ token: '123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' }));
});

