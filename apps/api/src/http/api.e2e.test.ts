import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AiService } from '../ai/ai.service';
import { MatcherService } from '../matching/matcher.service';
import { recordPostJobs } from '../jobs/merge';
import { PipelineService } from '../scheduler/pipeline.service';
import { seed } from '../seed/seed-data';
import { createTestApp } from '../testing/app';
import { testPrisma, wipe } from '../testing/db';
import { extractedJob, freshMatch } from '../testing/factories';

const prisma = testPrisma();
let app: INestApplication;
const http = () => request(app.getHttpServer());
/** Background re-scoring requests (the matcher is stubbed so tests stay deterministic). */
let rescored = 0;

function stubMatcher() {
  const matcher = app.get(MatcherService);
  matcher.matchPending = async () => {
    rescored++;
    return { scored: 0, rejected: 0, remaining: 0 };
  };
}

const defaultSetId = async () => (await prisma.criteriaSet.findFirstOrThrow({ where: { archivedAt: null }, orderBy: { position: 'asc' } })).id;

async function jobWithMatch(over: { score?: number; status?: string; title?: string; deadline?: Date | null } = {}) {
  const user = await prisma.user.findFirstOrThrow();
  const source = await prisma.source.findUniqueOrThrow({ where: { handle: 'freelance_ethio' } });
  const post = await prisma.rawPost.create({
    data: { sourceId: source.id, postId: Math.floor(Math.random() * 1e6), postedAt: new Date(), text: 't', contentHash: String(Math.random()) },
  });
  const [jobId] = await recordPostJobs(prisma, post.id, [extractedJob({ title: over.title ?? 'Backend Developer', deadline: over.deadline === undefined ? new Date(Date.now() + 5 * 86_400_000) : over.deadline })]);
  return prisma.match.create({
    data: { ...(await freshMatch(prisma, user.id)), jobId: jobId!, score: over.score ?? 80, status: over.status ?? 'NEW', reasons: { fits: ['remote'], concerns: [], unknown: ['salary'] } },
  });
}

describe('HTTP API', () => {
  beforeAll(async () => {
    app = await createTestApp();
    stubMatcher();
  });
  beforeEach(async () => {
    await wipe(prisma);
    await seed(prisma);
    rescored = 0;
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('applies search and the score range before pagination and counts', async () => {
    await jobWithMatch({ score: 98, title: 'Unrelated high scorer' });
    await jobWithMatch({ score: 85, title: 'Data scientist' });
    await jobWithMatch({ score: 61, title: 'Data engineer' });
    await jobWithMatch({ score: 63, title: 'Network engineer' });
    const response = await http().get('/api/matches?status=NEW&minScore=50&maxScore=69&q=DATA&limit=1');
    expect(response.status).toBe(200);
    expect(response.body.total).toBe(1);
    expect(response.body.items[0].job.title).toBe('Data engineer');
  });

  it('keeps a sole-source job and its application after removing the source', async () => {
    const match = await jobWithMatch();
    const source = await prisma.source.findUniqueOrThrow({ where: { handle: 'freelance_ethio' } });
    const listing = await http().get(`/api/sources/${source.id}/jobs`);
    expect(listing.body).toMatchObject({ total: 1, items: [{ id: match.jobId, score: 80 }] });
    expect((await http().patch(`/api/matches/${match.id}`).send({ status: 'APPLIED' })).status).toBe(200);
    expect((await http().delete(`/api/sources/${source.id}`)).status).toBe(204);
    expect(await prisma.job.count({ where: { id: match.jobId } })).toBe(1);
    expect(await prisma.application.findFirst({ where: { jobId: match.jobId } })).toMatchObject({ status: 'APPLIED' });
  });

  it('undoing an accidental "Mark applied" leaves no empty draft behind', async () => {
    const match = await jobWithMatch();
    await http().patch(`/api/matches/${match.id}`).send({ status: 'APPLIED' }).expect(200);
    await http().patch(`/api/matches/${match.id}`).send({ status: 'NEW' }).expect(200);
    expect(await prisma.application.count({ where: { jobId: match.jobId } })).toBe(0);
  });

  it('lists matches best first with job, reasons, channel and post link; hidden ones left out by default', async () => {
    await jobWithMatch({ score: 60, title: 'Data Analyst' });
    await jobWithMatch({ score: 90, title: 'Backend Developer' });
    await jobWithMatch({ score: 95, title: 'Hidden One', status: 'HIDDEN' });
    const res = await http().get('/api/matches');
    expect(res.status).toBe(200);
    expect(res.body.items.map((m: { job: { title: string } }) => m.job.title)).toEqual(['Backend Developer', 'Data Analyst']);
    const first = res.body.items[0];
    expect(first.reasons).toEqual({ fits: ['remote'], concerns: [], unknown: ['salary'] });
    expect(first.sightings[0]).toMatchObject({ channel: 'freelance_ethio', label: 'Afriwork' });
    expect(first.sightings[0].postUrl).toMatch(/^https:\/\/t\.me\/freelance_ethio\/\d+$/);
  });

  it('filters by status and minimum score, and leaves out expired jobs', async () => {
    await jobWithMatch({ score: 50 });
    await jobWithMatch({ score: 85, status: 'SAVED', title: 'Saved One' });
    await jobWithMatch({ score: 99, title: 'Expired', deadline: new Date('2020-01-01') });
    expect((await http().get('/api/matches?status=SAVED')).body.items.map((m: { job: { title: string } }) => m.job.title)).toEqual(['Saved One']);
    expect((await http().get('/api/matches?minScore=80')).body.items).toHaveLength(1);
  });

  it('changes a match status and records when', async () => {
    const m = await jobWithMatch();
    const res = await http().patch(`/api/matches/${m.id}`).send({ status: 'APPLIED' });
    expect(res.status).toBe(200);
    const after = await prisma.match.findUniqueOrThrow({ where: { id: m.id } });
    expect(after.status).toBe('APPLIED');
    expect(after.statusAt).not.toBeNull();
    expect((await http().patch(`/api/matches/${m.id}`).send({ status: 'MAYBE' })).status).toBe(400);
  });

  it('lists the Default set and saves criteria as a new version of a set', async () => {
    const list = (await http().get('/api/criteria-sets')).body.items;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ name: 'Default', version: 1, description: '', archived: false, sources: 4 });
    const res = await http().put(`/api/criteria-sets/${list[0].id}`).send({ description: 'Backend roles', rules: { salaryNotStated: 'keep', excludeWords: ['sales'] } });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ version: 2, description: 'Backend roles', rules: { excludeWords: ['sales'] } });
    expect(rescored).toBe(1);
    expect((await http().put(`/api/criteria-sets/${list[0].id}`).send({ description: '', rules: { salaryNotStated: 'never' } })).status).toBe(400);
  });

  it('creates, renames and reorders sets; names are unique and ids are checked', async () => {
    const created = await http().post('/api/criteria-sets').send({ name: 'Remote dev', description: 'Remote backend roles' });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ name: 'Remote dev', version: 1, position: 1, sources: 0 });
    expect((await http().post('/api/criteria-sets').send({ name: 'remote DEV' })).status).toBe(409);
    expect((await http().post('/api/criteria-sets').send({ name: '   ' })).status).toBe(400);

    const renamed = await http().put(`/api/criteria-sets/${created.body.id}`).send({ name: 'Remote' });
    expect(renamed.body).toMatchObject({ name: 'Remote', version: 1 });
    expect(rescored).toBe(0);

    const order = await http().put('/api/criteria-sets/order').send({ ids: [created.body.id, await defaultSetId()] });
    expect(order.status).toBe(200);
    expect(order.body.items.map((s: { name: string }) => s.name)).toEqual(['Remote', 'Default']);
    expect((await http().put('/api/criteria-sets/order').send({ ids: [created.body.id] })).status).toBe(400);
    expect((await http().put('/api/criteria-sets/not-an-id').send({ name: 'x' })).status).toBe(404);
  });

  it('archives a set: its sources move, the last set stays, archived sets are listed only on request', async () => {
    const remote = (await http().post('/api/criteria-sets').send({ name: 'Remote' })).body;
    const source = await prisma.source.findUniqueOrThrow({ where: { handle: 'freelance_ethio' } });
    expect((await http().patch(`/api/sources/${source.id}`).send({ criteriaSetId: remote.id })).status).toBe(200);
    const def = await defaultSetId();

    const res = await http().post(`/api/criteria-sets/${remote.id}/archive`).send({ moveSourcesTo: def });
    expect(res.status).toBe(200);
    expect((await prisma.source.findUniqueOrThrow({ where: { id: source.id } })).criteriaSetId).toBe(def);
    expect((await http().get('/api/criteria-sets')).body.items.map((s: { name: string }) => s.name)).toEqual(['Default']);
    expect((await http().get('/api/criteria-sets?archived=1')).body.items.map((s: { name: string; archived: boolean }) => [s.name, s.archived])).toEqual([['Default', false], ['Remote', true]]);
    expect((await http().put(`/api/criteria-sets/${remote.id}`).send({ name: 'Back' })).status).toBe(409);

    const other = (await http().post('/api/criteria-sets').send({ name: 'Other' })).body;
    await http().post(`/api/criteria-sets/${other.id}/archive`).send({ moveSourcesTo: def });
    expect((await http().post(`/api/criteria-sets/${def}/archive`).send({ moveSourcesTo: remote.id })).status).toBe(409);
  });

  it('moving a source moves its open matches to the new set at once, marked stale until scored again', async () => {
    const m = await jobWithMatch({ score: 80 });
    const remote = (await http().post('/api/criteria-sets').send({ name: 'Remote' })).body;
    const source = await prisma.source.findUniqueOrThrow({ where: { handle: 'freelance_ethio' } });
    await http().patch(`/api/sources/${source.id}`).send({ criteriaSetId: remote.id });
    expect(rescored).toBe(1);

    const inRemote = (await http().get(`/api/matches?set=${remote.id}`)).body.items;
    expect(inRemote).toHaveLength(1);
    expect(inRemote[0]).toMatchObject({ id: m.id, stale: true, set: { name: 'Remote' }, scoredBy: { name: 'Default', version: 1 } });
    expect((await http().get(`/api/matches?set=${await defaultSetId()}`)).body.items).toHaveLength(0);
    expect((await http().patch(`/api/sources/${source.id}`).send({ criteriaSetId: '00000000-0000-4000-8000-000000000000' })).status).toBe(400);
  });

  it('lists fresh scores before stale ones', async () => {
    const stale = await jobWithMatch({ score: 99, title: 'Stale One' });
    await jobWithMatch({ score: 60, title: 'Fresh One' });
    const def = await defaultSetId();
    await http().put(`/api/criteria-sets/${def}`).send({ description: 'new' });
    const fresh = await prisma.criteria.findFirstOrThrow({ where: { setId: def, version: 2 } });
    await prisma.match.updateMany({ where: { NOT: { id: stale.id } }, data: { criteriaId: fresh.id } });
    const items = (await http().get('/api/matches')).body.items;
    expect(items.map((i: { job: { title: string }; stale: boolean }) => [i.job.title, i.stale])).toEqual([['Fresh One', false], ['Stale One', true]]);
    expect((await http().get('/api/matches?limit=1&offset=1')).body.items[0].job.title).toBe('Stale One');
  });

  it('previews scores for a set\'s own jobs without saving anything', async () => {
    await jobWithMatch();
    const ai = app.get(AiService);
    const original = ai.score.bind(ai);
    ai.score = async () => ({ score: 77, fits: ['backend'], concerns: [], unknown: [] });
    try {
      const def = await defaultSetId();
      const res = await http().post(`/api/criteria-sets/${def}/preview`).send({ description: 'Backend roles', rules: { salaryNotStated: 'keep' } });
      expect(res.status).toBe(200);
      expect(res.body.items[0]).toMatchObject({ title: 'Backend Developer', score: 77 });
      expect(await prisma.criteria.count()).toBe(1);

      const empty = (await http().post('/api/criteria-sets').send({ name: 'Empty' })).body;
      const none = await http().post(`/api/criteria-sets/${empty.id}/preview`).send({ description: 'x', rules: { salaryNotStated: 'keep' } });
      expect(none.body).toEqual({ items: [], reason: expect.stringMatching(/No sources use this set/) });
    } finally {
      ai.score = original;
    }
  });

  it('lists, adds and toggles sources, validating handles', async () => {
    expect((await http().get('/api/sources')).body.items).toHaveLength(4);
    const created = await http().post('/api/sources').send({ handle: 'https://t.me/sample_jobs', label: 'Sample' });
    expect(created.status).toBe(201);
    expect(created.body.handle).toBe('sample_jobs');
    expect(created.body.criteriaSetId).toBe(await defaultSetId());
    expect((await http().post('/api/sources').send({ handle: 'no', label: 'x' })).status).toBe(400);
    expect((await http().post('/api/sources').send({ handle: 'sample_jobs', label: 'again' })).status).toBe(409);
    const toggled = await http().patch(`/api/sources/${created.body.id}`).send({ enabled: false });
    expect(toggled.body.enabled).toBe(false);
  });

  it('keeps the starter channels reading settings and lets a person edit them', async () => {
    const afriwork = (await http().get('/api/sources')).body.items.find((s: { handle: string }) => s.handle === 'freelance_ethio');
    expect(afriwork).toMatchObject({ jobHost: 'afriworket.com', companyAfterDivider: true });
    const edited = await http().patch(`/api/sources/${afriwork.id}`).send({ jobHost: 'https://www.Example.com/jobs', titleFirstLine: true });
    expect(edited.body).toMatchObject({ jobHost: 'example.com', titleFirstLine: true });
  });

  it('adds a website after checking that its job links can be found, and tests one without saving', async () => {
    const listing = '<title>Example Jobs</title><a href="/about">About</a><a href="/jobs/101-data-analyst">A</a><a href="/jobs/102-driver">B</a>';
    const job = '<h1>Data Analyst</h1><script type="application/ld+json">{"@type":"JobPosting","title":"Data Analyst","hiringOrganization":"Sample Bank"}</script>';
    await app.close();
    app = await createTestApp({ 'https://jobs.example/openings': listing, 'https://jobs.example/jobs/101-data-analyst': job });
    stubMatcher();
    const tested = await http().post('/api/sources/test').send({ type: 'website', url: 'jobs.example/openings' });
    expect(tested.body).toMatchObject({ ok: true, total: 2, sample: { title: 'Data Analyst', company: 'Sample Bank', readBy: 'structured data' } });
    expect(await prisma.source.count({ where: { type: 'website' } })).toBe(0);
    const created = await http().post('/api/sources').send({ type: 'website', url: 'https://jobs.example/openings#top' });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ type: 'website', handle: 'https://jobs.example/openings', label: 'Example Jobs' });
    expect((await http().post('/api/sources').send({ type: 'website', url: 'https://unreachable.example/' })).status).toBe(400);
    expect((await http().post('/api/sources').send({ type: 'website', url: 'not a url' })).status).toBe(400);
  });

  it('removes a source with the jobs only it had seen', async () => {
    const match = await jobWithMatch();
    const source = await prisma.source.findUniqueOrThrow({ where: { handle: 'freelance_ethio' } });
    expect((await http().delete(`/api/sources/${source.id}`)).status).toBe(204);
    expect(await prisma.job.count({ where: { id: match.jobId } })).toBe(0);
    expect(await prisma.source.count()).toBe(3);
  });

  it('counts matches per tab, in total and per set', async () => {
    await jobWithMatch({ status: 'NEW' });
    await jobWithMatch({ status: 'SAVED', title: 'Designer' });
    const body = (await http().get('/api/matches/counts')).body;
    expect(body).toMatchObject({ NEW: 1, SAVED: 1, HIDDEN: 0, APPLIED: 0 });
    expect(body.sets).toEqual([{ id: await defaultSetId(), name: 'Default', archived: false, NEW: 1, SAVED: 1, HIDDEN: 0, APPLIED: 0,
      newBands: { best: 1, possible: 0, low: 0, rescoring: 0 } }]);
  });

  it('splits new jobs into the score bands the Jobs tabs filter by, and counts ones being re-scored', async () => {
    const jobs: [number, string?, Date?][] = [[90], [70], [69], [50], [49], [10], [95, 'SAVED'], [95, 'NEW', new Date('2020-01-01')]];
    for (const [i, [score, status, deadline]] of jobs.entries()) await jobWithMatch({ score, status, deadline, title: `Job ${i}` });
    const stale = await jobWithMatch({ score: 15, title: 'Stale job' });
    const setId = await defaultSetId();
    const older = await prisma.criteria.create({ data: { userId: stale.userId, setId, version: 0, description: 'old', rules: { salaryNotStated: 'keep' } } });
    await prisma.match.update({ where: { id: stale.id }, data: { criteriaId: older.id } });
    const body = (await http().get('/api/matches/counts')).body;
    expect(body.NEW).toBe(7);
    expect(body.newBands).toEqual({ best: 2, possible: 2, low: 3, rescoring: 1 });
    expect(body.sets[0].newBands).toEqual(body.newBands);
    // The bands agree with what the tabs list.
    expect((await http().get('/api/matches?status=NEW&minScore=70')).body.total).toBe(2);
    expect((await http().get('/api/matches?status=NEW&minScore=50&maxScore=69')).body.total).toBe(2);
  });

  it('lists recent runs and whether a run is going', async () => {
    await prisma.run.create({ data: { kind: 'COLLECT', trigger: 'manual', finishedAt: new Date(), counts: { sources: [] } } });
    const res = await http().get('/api/runs');
    expect(res.body.items[0]).toMatchObject({ kind: 'COLLECT' });
    expect(res.body).toHaveProperty('running', false);
  });

  it('lists posts that could not be read yet', async () => {
    const source = await prisma.source.findFirstOrThrow();
    await prisma.rawPost.create({ data: { sourceId: source.id, postId: 7, postedAt: new Date(), text: 'x', contentHash: 'h', extractState: 'UNPARSED', extractNote: 'bad shape' } });
    const res = await http().get('/api/posts/unparsed');
    expect(res.body.items[0]).toMatchObject({ state: 'UNPARSED', note: 'bad shape', postUrl: `https://t.me/${source.handle}/7` });
  });

  it('starts a refresh without waiting for it', async () => {
    const pipeline = app.get(PipelineService);
    const original = pipeline.run.bind(pipeline);
    let triggered = '';
    pipeline.run = (t) => { triggered = t; return new Promise(() => {}); };
    try {
      const res = await http().post('/api/refresh');
      expect(res.status).toBe(202);
      expect(triggered).toBe('manual');
    } finally {
      pipeline.run = original;
    }
  });

  it('shows the Telegram link code and whether a chat is linked', async () => {
    const res = await http().get('/api/telegram/link');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ linked: false, botUsername: null });
    expect(res.body.linkCode).toMatch(/^[0-9a-f]{8}$/);
  });
});

