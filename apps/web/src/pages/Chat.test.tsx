import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ChatMessageItem, ProposalItem } from '../chatApi';
import { mockApi, renderWithClient } from '../test-utils';
import { Chat } from './Chat';

const rules = { salaryNotStated: 'keep' as const, locations: ['Addis Ababa'], excludeWords: ['intern'] };

function proposal(over: Partial<ProposalItem> = {}): ProposalItem {
  return {
    id: 'p1',
    kind: 'knowledge_add',
    summary: 'Note your start date',
    payload: { text: 'I can start in two weeks' },
    status: 'PENDING',
    error: null,
    resolvedAt: null,
    ...over,
  };
}

function message(over: Partial<ChatMessageItem> = {}): ChatMessageItem {
  return { id: 'm1', role: 'assistant', text: 'Here is a suggestion.', provider: 'gemini', createdAt: '2026-12-10T10:00:00Z', proposals: [], ...over };
}

const user = (id: string, text: string): ChatMessageItem => ({ id, role: 'user', text, provider: null, createdAt: '2026-12-10T09:59:00Z', proposals: [] });

/** A history that changes after a POST, so refetches show the result. */
function chatRoutes(initial: ChatMessageItem[], extra: Record<string, unknown> = {}) {
  let messages = initial;
  const routes = {
    'GET /api/chat': () => ({ messages }),
    'POST /api/chat': (_url: string, init?: RequestInit) => {
      const { text } = JSON.parse(String(init?.body)) as { text: string };
      const added = [user('u2', text), message({ id: 'm2', text: 'Done, anything else?' })];
      messages = [...messages, ...added];
      return { messages: added };
    },
    'DELETE /api/chat': () => {
      messages = [];
      return null;
    },
    ...extra,
  };
  return { routes, set: (m: ChatMessageItem[]) => (messages = m) };
}

afterEach(() => vi.restoreAllMocks());

test('renders history with a pending proposal card', async () => {
  mockApi(chatRoutes([user('u1', 'Remember my start date'), message({ proposals: [proposal()] })]).routes);
  renderWithClient(<Chat />);
  expect(await screen.findByText('Here is a suggestion.')).toBeInTheDocument();
  expect(screen.getByText('by gemini')).toBeInTheDocument();
  expect(screen.getByText('Add to profile')).toBeInTheDocument();
  expect(screen.getByText('Note your start date')).toBeInTheDocument();
  expect(screen.getByText('I can start in two weeks')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Apply' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Dismiss' })).toBeInTheDocument();
});

test('apply posts to /apply and shows Applied after refetch', async () => {
  const state = chatRoutes([message({ proposals: [proposal()] })]);
  const calls = mockApi({
    ...state.routes,
    'POST /api/chat/proposals/p1/apply': () => {
      state.set([message({ proposals: [proposal({ status: 'APPLIED' })] })]);
      return proposal({ status: 'APPLIED' });
    },
  });
  renderWithClient(<Chat />);
  await userEvent.click(await screen.findByRole('button', { name: 'Apply' }));
  expect(await screen.findByText('Applied')).toBeInTheDocument();
  expect(calls.some((c) => c.method === 'POST' && c.url === '/api/chat/proposals/p1/apply')).toBe(true);
  expect(screen.queryByRole('button', { name: 'Apply' })).not.toBeInTheDocument();
});

test('dismiss posts to /dismiss and shows Dismissed', async () => {
  const state = chatRoutes([message({ proposals: [proposal()] })]);
  const calls = mockApi({
    ...state.routes,
    'POST /api/chat/proposals/p1/dismiss': () => {
      state.set([message({ proposals: [proposal({ status: 'DISMISSED' })] })]);
      return proposal({ status: 'DISMISSED' });
    },
  });
  renderWithClient(<Chat />);
  await userEvent.click(await screen.findByRole('button', { name: 'Dismiss' }));
  expect(await screen.findByText('Dismissed')).toBeInTheDocument();
  expect(calls.some((c) => c.url === '/api/chat/proposals/p1/dismiss')).toBe(true);
});

test('criteria card shows before/after and the rule diff', async () => {
  const criteria = proposal({
    kind: 'criteria',
    summary: 'Exclude internships',
    payload: {
      setId: 's1',
      setName: 'Default',
      description: 'Developer roles, no internships',
      rules: { ...rules, excludeWords: ['intern', 'internship'], salaryFloor: { amount: 30000, currency: 'ETB', period: 'month' } },
      before: { description: 'Developer roles', rules },
    },
  });
  mockApi(chatRoutes([message({ proposals: [criteria] })]).routes);
  renderWithClient(<Chat />);
  expect(await screen.findByText('Preferences change')).toBeInTheDocument();
  expect(screen.getByText('Set: Default')).toBeInTheDocument();
  expect(screen.getByText('Before')).toBeInTheDocument();
  expect(screen.getByText('Developer roles')).toBeInTheDocument();
  expect(screen.getByText('After')).toBeInTheDocument();
  expect(screen.getByText('Developer roles, no internships')).toBeInTheDocument();
  expect(screen.getByText('Excluded words: intern → intern, internship')).toBeInTheDocument();
  expect(screen.getByText('Salary floor: not set → 30000 ETB per month')).toBeInTheDocument();
  expect(screen.queryByText(/Locations:/)).not.toBeInTheDocument();
});

test('add source and replace cards show their details', async () => {
  const source = proposal({ id: 'p2', kind: 'add_source', summary: 'Follow a channel', payload: { type: 'telegram_channel', handle: 'sample_jobs', label: 'Sample Jobs', setName: 'Remote' } });
  const replace = proposal({ id: 'p3', kind: 'knowledge_replace', summary: 'Fix city', payload: { find: 'Lives in Adama', replace: 'Lives in Addis Ababa' } });
  mockApi(chatRoutes([message({ proposals: [source, replace] })]).routes);
  renderWithClient(<Chat />);
  expect(await screen.findByText('New source')).toBeInTheDocument();
  expect(screen.getByText('Telegram @sample_jobs')).toBeInTheDocument();
  expect(screen.getByText('Label: Sample Jobs')).toBeInTheDocument();
  expect(screen.getByText('Set: Remote')).toBeInTheDocument();
  expect(screen.getByText('Edit profile')).toBeInTheDocument();
  expect(screen.getByText('Lives in Adama')).toBeInTheDocument();
  expect(screen.getByText('Lives in Addis Ababa')).toBeInTheDocument();
});

test('a failed proposal shows its error', async () => {
  mockApi(chatRoutes([message({ proposals: [proposal({ status: 'FAILED', error: 'The set was archived' })] })]).routes);
  renderWithClient(<Chat />);
  expect(await screen.findByText('Could not apply: The set was archived')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Apply' })).not.toBeInTheDocument();
});

test('sending posts the text and shows the reply', async () => {
  const calls = mockApi(chatRoutes([message()]).routes);
  renderWithClient(<Chat />);
  await userEvent.type(await screen.findByLabelText('Message'), 'Hello there');
  await userEvent.click(screen.getByRole('button', { name: 'Send' }));
  await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ text: 'Hello there' }));
  expect(await screen.findByText('Done, anything else?')).toBeInTheDocument();
  expect(screen.getByText('Hello there')).toBeInTheDocument();
  expect(screen.getByLabelText('Message')).toHaveValue('');
});

test('shows the user text and a placeholder while waiting', async () => {
  let release: () => void = () => {};
  const state = chatRoutes([message()]);
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    if (method === 'POST') await new Promise<void>((r) => (release = r));
    const route = state.routes[`${method} ${url}` as keyof typeof state.routes] as (u: string, i?: RequestInit) => unknown;
    return new Response(JSON.stringify(route(url, init)), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  renderWithClient(<Chat />);
  await userEvent.type(await screen.findByLabelText('Message'), 'Slow question{Enter}');
  expect(await screen.findByText('Thinking…')).toBeInTheDocument();
  expect(screen.getByText('Slow question')).toBeInTheDocument();
  expect(screen.getByLabelText('Message')).toBeDisabled();
  release();
  expect(await screen.findByText('Done, anything else?')).toBeInTheDocument();
  expect(screen.queryByText('Thinking…')).not.toBeInTheDocument();
});

test('shows the error when no model answers and reloads the list', async () => {
  const state = chatRoutes([message()]);
  let posted = false;
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      posted = true;
      state.set([message(), user('u2', 'Anyone there?')]);
      return new Response(JSON.stringify({ message: 'No AI model answered. Try again soon.' }), { status: 503 });
    }
    return new Response(JSON.stringify({ messages: posted ? [message(), user('u2', 'Anyone there?')] : [message()] }), { status: 200 });
  });
  renderWithClient(<Chat />);
  await userEvent.type(await screen.findByLabelText('Message'), 'Anyone there?');
  await userEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(await screen.findByText('No AI model answered. Try again soon.')).toBeInTheDocument();
  expect(await screen.findByText('Anyone there?')).toBeInTheDocument();
  expect(screen.queryByText('Thinking…')).not.toBeInTheDocument();
});

test('Enter sends and Shift+Enter adds a line', async () => {
  const calls = mockApi(chatRoutes([message()]).routes);
  renderWithClient(<Chat />);
  const box = await screen.findByLabelText('Message');
  await userEvent.type(box, 'first{Shift>}{Enter}{/Shift}second');
  expect(box).toHaveValue('first\nsecond');
  expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
  await userEvent.type(box, '{Enter}');
  await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ text: 'first\nsecond' }));
});

test('clear chat confirms, deletes and refetches', async () => {
  const calls = mockApi(chatRoutes([message()]).routes);
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  renderWithClient(<Chat />);
  await screen.findByText('Here is a suggestion.');
  await userEvent.click(screen.getByRole('button', { name: 'Clear chat' }));
  expect(confirm).toHaveBeenCalled();
  await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.url === '/api/chat')).toBe(true));
  expect(await screen.findByText(/Try one of these/)).toBeInTheDocument();
  expect(screen.queryByText('Here is a suggestion.')).not.toBeInTheDocument();
});

test('clear chat does nothing when not confirmed', async () => {
  const calls = mockApi(chatRoutes([message()]).routes);
  vi.spyOn(window, 'confirm').mockReturnValue(false);
  renderWithClient(<Chat />);
  await screen.findByText('Here is a suggestion.');
  await userEvent.click(screen.getByRole('button', { name: 'Clear chat' }));
  expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
});

test('an example prompt fills the composer', async () => {
  mockApi(chatRoutes([]).routes);
  renderWithClient(<Chat />);
  const list = await screen.findByText(/Try one of these/);
  await userEvent.click(within(list.parentElement as HTMLElement).getByRole('button', { name: 'Add a set for remote Flutter jobs' }));
  expect(screen.getByLabelText('Message')).toHaveValue('Add a set for remote Flutter jobs');
});

test('sends a question asked on the Dashboard when it opens', async () => {
  sessionStorage.setItem('job-alerts.ask', 'Find remote Flutter jobs');
  const calls = mockApi({ 'GET /api/chat': { messages: [] }, 'POST /api/chat': { messages: [] } });
  renderWithClient(<Chat />);
  await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ text: 'Find remote Flutter jobs' }));
  expect(sessionStorage.getItem('job-alerts.ask')).toBeNull();
});
