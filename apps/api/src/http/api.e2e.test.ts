import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AiService } from '../ai/ai.service';
import { recordPostJobs } from '../jobs/merge';
import { PipelineService } from '../scheduler/pipeline.service';
import { seed } from '../seed/seed-data';
import { createTestApp } from '../testing/app';
import { testPrisma, wipe } from '../testing/db';
import { extractedJob } from '../testing/factories';

const prisma = testPrisma();
let app: INestApplication;
const http = () => request(app.getHttpServer());

async function jobWithMatch(over: { score?: number; status?: string; title?: string; deadline?: Date | null } = {}) {
  const user = await prisma.user.findFirstOrThrow();
  const source = await prisma.source.findUniqueOrThrow({ where: { handle: 'freelance_ethio' } });
  const post = await prisma.rawPost.create({
    data: { sourceId: source.id, postId: Math.floor(Math.random() * 1e6), postedAt: new Date(), text: 't', contentHash: String(Math.random()) },
  });
  const [jobId] = await recordPostJobs(prisma, post.id, [extractedJob({ title: over.title ?? 'Backend Developer', deadline: over.deadline === undefined ? new Date(Date.now() + 5 * 86_400_000) : over.deadline })]);
  return prisma.match.create({
    data: { userId: user.id, jobId: jobId!, criteriaVersion: 1, score: over.score ?? 80, status: over.status ?? 'NEW', reasons: { fits: ['remote'], concerns: [], unknown: ['salary'] } },
  });
}

describe('HTTP API', () => {
  beforeAll(async () => {
    app = await createTestApp();
  });
  beforeEach(async () => {
    await wipe(prisma);
    await seed(prisma);
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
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

  it('reads and saves criteria as a new version', async () => {
    expect((await http().get('/api/criteria')).body).toMatchObject({ version: 1, description: '' });
    const res = await http().put('/api/criteria').send({ description: 'Backend roles', rules: { salaryNotStated: 'keep', excludeWords: ['sales'] } });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ version: 2, description: 'Backend roles' });
    expect((await http().put('/api/criteria').send({ description: '', rules: { salaryNotStated: 'never' } })).status).toBe(400);
  });

  it('previews scores for recent jobs without saving anything', async () => {
    await jobWithMatch();
    const ai = app.get(AiService);
    const original = ai.score.bind(ai);
    ai.score = async () => ({ score: 77, fits: ['backend'], concerns: [], unknown: [] });
    try {
      const res = await http().post('/api/criteria/preview').send({ description: 'Backend roles', rules: { salaryNotStated: 'keep' } });
      expect(res.status).toBe(200);
      expect(res.body.items[0]).toMatchObject({ title: 'Backend Developer', score: 77 });
      expect(await prisma.criteria.count()).toBe(1);
    } finally {
      ai.score = original;
    }
  });

  it('lists, adds and toggles sources, validating handles', async () => {
    expect((await http().get('/api/sources')).body.items).toHaveLength(4);
    const created = await http().post('/api/sources').send({ handle: 'https://t.me/sample_jobs', label: 'Sample' });
    expect(created.status).toBe(201);
    expect(created.body.handle).toBe('sample_jobs');
    expect((await http().post('/api/sources').send({ handle: 'no', label: 'x' })).status).toBe(400);
    expect((await http().post('/api/sources').send({ handle: 'sample_jobs', label: 'again' })).status).toBe(409);
    const toggled = await http().patch(`/api/sources/${created.body.id}`).send({ enabled: false });
    expect(toggled.body.enabled).toBe(false);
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

