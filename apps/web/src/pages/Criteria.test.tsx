import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderWithClient } from '../test-utils';
import { Criteria } from './Criteria';

const set = (id: string, name: string, position: number, over: Record<string, unknown> = {}) => ({
  id, name, position, archived: false, criteriaId: `c-${id}`, version: 1, description: '', rules: { salaryNotStated: 'keep' }, sources: 1, ...over,
});
const local = set('set1', 'Local', 0, { description: 'Accountant roles in Addis' });
const remote = set('set2', 'Remote', 1, { description: 'Remote backend roles', sources: 2 });
const sources = {
  items: [
    { id: 's1', type: 'telegram_channel', handle: 'freelance_ethio', label: 'Afriwork', criteriaSetId: 'set1' },
    { id: 's2', type: 'website', handle: 'https://jobs.example/', label: 'Example Jobs', criteriaSetId: 'set2' },
  ],
};
const routes = (items: unknown[]) => ({ 'GET /api/criteria-sets': { items }, 'GET /api/sources': sources });

test('criteria preview shows scores for the set without saving', async () => {
  const calls = mockApi({
    ...routes([set('set1', 'Default', 0)]),
    'POST /api/criteria-sets/set1/preview': { reason: null, items: [{ jobId: 'j1', title: 'Backend Developer', company: 'Sample', score: 81, rejectedBy: null, reasons: { fits: ['backend'], concerns: [], unknown: [] } }] },
  });
  renderWithClient(<Criteria />);
  await userEvent.type(await screen.findByLabelText(/What are you looking for/), 'Backend roles');
  await userEvent.click(screen.getByRole('button', { name: 'Preview on this set’s jobs' }));
  expect(await screen.findByText('81')).toBeInTheDocument();
  expect(calls.some((c) => c.method === 'PUT')).toBe(false);
  expect(calls.find((c) => c.method === 'POST')!.body).toMatchObject({ description: 'Backend roles' });
});

test('a preview of a set without jobs says why', async () => {
  mockApi({ ...routes([set('set1', 'Default', 0)]), 'POST /api/criteria-sets/set1/preview': { items: [], reason: 'No sources use this set yet. Assign some under Sources.' } });
  renderWithClient(<Criteria />);
  await userEvent.click(await screen.findByRole('button', { name: 'Preview on this set’s jobs' }));
  expect(await screen.findByText(/No sources use this set yet/)).toBeInTheDocument();
});

test('saving sends the name, description and rules of the selected set', async () => {
  const calls = mockApi({ ...routes([set('set1', 'Default', 0)]), 'PUT /api/criteria-sets/set1': set('set1', 'Default', 0, { version: 2 }) });
  renderWithClient(<Criteria />);
  await userEvent.type(await screen.findByLabelText(/What are you looking for/), 'Backend roles');
  await userEvent.type(screen.getByLabelText(/Words that rule a job out/), 'sales, cashier');
  await userEvent.click(screen.getByRole('button', { name: 'Save Default' }));
  expect(await screen.findByText(/Saved/)).toBeInTheDocument();
  expect(calls.find((c) => c.method === 'PUT')!.body).toMatchObject({ name: 'Default', description: 'Backend roles', rules: { excludeWords: ['sales', 'cashier'], salaryNotStated: 'keep' } });
});

test('an hourly salary floor stays hourly when the set is saved', async () => {
  const rules = { salaryNotStated: 'keep', salaryFloor: { amount: 20, currency: 'USD', period: 'hour' } };
  const calls = mockApi({ ...routes([set('set1', 'Default', 0, { rules, version: 3 })]), 'PUT /api/criteria-sets/set1': set('set1', 'Default', 0, { rules, version: 4 }) });
  renderWithClient(<Criteria />);
  await userEvent.type(await screen.findByLabelText(/What are you looking for/), 'Backend roles');
  await userEvent.click(screen.getByRole('button', { name: 'Save Default' }));
  await screen.findByText(/Saved/);
  expect(calls.find((c) => c.method === 'PUT')!.body).toMatchObject({ expectedVersion: 3, rules: { salaryFloor: { amount: 20, currency: 'USD', period: 'hour' } } });
});

const putBody = (calls: { method: string; body: unknown }[]) => calls.find((c) => c.method === 'PUT')!.body as { rules: Record<string, unknown> };

test('job title keywords are saved as a clean list', async () => {
  const calls = mockApi({ ...routes([set('set1', 'Default', 0)]), 'PUT /api/criteria-sets/set1': set('set1', 'Default', 0) });
  renderWithClient(<Criteria />);
  await userEvent.type(await screen.findByLabelText(/Job titles must include/), ' developer, Engineer ,, DEVELOPER');
  await userEvent.click(screen.getByRole('button', { name: 'Save Default' }));
  await screen.findByText(/Saved/);
  expect(putBody(calls).rules.titleKeywords).toEqual(['developer', 'Engineer']);
});

test('saving keeps rule fields the page does not show', async () => {
  const rules = { salaryNotStated: 'keep', filterBeforeSave: true, someFutureRule: { a: 1 }, titleKeywords: ['designer'] };
  const calls = mockApi({ ...routes([set('set1', 'Default', 0, { rules })]), 'PUT /api/criteria-sets/set1': set('set1', 'Default', 0) });
  renderWithClient(<Criteria />);
  expect(await screen.findByLabelText(/Job titles must include/)).toHaveValue('designer');
  await userEvent.type(screen.getByLabelText(/Words that rule a job out/), 'sales');
  await userEvent.click(screen.getByRole('button', { name: 'Save Default' }));
  await screen.findByText(/Saved/);
  expect(putBody(calls).rules).toEqual({ salaryNotStated: 'keep', filterBeforeSave: true, someFutureRule: { a: 1 }, titleKeywords: ['designer'], excludeWords: ['sales'] });
});

test('the work-abroad toggle builds and removes remoteOutsideCountry', async () => {
  const calls = mockApi({ ...routes([set('set1', 'Default', 0)]), 'PUT /api/criteria-sets/set1': set('set1', 'Default', 0) });
  renderWithClient(<Criteria />);
  expect(screen.queryByLabelText(/Home country code/)).not.toBeInTheDocument();
  await userEvent.click(await screen.findByLabelText('Work abroad must be remote'));
  expect(screen.getByLabelText(/Home country code/)).toHaveValue('ET');
  await userEvent.type(screen.getByLabelText(/Local places/), 'Addis Ababa, addis ababa, Adama');
  await userEvent.click(screen.getByRole('button', { name: 'Save Default' }));
  await screen.findByText(/Saved/);
  expect(putBody(calls).rules.remoteOutsideCountry).toEqual({ countryCode: 'ET', localLocations: ['Addis Ababa', 'Adama'] });

  await userEvent.click(screen.getByLabelText('Work abroad must be remote'));
  await userEvent.click(screen.getByRole('button', { name: 'Save Default' }));
  await waitFor(() => expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(2));
  expect(calls.filter((c) => c.method === 'PUT')[1]!.body).toMatchObject({ rules: { salaryNotStated: 'keep' } });
  expect('remoteOutsideCountry' in (calls.filter((c) => c.method === 'PUT')[1]!.body as { rules: object }).rules).toBe(false);
});

test('ignore salary greys out the salary controls and is saved', async () => {
  const calls = mockApi({ ...routes([set('set1', 'Default', 0)]), 'PUT /api/criteria-sets/set1': set('set1', 'Default', 0) });
  renderWithClient(<Criteria />);
  const floor = await screen.findByLabelText('Lowest salary');
  const hide = screen.getByLabelText(/Hide jobs that do not state a salary/);
  expect(floor).toBeEnabled();
  await userEvent.click(screen.getByLabelText('Ignore salary'));
  expect(floor).toBeDisabled();
  expect(hide).toBeDisabled();
  expect(screen.getByText('Salary is shown but never hides or lowers a job.')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Save Default' }));
  await screen.findByText(/Saved/);
  expect(putBody(calls).rules.ignoreSalary).toBe(true);
});

test('switching sets shows that set’s criteria and sources', async () => {
  mockApi(routes([local, remote]));
  renderWithClient(<Criteria />);
  expect(await screen.findByDisplayValue('Accountant roles in Addis')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: /Remote\s*2 sources/ }));
  expect(await screen.findByDisplayValue('Remote backend roles')).toBeInTheDocument();
  expect(screen.getByText(/Example Jobs/)).toBeInTheDocument();
});

test('creates a set and reorders sets', async () => {
  const calls = mockApi({
    ...routes([local, remote]),
    'POST /api/criteria-sets': set('set3', 'NGO jobs', 2),
    'PUT /api/criteria-sets/order': { items: [remote, local] },
  });
  renderWithClient(<Criteria />);
  await userEvent.click(await screen.findByRole('button', { name: 'New set' }));
  await userEvent.type(screen.getByLabelText('Name of the new set'), 'NGO jobs');
  await userEvent.click(screen.getByRole('button', { name: 'Create' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ name: 'NGO jobs' }));
  await userEvent.click(screen.getByRole('button', { name: 'Move Remote up' }));
  await waitFor(() => expect(calls.find((c) => c.url === '/api/criteria-sets/order')?.body).toEqual({ ids: ['set2', 'set1'] }));
});

test('archiving asks where the sources go', async () => {
  const calls = mockApi({ ...routes([local, remote]), 'POST /api/criteria-sets/set1/archive': { items: [remote, { ...local, archived: true }] } });
  renderWithClient(<Criteria />);
  await userEvent.click(await screen.findByRole('button', { name: 'Archive set…' }));
  expect(screen.getByLabelText('Move sources to')).toHaveValue('set2');
  await userEvent.click(screen.getByRole('button', { name: 'Archive Local' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ moveSourcesTo: 'set2' }));
});

test('the only set cannot be archived, and archived sets are listed apart', async () => {
  mockApi(routes([set('set1', 'Default', 0), set('old', 'Old set', 1, { archived: true, version: 4 })]));
  renderWithClient(<Criteria />);
  expect(await screen.findByText(/only set, so it cannot be archived/)).toBeInTheDocument();
  expect(screen.getByText('Archived sets')).toBeInTheDocument();
  expect(screen.getByText(/Old set/)).toBeInTheDocument();
});
