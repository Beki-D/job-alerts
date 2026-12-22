import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { seed } from '../seed/seed-data';
import { testPrisma, wipe } from '../testing/db';
import { freshMatch } from '../testing/factories';

const prisma = testPrisma();

describe('data model', () => {
  beforeEach(() => wipe(prisma));
  afterAll(() => prisma.$disconnect());

  it('keeps one raw post per source and post id', async () => {
    const source = await prisma.source.create({ data: { handle: 'demo_channel', label: 'Demo' } });
    const post = { sourceId: source.id, postId: 1, postedAt: new Date(), text: 't', contentHash: 'h' };
    await prisma.rawPost.create({ data: post });
    await expect(prisma.rawPost.create({ data: post })).rejects.toMatchObject({ code: 'P2002' });
  });

  it('keeps one match per user and job', async () => {
    const user = await prisma.user.create({ data: { name: 'U' } });
    const job = await prisma.job.create({ data: { title: 'T', description: '', language: 'en', mergeKey: 'k' } });
    const match = { ...(await freshMatch(prisma, user.id)), jobId: job.id, score: 50, reasons: { fits: [], concerns: [], unknown: [] } };
    await prisma.match.create({ data: match });
    await expect(prisma.match.create({ data: match })).rejects.toMatchObject({ code: 'P2002' });
  });

  it('seeds one local user, a Default set with empty criteria holding the four channels, idempotently', async () => {
    await seed(prisma);
    await seed(prisma);
    expect(await prisma.user.count()).toBe(1);
    expect((await prisma.source.findMany({ orderBy: { handle: 'asc' } })).map((s) => s.handle)).toEqual([
      'Maroset', 'effoyjobs', 'freelance_ethio', 'geezjobs_ethiopia',
    ]);
    expect(await prisma.criteria.count()).toBe(1);
    const set = await prisma.criteriaSet.findFirstOrThrow();
    expect(set).toMatchObject({ name: 'Default', position: 0, archivedAt: null });
    expect(await prisma.source.count({ where: { criteriaSetId: set.id } })).toBe(4);
    expect(await prisma.telegramLink.count()).toBe(1);
  });
});
