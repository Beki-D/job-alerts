import { BadRequestException, ConflictException } from '@nestjs/common';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { AiUnavailable } from '../ai/ai.port';
import type { AiService } from '../ai/ai.service';
import { CriteriaSetService } from '../criteria/criteria-sets.service';
import type { MatcherService } from '../matching/matcher.service';
import type { SourcesService } from '../sources/sources.service';
import { testPrisma, wipe } from '../testing/db';
import { defaultSet } from '../testing/factories';
import type { ChatInput, ChatOutput, ProposalDraft } from './chat.task';
import { ChatService } from './chat.service';
import { addFact, looksSecret } from './proposals';

const prisma = testPrisma();
const sets = new CriteriaSetService(prisma);

const draft = (over: Partial<ProposalDraft>): ProposalDraft => ({
  kind: 'knowledge_add', summary: 'Do something', setId: null, description: null, rulesJson: null, sourceType: null,
  sourceHandle: null, sourceLabel: null, knowledgeText: null, knowledgeFind: null, ...over,
});

interface Harness {
  chat: ChatService;
  userId: string;
  inputs: ChatInput[];
  added: unknown[];
  rescored: number;
  answer(out: ChatOutput | Error): void;
  failSources(err: Error): void;
}

async function setup(): Promise<Harness> {
  const user = await prisma.user.create({ data: { name: 'U' } });
  await defaultSet(prisma, user.id);
  let next: ChatOutput | Error = { reply: 'ok', proposals: [] };
  let sourceError: Error | null = null;
  const h = { inputs: [] as ChatInput[], added: [] as unknown[], rescored: 0 } as Harness;
  const ai = {
    runWithMeta: async (_task: unknown, input: ChatInput) => {
      h.inputs.push(input);
      if (next instanceof Error) throw next;
      return { result: next, provider: 'fake', model: 'm', by: 'fake:m' };
    },
  } as unknown as AiService;
  const sources = {
    add: async (raw: unknown) => {
      if (sourceError) throw sourceError;
      h.added.push(raw);
      return {};
    },
  } as unknown as SourcesService;
  const matcher = {
    matchPending: async () => {
      h.rescored++;
      return { scored: 0, rejected: 0, remaining: 0 };
    },
  } as unknown as MatcherService;
  h.chat = new ChatService(prisma, ai, sets, sources, matcher);
  h.userId = user.id;
  h.answer = (out) => {
    next = out;
  };
  h.failSources = (err) => {
    sourceError = err;
  };
  return h;
}

const proposalOf = async (h: Harness, d: ProposalDraft) => {
  h.answer({ reply: 'Here is a suggestion.', proposals: [d] });
  const [, assistant] = await h.chat.send(h.userId, 'please');
  return assistant!.proposals;
};

describe('ChatService', () => {
  beforeEach(() => wipe(prisma));
  afterAll(() => prisma.$disconnect());

  it('stores both messages, passes history and context to the model, and records who answered', async () => {
    const h = await setup();
    await prisma.profile.create({ data: { userId: h.userId, knowledge: 'I am a backend developer.' } });
    h.answer({ reply: 'Hello!', proposals: [] });
    const [user, assistant] = await h.chat.send(h.userId, 'hi there');
    expect(user).toMatchObject({ role: 'user', text: 'hi there', provider: null, proposals: [] });
    expect(assistant).toMatchObject({ role: 'assistant', text: 'Hello!', provider: 'fake:m' });
    expect(h.inputs[0]!.message).toBe('hi there');
    expect(h.inputs[0]!.history).toEqual([]);
    expect(h.inputs[0]!.context.knowledge).toBe('I am a backend developer.');
    expect(h.inputs[0]!.context.sets[0]).toMatchObject({ name: 'Default' });

    await h.chat.send(h.userId, 'second');
    expect(h.inputs[1]!.history.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect((await h.chat.list(h.userId)).map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
  });

  it('sends at most the last 20 messages as history and lists the last 100', async () => {
    const h = await setup();
    const base = Date.now() - 1_000_000;
    await prisma.chatMessage.createMany({
      data: Array.from({ length: 120 }, (_, i) => ({ userId: h.userId, role: i % 2 ? 'assistant' : 'user', text: `m${i}`, createdAt: new Date(base + i * 1000) })),
    });
    await h.chat.send(h.userId, 'new');
    expect(h.inputs[0]!.history).toHaveLength(20);
    expect(h.inputs[0]!.history[0]!.text).toBe('m100');
    expect(h.inputs[0]!.history[19]!.text).toBe('m119');
    const list = await h.chat.list(h.userId);
    expect(list).toHaveLength(100);
    expect(list[99]!.role).toBe('assistant');
  });

  it('keeps the person message and answers 503 when no model can answer', async () => {
    const h = await setup();
    h.answer(new AiUnavailable(['gemini: not configured', 'ollama: down']));
    await expect(h.chat.send(h.userId, 'hello')).rejects.toMatchObject({
      status: 503,
      message: 'No AI model could answer right now: gemini: not configured; ollama: down',
    });
    const list = await h.chat.list(h.userId);
    expect(list.map((m) => [m.role, m.text])).toEqual([['user', 'hello']]);
  });

  it('drops invalid proposals, keeps valid ones (at most 3) and stores them PENDING', async () => {
    const h = await setup();
    const { set } = await defaultSet(prisma, h.userId);
    h.answer({
      reply: 'Suggestions.',
      proposals: [
        draft({ kind: 'criteria', summary: 'Unknown set', setId: '00000000-0000-4000-8000-000000000000', description: 'x' }),
        draft({ kind: 'criteria', summary: 'Bad rules', setId: set.id, rulesJson: '{"salaryFloor":{"amount":-1}}' }),
        draft({ kind: 'criteria', summary: 'Not JSON', setId: set.id, rulesJson: 'nope' }),
        draft({ kind: 'criteria', summary: 'Nothing', setId: set.id }),
        draft({ kind: 'add_source', summary: 'Bad handle', sourceType: 'telegram_channel', sourceHandle: 'no' }),
        draft({ kind: 'add_source', summary: 'Bad url', sourceType: 'website', sourceHandle: 'not a url' }),
        draft({ kind: 'knowledge_add', summary: 'Empty', knowledgeText: '  ' }),
        draft({ kind: 'knowledge_replace', summary: 'Missing find', knowledgeFind: 'absent', knowledgeText: 'x' }),
        draft({ kind: 'knowledge_add', summary: '  ', knowledgeText: 'No summary' }),
        draft({ kind: 'knowledge_add', summary: 'One', knowledgeText: 'Fact one' }),
        draft({ kind: 'knowledge_add', summary: 'Two', knowledgeText: 'Fact two' }),
        draft({ kind: 'knowledge_add', summary: 'Three', knowledgeText: 'Fact three' }),
        draft({ kind: 'knowledge_add', summary: 'Four', knowledgeText: 'Fact four' }),
      ],
    });
    const [, assistant] = await h.chat.send(h.userId, 'go');
    expect(assistant!.proposals.map((p) => [p.summary, p.status])).toEqual([['One', 'PENDING'], ['Two', 'PENDING'], ['Three', 'PENDING']]);
    expect(await prisma.chatProposal.count()).toBe(3);
  });

  it('trims the summary to 200 characters', async () => {
    const h = await setup();
    const [p] = await proposalOf(h, draft({ summary: `  ${'a'.repeat(300)}  `, knowledgeText: 'Fact' }));
    expect(p!.summary).toBe('a'.repeat(200));
  });

  it('stores a criteria proposal with the set name and the values before', async () => {
    const h = await setup();
    const { set } = await defaultSet(prisma, h.userId);
    await sets.update(h.userId, set.id, { description: 'Backend roles', rules: { salaryNotStated: 'hide' } });
    const [p] = await proposalOf(h, draft({
      kind: 'criteria', summary: 'Remote only', setId: set.id, description: 'Remote backend roles',
      rulesJson: JSON.stringify({ workArrangements: ['Remote'], salaryNotStated: 'keep' }),
    }));
    expect(p).toMatchObject({ kind: 'criteria', status: 'PENDING', error: null, resolvedAt: null });
    expect(p!.payload).toEqual({
      setId: set.id, setName: 'Default', description: 'Remote backend roles', rules: { workArrangements: ['Remote'], salaryNotStated: 'keep' },
      before: { description: 'Backend roles', rules: { salaryNotStated: 'hide' } },
    });
  });

  it('stores add_source payloads normalised, with the set name when a set is given', async () => {
    const h = await setup();
    const { set } = await defaultSet(prisma, h.userId);
    h.answer({
      reply: 'r',
      proposals: [
        draft({ kind: 'add_source', summary: 'Channel', sourceType: 'telegram_channel', sourceHandle: 'https://t.me/Sample_Jobs', sourceLabel: 'Sample', setId: set.id }),
        draft({ kind: 'add_source', summary: 'Site', sourceType: 'website', sourceHandle: 'example.com/jobs#top' }),
      ],
    });
    const [, assistant] = await h.chat.send(h.userId, 'add');
    expect(assistant!.proposals.map((p) => p.payload)).toEqual([
      { type: 'telegram_channel', handle: 'Sample_Jobs', label: 'Sample', criteriaSetId: set.id, setName: 'Default' },
      { type: 'website', url: 'https://example.com/jobs' },
    ]);
  });

  it('drops an add_source proposal for a source that already exists', async () => {
    const h = await setup();
    await prisma.source.create({ data: { handle: 'sample_jobs', label: 'Sample' } });
    expect(await proposalOf(h, draft({ kind: 'add_source', summary: 'Dup', sourceType: 'telegram_channel', sourceHandle: '@Sample_Jobs' }))).toEqual([]);
  });

  it('rejects knowledge text that looks like a secret', async () => {
    const h = await setup();
    for (const text of ['My card is 4111 1111 1111 1111', 'my card 4111-1111-1111-1111', 'IBAN GB82WEST12345698765432', 'GB82 WEST 1234 5698 7654 32', 'My password is hunter22', 'PIN: 4821']) {
      expect(await proposalOf(h, draft({ kind: 'knowledge_add', summary: 's', knowledgeText: text })), text).toEqual([]);
    }
    expect(await proposalOf(h, draft({ kind: 'knowledge_add', summary: 's', knowledgeText: 'I have 5 years of experience since 2019' }))).toHaveLength(1);
    expect(looksSecret('Call me on 0911223344')).toBe(false);
    await prisma.profile.create({ data: { userId: h.userId, knowledge: 'I live in Addis.' } });
    expect(await proposalOf(h, draft({ kind: 'knowledge_replace', summary: 's', knowledgeFind: 'Addis', knowledgeText: 'password: abc' }))).toEqual([]);
  });

  it('applies a criteria change as a new version and re-scores', async () => {
    const h = await setup();
    const { set } = await defaultSet(prisma, h.userId);
    const [p] = await proposalOf(h, draft({ kind: 'criteria', summary: 'Remote', setId: set.id, description: 'Remote roles', rulesJson: '{"locations":["Addis"]}' }));
    const applied = await h.chat.apply(h.userId, p!.id);
    expect(applied).toMatchObject({ id: p!.id, status: 'APPLIED', error: null });
    expect(applied.resolvedAt).toEqual(expect.any(String));
    const latest = await prisma.criteria.findFirstOrThrow({ where: { setId: set.id }, orderBy: { version: 'desc' } });
    expect(latest).toMatchObject({ version: 2, description: 'Remote roles' });
    expect(latest.rules).toEqual({ locations: ['Addis'], salaryNotStated: 'keep' });
    expect(h.rescored).toBe(1);
  });

  it('keeps the other half of a criteria change when only the description is proposed', async () => {
    const h = await setup();
    const { set } = await defaultSet(prisma, h.userId);
    await sets.update(h.userId, set.id, { rules: { excludeWords: ['intern'], salaryNotStated: 'keep' } });
    const [p] = await proposalOf(h, draft({ kind: 'criteria', summary: 'Desc', setId: set.id, description: 'New words' }));
    await h.chat.apply(h.userId, p!.id);
    const latest = await prisma.criteria.findFirstOrThrow({ where: { setId: set.id }, orderBy: { version: 'desc' } });
    expect(latest).toMatchObject({ description: 'New words', rules: { excludeWords: ['intern'], salaryNotStated: 'keep' } });
  });

  it('fails a criteria proposal whose set was archived meanwhile (400, FAILED with the message)', async () => {
    const h = await setup();
    const { set } = await defaultSet(prisma, h.userId);
    const other = await sets.create(h.userId, { name: 'Other' });
    const [p] = await proposalOf(h, draft({ kind: 'criteria', summary: 'x', setId: set.id, description: 'New' }));
    await sets.archive(h.userId, set.id, other.id);
    await expect(h.chat.apply(h.userId, p!.id)).rejects.toBeInstanceOf(BadRequestException);
    const row = await prisma.chatProposal.findUniqueOrThrow({ where: { id: p!.id } });
    expect(row.status).toBe('FAILED');
    expect(row.error).toMatch(/no longer exists or is archived/);
    expect(row.resolvedAt).not.toBeNull();
  });

  it('adds a knowledge fact under a new heading, then dedupes the same text', async () => {
    const h = await setup();
    await prisma.profile.create({ data: { userId: h.userId, knowledge: '# About me\n\nBackend developer.\n' } });
    const [first] = await proposalOf(h, draft({ kind: 'knowledge_add', summary: 'Add', knowledgeText: 'I speak Amharic and English' }));
    await h.chat.apply(h.userId, first!.id);
    const after = (await prisma.profile.findUniqueOrThrow({ where: { userId: h.userId } })).knowledge;
    expect(after).toBe('# About me\n\nBackend developer.\n\n## Facts shared in chat\n\n- I speak Amharic and English\n');

    const [same] = await proposalOf(h, draft({ kind: 'knowledge_add', summary: 'Again', knowledgeText: 'I speak Amharic and English' }));
    expect((await h.chat.apply(h.userId, same!.id)).status).toBe('APPLIED');
    expect((await prisma.profile.findUniqueOrThrow({ where: { userId: h.userId } })).knowledge).toBe(after);

    const [more] = await proposalOf(h, draft({ kind: 'knowledge_add', summary: 'More', knowledgeText: 'I prefer remote work' }));
    await h.chat.apply(h.userId, more!.id);
    expect((await prisma.profile.findUniqueOrThrow({ where: { userId: h.userId } })).knowledge).toBe(
      '# About me\n\nBackend developer.\n\n## Facts shared in chat\n\n- I speak Amharic and English\n- I prefer remote work\n',
    );
  });

  it('creates the profile when there is none', async () => {
    const h = await setup();
    const [p] = await proposalOf(h, draft({ kind: 'knowledge_add', summary: 'Add', knowledgeText: 'I have a driving licence' }));
    await h.chat.apply(h.userId, p!.id);
    expect((await prisma.profile.findUniqueOrThrow({ where: { userId: h.userId } })).knowledge).toBe('## Facts shared in chat\n\n- I have a driving licence\n');
  });

  it('inserts a fact at the end of its section when more headings follow', () => {
    const k = 'Intro\n\n## Facts shared in chat\n\n- one\n\n## Other\n\nstuff\n';
    expect(addFact(k, 'two')).toBe('Intro\n\n## Facts shared in chat\n\n- one\n- two\n\n## Other\n\nstuff\n');
    expect(addFact('## Facts shared in chat', 'x')).toBe('## Facts shared in chat\n\n- x');
  });

  it('adds a fact that only appears inside a longer one, but not an exact repeat', () => {
    const k = '## Facts shared in chat\n\n- I know JavaScript well\n';
    expect(addFact(k, 'I know Java')).toBe('## Facts shared in chat\n\n- I know JavaScript well\n- I know Java\n');
    expect(addFact(k, 'I know JavaScript well')).toBe(k);
  });

  it('replaces knowledge text only while it still occurs exactly once', async () => {
    const h = await setup();
    await prisma.profile.create({ data: { userId: h.userId, knowledge: 'I live in Addis.\nI have 3 years of experience.' } });
    const [p] = await proposalOf(h, draft({ kind: 'knowledge_replace', summary: 'Update', knowledgeFind: '3 years', knowledgeText: '5 years' }));
    expect(p!.payload).toEqual({ find: '3 years', replace: '5 years' });
    // The text is now there twice: applying must fail.
    await prisma.profile.update({ where: { userId: h.userId }, data: { knowledge: 'I live in Addis.\n3 years here, 3 years there.' } });
    await expect(h.chat.apply(h.userId, p!.id)).rejects.toBeInstanceOf(BadRequestException);
    expect(await prisma.chatProposal.findUniqueOrThrow({ where: { id: p!.id } })).toMatchObject({ status: 'FAILED', error: expect.stringMatching(/exactly once/) });

    await prisma.profile.update({ where: { userId: h.userId }, data: { knowledge: 'I live in Addis.\nI have 3 years of experience.' } });
    const [q] = await proposalOf(h, draft({ kind: 'knowledge_replace', summary: 'Update', knowledgeFind: '3 years', knowledgeText: '5 years' }));
    expect((await h.chat.apply(h.userId, q!.id)).status).toBe('APPLIED');
    expect((await prisma.profile.findUniqueOrThrow({ where: { userId: h.userId } })).knowledge).toBe('I live in Addis.\nI have 5 years of experience.');
  });

  it('drops a replace proposal whose text is missing or ambiguous in the knowledge', async () => {
    const h = await setup();
    await prisma.profile.create({ data: { userId: h.userId, knowledge: 'cat and cat' } });
    expect(await proposalOf(h, draft({ kind: 'knowledge_replace', summary: 's', knowledgeFind: 'cat', knowledgeText: 'dog' }))).toEqual([]);
    expect(await proposalOf(h, draft({ kind: 'knowledge_replace', summary: 's', knowledgeFind: 'bird', knowledgeText: 'dog' }))).toEqual([]);
  });

  it('adds a source through SourcesService; a failure marks the proposal FAILED with the message', async () => {
    const h = await setup();
    const { set } = await defaultSet(prisma, h.userId);
    const [p] = await proposalOf(h, draft({ kind: 'add_source', summary: 'Add', sourceType: 'telegram_channel', sourceHandle: 'sample_jobs', sourceLabel: 'Sample', setId: set.id }));
    await h.chat.apply(h.userId, p!.id);
    expect(h.added).toEqual([{ type: 'telegram_channel', handle: 'sample_jobs', label: 'Sample', criteriaSetId: set.id }]);

    const [site] = await proposalOf(h, draft({ kind: 'add_source', summary: 'Add', sourceType: 'website', sourceHandle: 'https://example.com/jobs' }));
    h.failSources(new BadRequestException('The page could not be read.'));
    await expect(h.chat.apply(h.userId, site!.id)).rejects.toMatchObject({ status: 400, message: 'The page could not be read.' });
    expect(await prisma.chatProposal.findUniqueOrThrow({ where: { id: site!.id } })).toMatchObject({ status: 'FAILED', error: 'The page could not be read.' });

    const [dup] = await proposalOf(h, draft({ kind: 'add_source', summary: 'Add', sourceType: 'telegram_channel', sourceHandle: 'other_jobs' }));
    h.failSources(new ConflictException('@other_jobs is already a source.'));
    await expect(h.chat.apply(h.userId, dup!.id)).rejects.toMatchObject({ status: 409 });
    expect(await prisma.chatProposal.findUniqueOrThrow({ where: { id: dup!.id } })).toMatchObject({ status: 'FAILED', error: '@other_jobs is already a source.' });
  });

  it('leaves the proposal pending on an unexpected error', async () => {
    const h = await setup();
    const [p] = await proposalOf(h, draft({ kind: 'add_source', summary: 'Add', sourceType: 'telegram_channel', sourceHandle: 'sample_jobs' }));
    h.failSources(new Error('boom'));
    await expect(h.chat.apply(h.userId, p!.id)).rejects.toThrow('boom');
    expect((await prisma.chatProposal.findUniqueOrThrow({ where: { id: p!.id } })).status).toBe('PENDING');
  });

  it('applies a proposal only once, and dismisses only pending ones', async () => {
    const h = await setup();
    h.answer({ reply: 'r', proposals: [draft({ summary: 'A', knowledgeText: 'Fact A' }), draft({ summary: 'B', knowledgeText: 'Fact B' })] });
    const [a, b] = (await h.chat.send(h.userId, 'x'))[1]!.proposals;
    await h.chat.apply(h.userId, a!.id);
    await expect(h.chat.apply(h.userId, a!.id)).rejects.toMatchObject({ status: 409 });
    await expect(h.chat.dismiss(h.userId, a!.id)).rejects.toMatchObject({ status: 409 });
    const dismissed = await h.chat.dismiss(h.userId, b!.id);
    expect(dismissed).toMatchObject({ status: 'DISMISSED', resolvedAt: expect.any(String) });
    await expect(h.chat.apply(h.userId, b!.id)).rejects.toMatchObject({ status: 409 });
    expect((await prisma.profile.findUniqueOrThrow({ where: { userId: h.userId } })).knowledge).not.toContain('Fact B');
  });

  it('does not touch another person\'s proposals', async () => {
    const h = await setup();
    const [p] = await proposalOf(h, draft({ knowledgeText: 'Fact' }));
    const other = await prisma.user.create({ data: { name: 'Other' } });
    await expect(h.chat.apply(other.id, p!.id)).rejects.toMatchObject({ status: 404 });
    await expect(h.chat.dismiss(other.id, '00000000-0000-4000-8000-000000000000')).rejects.toMatchObject({ status: 404 });
  });

  it('clears the whole conversation, proposals included', async () => {
    const h = await setup();
    await proposalOf(h, draft({ knowledgeText: 'Fact' }));
    await h.chat.clear(h.userId);
    expect(await prisma.chatMessage.count()).toBe(0);
    expect(await prisma.chatProposal.count()).toBe(0);
  });
});
