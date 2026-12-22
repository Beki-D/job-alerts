import { screen, within } from '@testing-library/react';
import { App } from './App';
import { mockApi, renderWithClient } from './test-utils';

const routes = {
  'GET /api/applications': { items: [] },
  'GET /api/chat': { messages: [] },
  'GET /api/matches': { total: 0, items: [] },
  'GET /api/matches/counts': { NEW: 0, SAVED: 0, APPLIED: 0, HIDDEN: 0, sets: [] },
  'GET /api/runs': { running: false, nextCollectAt: null, aiCallsToday: {}, items: [] },
};

test('opens on the Dashboard with the app name, the pages and Check now', async () => {
  mockApi(routes);
  renderWithClient(<App />);
  expect(screen.getByRole('heading', { name: /Job alerts/ })).toBeInTheDocument();
  const sidebar = screen.getByRole('complementary');
  expect(within(sidebar).getAllByRole('link').map((a) => a.textContent)).toEqual(['Dashboard', 'Jobs', 'Applications', 'Chat', 'Sources', 'Profile', 'Settings']);
  expect(await screen.findByRole('heading', { name: 'What’s your next move?' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Check now' })).toBeInTheDocument();
});

test('old addresses open the matching page', async () => {
  window.location.hash = '#channels';
  mockApi({ ...routes, 'GET /api/sources': { items: [] }, 'GET /api/telegram/link': { linkCode: null, linked: false, botUsername: null }, 'GET /api/posts/unparsed': { items: [] } });
  renderWithClient(<App />);
  expect(await screen.findByRole('heading', { name: 'Sources' })).toBeInTheDocument();
  window.location.hash = '';
});

test('criteria sets open as a tab of Sources', async () => {
  window.location.hash = '#criteria';
  mockApi({ ...routes, 'GET /api/criteria-sets': { items: [] } });
  renderWithClient(<App />);
  expect(await screen.findByRole('tab', { name: 'Criteria sets' })).toHaveAttribute('aria-selected', 'true');
  expect(within(screen.getByRole('complementary')).getByRole('link', { name: 'Sources' })).toHaveAttribute('aria-current', 'page');
  window.location.hash = '';
});

test('#applications/<id> opens the Applications page', async () => {
  window.location.hash = '#applications/abc';
  mockApi({ ...routes, 'GET /api/applications': { items: [] }, 'GET /api/applications/abc': { message: 'gone' }, 'GET /api/cvs': { items: [] } });
  renderWithClient(<App />);
  expect(await screen.findByRole('heading', { name: 'Applications' })).toBeInTheDocument();
  window.location.hash = '';
});
