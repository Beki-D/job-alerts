import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderWithClient } from '../test-utils';
import { Criteria } from './Criteria';

test('criteria preview shows scores without saving', async () => {
  const calls = mockApi({
    'GET /api/criteria': { version: 1, description: '', rules: { salaryNotStated: 'keep' } },
    'POST /api/criteria/preview': { items: [{ jobId: 'j1', title: 'Backend Developer', company: 'Sample', score: 81, rejectedBy: null, reasons: { fits: ['backend'], concerns: [], unknown: [] } }] },
  });
  renderWithClient(<Criteria />);
  await userEvent.type(await screen.findByLabelText(/What are you looking for/), 'Backend roles');
  await userEvent.click(screen.getByRole('button', { name: 'Preview on recent jobs' }));
  expect(await screen.findByText('81')).toBeInTheDocument();
  expect(calls.some((c) => c.method === 'PUT')).toBe(false);
  expect(calls.find((c) => c.method === 'POST')!.body).toMatchObject({ description: 'Backend roles' });
});

test('saving sends the description and rules', async () => {
  const calls = mockApi({
    'GET /api/criteria': { version: 1, description: '', rules: { salaryNotStated: 'keep' } },
    'PUT /api/criteria': { version: 2, description: 'Backend roles', rules: { salaryNotStated: 'keep' } },
  });
  renderWithClient(<Criteria />);
  await userEvent.type(await screen.findByLabelText(/What are you looking for/), 'Backend roles');
  await userEvent.type(screen.getByLabelText(/Words that rule a job out/), 'sales, cashier');
  await userEvent.click(screen.getByRole('button', { name: 'Save criteria' }));
  expect(await screen.findByText(/Saved/)).toBeInTheDocument();
  expect(calls.find((c) => c.method === 'PUT')!.body).toMatchObject({ description: 'Backend roles', rules: { excludeWords: ['sales', 'cashier'], salaryNotStated: 'keep' } });
});
