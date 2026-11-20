import { screen } from '@testing-library/react';
import { App } from './App';
import { mockApi, renderWithClient } from './test-utils';

test('shows the app name', () => {
  mockApi({ 'GET /api/matches': { total: 0, items: [] }, 'GET /api/runs': { running: false, nextCollectAt: null, aiCallsToday: {}, items: [] } });
  renderWithClient(<App />);
  expect(screen.getByRole('heading', { name: 'Job alerts' })).toBeInTheDocument();
});
