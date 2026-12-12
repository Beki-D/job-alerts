import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { extractedJob, freshMatch, rawPost } from '../testing/factories';
import { testPrisma, wipe } from '../testing/db';
import { applyClosure } from './closures';
import { mergeKey, recordPostJobs } from './merge';

const prisma = testPrisma();

describe('mergeKey', () => {
  it('ignores case, punctuation and spacing', () => {
    expect(mergeKey(extractedJob({ title: 'Backend  Developer!', company: 'SAMPLE Software.' }))).toBe(
      mergeKey(extractedJob({ title: 'backend developer', company: 'Sample Software' })),
    );
  });
});

describe('recordPostJobs', () => {
  beforeEach(() => wipe(prisma));
  afterAll(() => prisma.$disconnect());

  it('merge.same-job-two-channels: one job, two sightings, empty fields filled', async () => {
    const a = await rawPost(prisma, 'chan_a');
    const b = await rawPost(prisma, 'chan_b');
    await recordPostJobs(prisma, a.id, [extractedJob({ salaryText: null })]);
    await recordPostJobs(prisma, b.id, [extractedJob({ salaryText: 'Negotiable', applyUrl: 'https://jobs.test/1' })]);
    const jobs = await prisma.job.findMany({ include: { sightings: true } });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.sightings).toHaveLength(2);
    expect(jobs[0]).toMatchObject({ salaryText: 'Negotiable', applyUrl: 'https://jobs.test/1' });
  });

  it('merge.near-duplicate-kept-apart: different wording stays two jobs', async () => {
    const a = await rawPost(prisma, 'chan_a');
    const b = await rawPost(prisma, 'chan_b');
    await recordPostJobs(prisma, a.id, [extractedJob({ title: 'Senior Backend Engineer' })]);
    await recordPostJobs(prisma, b.id, [extractedJob({ title: 'Backend Engineer (Senior)' })]);
    expect(await prisma.job.count()).toBe(2);
  });

  it('keeps jobs with different deadlines apart', async () => {
    const a = await rawPost(prisma, 'chan_a');
    await recordPostJobs(prisma, a.id, [extractedJob(), extractedJob({ positionIndex: 1, deadline: new Date('2026-12-30T00:00:00Z') })]);
    expect(await prisma.job.count()).toBe(2);
  });

  it('merge.re-extraction-no-duplicate: an edited post replaces its own sightings', async () => {
    const a = await rawPost(prisma, 'chan_a');
    await recordPostJobs(prisma, a.id, [extractedJob({ title: 'Backend Developr' })]);
    await recordPostJobs(prisma, a.id, [extractedJob({ title: 'Backend Developer' })]);
    const jobs = await prisma.job.findMany();
    expect(jobs.map((j) => j.title)).toEqual(['Backend Developer']);
  });

  it('numbers positions itself, so repeated position numbers cannot collide', async () => {
    const a = await rawPost(prisma, 'chan_a');
    await recordPostJobs(prisma, a.id, [extractedJob({ title: 'One' }), extractedJob({ title: 'Two' })]);
    expect((await prisma.jobSighting.findMany({ orderBy: { positionIndex: 'asc' } })).map((s) => s.positionIndex)).toEqual([0, 1]);
  });

  it('keeps a job that another post still sights when one post is re-extracted', async () => {
    const a = await rawPost(prisma, 'chan_a');
    const b = await rawPost(prisma, 'chan_b');
    await recordPostJobs(prisma, a.id, [extractedJob()]);
    await recordPostJobs(prisma, b.id, [extractedJob()]);
    await recordPostJobs(prisma, a.id, []);
    expect(await prisma.job.count()).toBe(1);
    expect(await prisma.jobSighting.count()).toBe(1);
  });
});

describe('final review fixes: merging', () => {
  beforeEach(() => wipe(prisma));

  it('final.I1 an edit that changes the deadline keeps the same job and its matches', async () => {
    const a = await rawPost(prisma, 'chan_a');
    const [jobId] = await recordPostJobs(prisma, a.id, [extractedJob()]);
    const user = await prisma.user.create({ data: { name: 'U' } });
    await prisma.match.create({ data: { ...(await freshMatch(prisma, user.id)), jobId: jobId!, score: 80, status: 'SAVED', reasons: {} } });
    const [after] = await recordPostJobs(prisma, a.id, [extractedJob({ deadline: new Date('2026-12-15T00:00:00Z'), salaryText: 'Negotiable' })]);
    expect(after).toBe(jobId);
    expect(await prisma.job.findUniqueOrThrow({ where: { id: jobId! } })).toMatchObject({ salaryText: 'Negotiable' });
    expect((await prisma.match.findFirstOrThrow()).status).toBe('SAVED');
  });

  it('final.I1 an edit overwrites corrected fields, not only empty ones', async () => {
    const a = await rawPost(prisma, 'chan_a');
    const [jobId] = await recordPostJobs(prisma, a.id, [extractedJob({ location: 'Adama' })]);
    await recordPostJobs(prisma, a.id, [extractedJob({ location: 'Addis Ababa' })]);
    expect((await prisma.job.findUniqueOrThrow({ where: { id: jobId! } })).location).toBe('Addis Ababa');
  });

  it('final.I2 generic titles without company and deadline are not merged across posts', async () => {
    const a = await rawPost(prisma, 'chan_a');
    const b = await rawPost(prisma, 'chan_b');
    await recordPostJobs(prisma, a.id, [extractedJob({ title: 'Accountant', company: null, deadline: null })]);
    await recordPostJobs(prisma, b.id, [extractedJob({ title: 'Accountant', company: null, deadline: null })]);
    expect(await prisma.job.count()).toBe(2);
  });

  it('final.I2 a new post never merges into a closed job', async () => {
    const a = await rawPost(prisma, 'chan_a');
    const b = await rawPost(prisma, 'chan_b');
    await recordPostJobs(prisma, a.id, [extractedJob()]);
    await prisma.job.updateMany({ data: { status: 'CLOSED' } });
    await recordPostJobs(prisma, b.id, [extractedJob()]);
    expect(await prisma.job.count({ where: { status: 'OPEN' } })).toBe(1);
  });
});

describe('applyClosure', () => {
  beforeEach(() => wipe(prisma));

  it('closures.same-channel-only: closes the matching job seen in that channel only', async () => {
    const a = await rawPost(prisma, 'chan_a');
    const b = await rawPost(prisma, 'chan_b');
    await recordPostJobs(prisma, a.id, [extractedJob({ title: 'Video Editor', company: 'Sample Media' })]);
    await recordPostJobs(prisma, b.id, [extractedJob({ title: 'Video Editor', company: 'Other Media' })]);
    const closed = await applyClosure(prisma, a.sourceId, { title: 'video editor', company: 'Sample Media' });
    expect(closed).toBe(1);
    const byCompany = Object.fromEntries((await prisma.job.findMany()).map((j) => [j.company, j.status]));
    expect(byCompany).toEqual({ 'Sample Media': 'CLOSED', 'Other Media': 'OPEN' });
  });

  it('final.I3 a closure without a company closes nothing when several jobs share the title', async () => {
    const a = await rawPost(prisma, 'chan_a');
    await recordPostJobs(prisma, a.id, [extractedJob({ title: 'Video Editor', company: 'One' })]);
    const b = await rawPost(prisma, 'chan_a');
    await recordPostJobs(prisma, b.id, [extractedJob({ title: 'Video Editor', company: 'Two' })]);
    expect(await applyClosure(prisma, a.sourceId, { title: 'Video Editor' })).toBe(0);
  });

  it('closes nothing when the title does not match', async () => {
    const a = await rawPost(prisma, 'chan_a');
    await recordPostJobs(prisma, a.id, [extractedJob({ title: 'Video Editor' })]);
    expect(await applyClosure(prisma, a.sourceId, { title: 'Sound Editor' })).toBe(0);
  });
});
