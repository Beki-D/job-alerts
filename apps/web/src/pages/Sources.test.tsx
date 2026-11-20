import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderWithClient } from '../test-utils';
import { Sources } from './Sources';

const routes = {
  'GET /api/sources': { items: [{ id: 's1', handle: 'freelance_ethio', label: 'Afriwork', enabled: true, lastCheckedAt: null, lastError: null, posts: 12 }] },
  'GET /api/telegram/link': { linkCode: 'ab12cd34', linked: false, botUsername: 'sample_digest_bot' },
  'POST /api/sources': { id: 's2', handle: 'sample_jobs', label: 'sample_jobs', enabled: true, lastCheckedAt: null, lastError: null, posts: 0 },
};

test('adds a channel from a t.me link', async () => {
  const calls = mockApi(routes);
  renderWithClient(<Sources />);
  expect(await screen.findByText('Afriwork')).toBeInTheDocument();
  await userEvent.type(screen.getByLabelText(/Channel/), 'https://t.me/sample_jobs');
  await userEvent.click(screen.getByRole('button', { name: 'Add channel' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ handle: 'https://t.me/sample_jobs' }));
});

test('shows how to link Telegram', async () => {
  mockApi(routes);
  renderWithClient(<Sources />);
  expect(await screen.findByText('/start ab12cd34')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: '@sample_digest_bot' })).toHaveAttribute('href', 'https://t.me/sample_digest_bot');
});

test('counts posts in plain English', async () => {
  mockApi({ ...routes, 'GET /api/sources': { items: [{ ...routes['GET /api/sources'].items[0], posts: 1 }] } });
  renderWithClient(<Sources />);
  expect(await screen.findByText(/1 post read$/)).toBeInTheDocument();
});
