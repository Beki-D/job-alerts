import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderWithClient } from '../test-utils';
import { Profile } from './Profile';

const profile = {
  knowledge: 'Five years of Node.js.',
  contact: { name: 'Abebe Kebede', email: 'abebe@example.com', phone: '+251911000000', location: 'Addis Ababa', links: [{ label: 'GitHub', url: 'https://github.com/abebe' }] },
  updatedAt: '2026-12-01T10:00:00.000Z',
};

const cv = (id: string, label: string, over: Record<string, unknown> = {}) => ({
  id, label, fileName: `${label}.pdf`, mimeType: 'application/pdf', size: 2048, textStatus: 'read', textLength: 900, isDefault: false, createdAt: '2026-12-01T10:00:00.000Z', ...over,
});
const main = cv('cv1', 'Main CV', { isDefault: true });
const scan = cv('cv2', 'Scanned CV', { textStatus: 'no_text', textLength: 0, size: 3 * 1024 * 1024 });

const base = (items: unknown[] = []) => ({ 'GET /api/profile': profile, 'GET /api/cvs': { items } });

test('loads and shows the saved profile', async () => {
  mockApi(base());
  renderWithClient(<Profile />);
  expect(await screen.findByLabelText('Name')).toHaveValue('Abebe Kebede');
  expect(screen.getByLabelText('Email')).toHaveValue('abebe@example.com');
  expect(screen.getByLabelText('Phone')).toHaveValue('+251911000000');
  expect(screen.getByLabelText('Location')).toHaveValue('Addis Ababa');
  expect(screen.getByLabelText('Link 1 label')).toHaveValue('GitHub');
  expect(screen.getByLabelText('Link 1 URL')).toHaveValue('https://github.com/abebe');
  expect(screen.getByLabelText('What should applications know about you?')).toHaveValue('Five years of Node.js.');
  expect(screen.getByRole('button', { name: 'Save profile' })).toBeDisabled();
  expect(await screen.findByText(/No CVs yet/)).toBeInTheDocument();
});

test('editing the knowledge enables Save and sends knowledge with contact', async () => {
  const calls = mockApi({ ...base(), 'PUT /api/profile': { ...profile, knowledge: 'Five years of Node.js. Open to remote.' } });
  renderWithClient(<Profile />);
  const box = await screen.findByLabelText('What should applications know about you?');
  await userEvent.type(box, ' Open to remote.');
  expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Save profile' }));
  expect(await screen.findByText('Saved')).toBeInTheDocument();
  expect(calls.find((c) => c.method === 'PUT')!.body).toEqual({ knowledge: 'Five years of Node.js. Open to remote.', contact: profile.contact, expectedUpdatedAt: profile.updatedAt });
  expect(screen.getByRole('button', { name: 'Save profile' })).toBeDisabled();
});

test('a change made elsewhere (chat) shows up in the form and is not overwritten by Save', async () => {
  const fromChat = { ...profile, knowledge: 'Five years of Node.js.\n\n- 3 years of Flutter', updatedAt: '2026-12-02T10:00:00.000Z' };
  const calls = mockApi({ ...base(), 'PUT /api/profile': fromChat });
  const { client } = renderWithClient(<Profile />);
  await screen.findByLabelText('Phone');
  client.setQueryData(['profile'], fromChat);
  expect(await screen.findByLabelText('What should applications know about you?')).toHaveValue(fromChat.knowledge);
  await userEvent.type(screen.getByLabelText('Phone'), '1');
  await userEvent.click(screen.getByRole('button', { name: 'Save profile' }));
  await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
  expect(calls.find((c) => c.method === 'PUT')!.body).toMatchObject({ knowledge: fromChat.knowledge, expectedUpdatedAt: fromChat.updatedAt });
});

test('a save error is shown', async () => {
  mockApi(base());
  renderWithClient(<Profile />);
  await userEvent.type(await screen.findByLabelText('Name'), 'x');
  await userEvent.click(screen.getByRole('button', { name: 'Save profile' }));
  expect(await screen.findByText(/no route PUT/)).toBeInTheDocument();
});

test('adds and removes link rows', async () => {
  const calls = mockApi({ ...base(), 'PUT /api/profile': profile });
  renderWithClient(<Profile />);
  await screen.findByLabelText('Link 1 label');
  await userEvent.click(screen.getByRole('button', { name: 'Add link' }));
  await userEvent.type(screen.getByLabelText('Link 2 label'), 'Portfolio');
  await userEvent.type(screen.getByLabelText('Link 2 URL'), 'https://abebe.dev');
  await userEvent.click(screen.getByRole('button', { name: 'Remove link 1' }));
  expect(screen.queryByLabelText('Link 2 label')).not.toBeInTheDocument();
  expect(screen.getByLabelText('Link 1 label')).toHaveValue('Portfolio');
  await userEvent.click(screen.getByRole('button', { name: 'Save profile' }));
  await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
  expect(calls.find((c) => c.method === 'PUT')!.body).toMatchObject({ contact: { links: [{ label: 'Portfolio', url: 'https://abebe.dev' }] } });
});

test('an empty link row does not count as a change', async () => {
  mockApi(base());
  renderWithClient(<Profile />);
  await screen.findByLabelText('Link 1 label');
  await userEvent.click(screen.getByRole('button', { name: 'Add link' }));
  expect(screen.getByRole('button', { name: 'Save profile' })).toBeDisabled();
});

test('lists CVs with the default badge and the no-text note', async () => {
  mockApi(base([main, scan]));
  renderWithClient(<Profile />);
  const first = (await screen.findByText('Main CV')).closest('li')!;
  expect(within(first).getByText('Default')).toBeInTheDocument();
  expect(within(first).queryByRole('button', { name: 'Make default' })).not.toBeInTheDocument();
  expect(within(first).queryByText(/No text could be read/)).not.toBeInTheDocument();
  expect(within(first).getByText(/2 KB/)).toBeInTheDocument();
  const second = screen.getByText('Scanned CV').closest('li')!;
  expect(within(second).queryByText('Default')).not.toBeInTheDocument();
  expect(within(second).getByText(/3\.0 MB/)).toBeInTheDocument();
  expect(within(second).getByText('No text could be read from this file. Paste the CV text under Text so drafts can use it.')).toBeInTheDocument();
  const open = within(second).getByRole('link', { name: 'Open file' });
  expect(open).toHaveAttribute('href', '/api/cvs/cv2/file');
  expect(open).toHaveAttribute('target', '_blank');
  expect(open).toHaveAttribute('rel', expect.stringContaining('noopener'));
});

test('Make default sends the change', async () => {
  const calls = mockApi({ ...base([main, scan]), 'PATCH /api/cvs/cv2': { ...scan, isDefault: true } });
  renderWithClient(<Profile />);
  const row = (await screen.findByText('Scanned CV')).closest('li')!;
  await userEvent.click(within(row).getByRole('button', { name: 'Make default' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ makeDefault: true }));
});

test('Remove asks first, then deletes', async () => {
  const calls = mockApi({ ...base([main, scan]), 'DELETE /api/cvs/cv2': null });
  const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
  vi.stubGlobal('confirm', confirm);
  renderWithClient(<Profile />);
  const row = (await screen.findByText('Scanned CV')).closest('li')!;
  await userEvent.click(within(row).getByRole('button', { name: 'Remove' }));
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
  await userEvent.click(within(row).getByRole('button', { name: 'Remove' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'DELETE')?.url).toBe('/api/cvs/cv2'));
});

test('uploads a CV with a name from the file, as base64', async () => {
  const calls = mockApi({ ...base(), 'POST /api/cvs': main });
  renderWithClient(<Profile />);
  await screen.findByText(/No CVs yet/);
  expect(screen.getByRole('button', { name: 'Upload' })).toBeDisabled();
  expect(screen.getByLabelText('Use as default')).toBeChecked();
  await userEvent.upload(screen.getByLabelText('CV file'), new File(['hello'], 'backend-cv.pdf', { type: 'application/pdf' }));
  expect(screen.getByLabelText('CV name')).toHaveValue('backend-cv');
  await userEvent.clear(screen.getByLabelText('CV name'));
  await userEvent.type(screen.getByLabelText('CV name'), 'Backend CV');
  await userEvent.click(screen.getByRole('button', { name: 'Upload' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'POST')).toBeDefined());
  expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ label: 'Backend CV', fileName: 'backend-cv.pdf', data: 'aGVsbG8=', makeDefault: true });
  await waitFor(() => expect(screen.getByLabelText('CV name')).toHaveValue(''));
});

test('rejects a file over 10 MB without uploading', async () => {
  const calls = mockApi({ ...base(), 'POST /api/cvs': main });
  renderWithClient(<Profile />);
  await screen.findByText(/No CVs yet/);
  const big = new File(['x'], 'huge.pdf', { type: 'application/pdf' });
  Object.defineProperty(big, 'size', { value: 11 * 1024 * 1024 });
  await userEvent.upload(screen.getByLabelText('CV file'), big);
  expect(screen.getByText(/The limit is 10 MB/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Upload' })).toBeDisabled();
  expect(calls.some((c) => c.method === 'POST')).toBe(false);
});

test('the text editor loads and saves a CV’s text', async () => {
  const calls = mockApi({
    ...base([scan]),
    'GET /api/cvs/cv2': { ...scan, text: 'Old text' },
    'PATCH /api/cvs/cv2': { ...scan, textStatus: 'edited', textLength: 12 },
  });
  renderWithClient(<Profile />);
  const row = (await screen.findByText('Scanned CV')).closest('li')!;
  await userEvent.click(within(row).getByRole('button', { name: 'Text' }));
  const box = await within(row).findByLabelText('Text of Scanned CV');
  expect(box).toHaveValue('Old text');
  expect(within(row).getByRole('button', { name: 'Save text' })).toBeDisabled();
  await userEvent.type(box, ' and more');
  await userEvent.click(within(row).getByRole('button', { name: 'Save text' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ text: 'Old text and more' }));
  expect(await within(row).findByText('Saved')).toBeInTheDocument();
});
