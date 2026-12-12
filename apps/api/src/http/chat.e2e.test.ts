import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AiUnavailable } from '../ai/ai.port';
import { AiService } from '../ai/ai.service';
import type { ChatInput, ChatOutput, ProposalDraft } from '../chat/chat.task';
import { MatcherService } from '../matching/matcher.service';
import { seed } from '../seed/seed-data';
import { createTestApp } from '../testing/app';
import { testPrisma, wipe } from '../testing/db';

const prisma = testPrisma();
let app: INestApplication;
const http = () => request(app.getHttpServer());
const draft = (over: Partial<ProposalDraft>): ProposalDraft => ({
  kind: 'knowledge_add', summary: 'Do something', setId: null, description: null, rulesJson: null, sourceType: null,
  sourceHandle: null, sourceLabel: null, knowledgeText: null, knowledgeFind: null, ...over,
});

let next: ChatOutput | Error = { reply: 'ok', proposals: [] };
let rescored = 0;
let lastContext: ChatInput['context'] | undefined;
const PAGE = '<title>Example Jobs</title><a href="/jobs/101-data-analyst">A</a><a href="/jobs/102-driver">B</a>';

describe('Chat API', () => {
  beforeAll(async () => {
    app = await createTestApp({ 'https://example.com/jobs': PAGE });
    const ai = app.get(AiService);
    ai.runWithMeta = (async (_task: unknown, input: ChatInput) => {
      lastContext = input.context;
      if (next instanceof Error) throw next;
      return { result: next, provider: 'fake', model: 'm', by: 'fake:m' };
    }) as unknown as AiService['runWithMeta'];
    app.get(MatcherService).matchPending = async () => {
      rescored++;
      return { scored: 0, rejected: 0, remaining: 0 };
    };
  });
  beforeEach(async () => {
    await wipe(prisma);
    await seed(prisma);
    next = { reply: 'ok', proposals: [] };
    rescored = 0;
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  const defaultSetId = async () => (await prisma.criteriaSet.findFirstOrThrow({ where: { archivedAt: null }, orderBy: { position: 'asc' } })).id;

  it('keeps a job chat separate and supplies its real application state', async () => {
    const user = await prisma.user.findFirstOrThrow();
    const job = await prisma.job.create({ data: { title: 'Fixture Developer', description: 'Job context.', language: 'en', mergeKey: 'job-context' } });
    await prisma.application.create({ data: { userId: user.id, jobId: job.id, status: 'APPLIED', outcome: 'INTERVIEW' } });
    const opened = await http().post('/api/chat/threads').send({ jobId: job.id }).expect(201);
    const thread = opened.body.id;
    expect((await http().post('/api/chat/threads').send({ jobId: job.id })).body.id).toBe(thread);
    await http().post('/api/chat').send({ text: 'What is my application status?', thread }).expect(200);
    expect(lastContext?.jobs).toMatchObject({ job: { title: job.title }, application: { status: 'APPLIED', outcome: 'INTERVIEW' } });
    expect((await http().get('/api/chat')).body.messages).toHaveLength(0);
    expect((await http().get(`/api/chat?thread=${thread}`)).body.messages).toHaveLength(2);
  });

  it('starts empty, then returns the stored user and assistant messages oldest first', async () => {
    expect((await http().get('/api/chat')).body).toEqual({ messages: [] });
    next = { reply: 'Hello there', proposals: [] };
    const res = await http().post('/api/chat').send({ text: '  hi  ' });
    expect(res.status).toBe(200);
    expect(res.body.messages).toHaveLength(2);
    expect(res.body.messages[0]).toMatchObject({ role: 'user', text: 'hi', provider: null, proposals: [] });
    expect(res.body.messages[1]).toMatchObject({ role: 'assistant', text: 'Hello there', provider: 'fake:m', proposals: [] });
    expect(res.body.messages[1].createdAt).toEqual(expect.any(String));
    expect((await http().get('/api/chat')).body.messages.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant']);
  });

  it('validates the body', async () => {
    expect((await http().post('/api/chat').send({ text: '   ' })).status).toBe(400);
    expect((await http().post('/api/chat').send({})).status).toBe(400);
    expect((await http().post('/api/chat').send({ text: 'a'.repeat(4001) })).status).toBe(400);
  });

  it('answers 503 with the causes and keeps the user message when no model can answer', async () => {
    next = new AiUnavailable(['gemini: not configured']);
    const res = await http().post('/api/chat').send({ text: 'hello' });
    expect(res.status).toBe(503);
    expect(res.body.message).toBe('No AI model could answer right now: gemini: not configured');
    const list = (await http().get('/api/chat')).body.messages;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ role: 'user', text: 'hello' });
  });

  it('returns proposals with the contract shape, applies a criteria change and a knowledge fact', async () => {
    const setId = await defaultSetId();
    next = {
      reply: 'Two suggestions.',
      proposals: [
        draft({ kind: 'criteria', summary: 'Remote only', setId, description: 'Remote roles', rulesJson: '{"workArrangements":["Remote"]}' }),
        draft({ kind: 'knowledge_add', summary: 'Note Amharic', knowledgeText: 'I speak Amharic' }),
      ],
    };
    const sent = await http().post('/api/chat').send({ text: 'remote only please' });
    const [criteria, fact] = sent.body.messages[1].proposals;
    expect(criteria).toEqual({
      id: expect.any(String), kind: 'criteria', summary: 'Remote only', status: 'PENDING', error: null, resolvedAt: null,
      payload: { setId, setName: 'Default', description: 'Remote roles', rules: { workArrangements: ['Remote'], salaryNotStated: 'keep' }, before: { description: '', rules: { salaryNotStated: 'keep' } } },
    });
    expect(fact.payload).toEqual({ text: 'I speak Amharic' });
    expect(await prisma.criteria.count()).toBe(1);

    const applied = await http().post(`/api/chat/proposals/${criteria.id}/apply`);
    expect(applied.status).toBe(200);
    expect(applied.body).toMatchObject({ id: criteria.id, status: 'APPLIED', error: null, resolvedAt: expect.any(String) });
    expect(await prisma.criteria.findFirstOrThrow({ where: { setId }, orderBy: { version: 'desc' } })).toMatchObject({ version: 2, description: 'Remote roles' });
    expect(rescored).toBe(1);

    expect((await http().post(`/api/chat/proposals/${fact.id}/apply`)).status).toBe(200);
    expect((await prisma.profile.findFirstOrThrow()).knowledge).toBe('## Facts shared in chat\n\n- I speak Amharic\n');

    const listed = (await http().get('/api/chat')).body.messages[1].proposals;
    expect(listed.map((p: { status: string }) => p.status)).toEqual(['APPLIED', 'APPLIED']);
  });

  it('applies an add_source proposal through the real sources service; a duplicate is FAILED with 409', async () => {
    next = { reply: 'r', proposals: [draft({ kind: 'add_source', summary: 'Add site', sourceType: 'website', sourceHandle: 'https://example.com/jobs' })] };
    const [site] = (await http().post('/api/chat').send({ text: 'add it' })).body.messages[1].proposals;
    expect((await http().post(`/api/chat/proposals/${site.id}/apply`)).status).toBe(200);
    expect(await prisma.source.findUnique({ where: { handle: 'https://example.com/jobs' } })).toMatchObject({ type: 'website', label: 'Example Jobs' });

    // Proposed before the source existed, applied after it did.
    await prisma.source.delete({ where: { handle: 'https://example.com/jobs' } });
    const [again] = (await http().post('/api/chat').send({ text: 'again' })).body.messages[1].proposals;
    await prisma.source.create({ data: { type: 'website', handle: 'https://example.com/jobs', label: 'X' } });
    const dup = await http().post(`/api/chat/proposals/${again.id}/apply`);
    expect(dup.status).toBe(409);
    expect(dup.body.message).toMatch(/already a source/);
    expect(await prisma.chatProposal.findUniqueOrThrow({ where: { id: again.id } })).toMatchObject({ status: 'FAILED', error: expect.stringMatching(/already a source/) });
  });

  it('answers 400 and marks FAILED when a source cannot be read', async () => {
    next = { reply: 'r', proposals: [draft({ kind: 'add_source', summary: 'Add', sourceType: 'website', sourceHandle: 'https://unreachable.example/jobs' })] };
    const [p] = (await http().post('/api/chat').send({ text: 'add' })).body.messages[1].proposals;
    const res = await http().post(`/api/chat/proposals/${p.id}/apply`);
    expect(res.status).toBe(400);
    expect(res.body.message).toEqual(expect.any(String));
    const row = await prisma.chatProposal.findUniqueOrThrow({ where: { id: p.id } });
    expect(row.status).toBe('FAILED');
    expect(row.error).toBe(res.body.message);
  });

  it('answers 409 when a proposal is applied or dismissed twice, and dismisses a pending one', async () => {
    next = { reply: 'r', proposals: [draft({ summary: 'A', knowledgeText: 'Fact A' }), draft({ summary: 'B', knowledgeText: 'Fact B' })] };
    const [a, b] = (await http().post('/api/chat').send({ text: 'x' })).body.messages[1].proposals;
    expect((await http().post(`/api/chat/proposals/${a.id}/apply`)).status).toBe(200);
    expect((await http().post(`/api/chat/proposals/${a.id}/apply`)).status).toBe(409);
    expect((await http().post(`/api/chat/proposals/${a.id}/dismiss`)).status).toBe(409);
    const dismissed = await http().post(`/api/chat/proposals/${b.id}/dismiss`);
    expect(dismissed.status).toBe(200);
    expect(dismissed.body).toMatchObject({ id: b.id, status: 'DISMISSED', resolvedAt: expect.any(String) });
    expect((await http().post(`/api/chat/proposals/${b.id}/apply`)).status).toBe(409);
  });

  it('answers 404 for an invalid or unknown proposal id', async () => {
    expect((await http().post('/api/chat/proposals/nope/apply')).status).toBe(404);
    expect((await http().post('/api/chat/proposals/nope/dismiss')).status).toBe(404);
    expect((await http().post('/api/chat/proposals/00000000-0000-4000-8000-000000000000/apply')).status).toBe(404);
  });

  it('clears the conversation with DELETE', async () => {
    next = { reply: 'r', proposals: [draft({ knowledgeText: 'Fact' })] };
    await http().post('/api/chat').send({ text: 'x' });
    expect(await prisma.chatProposal.count()).toBe(1);
    const res = await http().delete('/api/chat');
    expect(res.status).toBe(204);
    expect((await http().get('/api/chat')).body).toEqual({ messages: [] });
    expect(await prisma.chatProposal.count()).toBe(0);
  });
});
