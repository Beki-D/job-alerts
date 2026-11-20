import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { CollectorService } from '../collector/collector.service';
import type { ExtractService } from '../extract/extract.service';
import type { MatcherService } from '../matching/matcher.service';
import { testPrisma, wipe } from '../testing/db';
import { PipelineService } from './pipeline.service';

const prisma = testPrisma();

function fakes(order: string[], over: { collect?: () => Promise<unknown>; extractBatches?: number[] } = {}) {
  const batches = [...(over.extractBatches ?? [3, 0])];
  const collector = { collect: over.collect ?? (async () => { order.push('collect'); return { sources: [] }; }) } as unknown as CollectorService;
  const extract = {
    extractPending: async () => {
      order.push('extract');
      const posts = batches.shift() ?? 0;
      return { posts, byPattern: posts, byAi: 0, notJobs: 0, closures: 0, pendingAi: 0, unparsed: 0 };
    },
  } as unknown as ExtractService;
  const matcher = { matchPending: async (userId: string) => { order.push(`match:${userId}`); return { scored: 1, rejected: 0, pending: 0 }; } } as unknown as MatcherService;
  return { collector, extract, matcher };
}

describe('PipelineService', () => {
  beforeEach(() => wipe(prisma));
  afterAll(() => prisma.$disconnect());

  it('pipeline.stages-in-order: collect, extract until nothing is left, match each user; runs recorded', async () => {
    const user = await prisma.user.create({ data: { name: 'U' } });
    const order: string[] = [];
    const f = fakes(order);
    const summary = await new PipelineService(prisma, f.collector, f.extract, f.matcher).run('manual');
    expect(order).toEqual(['collect', 'extract', 'extract', `match:${user.id}`]);
    expect(summary.ok).toBe(true);
    const runs = await prisma.run.findMany({ orderBy: { startedAt: 'asc' } });
    expect(runs.map((r) => [r.kind, r.trigger])).toEqual([['COLLECT', 'manual'], ['EXTRACT', 'manual'], ['MATCH', 'manual']]);
    expect(runs.every((r) => r.finishedAt !== null)).toBe(true);
    expect(runs[1]!.counts).toMatchObject({ posts: 3 });
  });

  it('pipeline.no-overlap: a second run while one is in progress joins it', async () => {
    await prisma.user.create({ data: { name: 'U' } });
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const f = fakes(order, { collect: async () => { order.push('collect'); await gate; return { sources: [] }; } });
    const pipeline = new PipelineService(prisma, f.collector, f.extract, f.matcher);
    const first = pipeline.run('schedule');
    const second = pipeline.run('manual');
    release();
    const [a, b] = await Promise.all([first, second]);
    expect(a).toBe(b);
    expect(order.filter((s) => s === 'collect')).toHaveLength(1);
    expect(pipeline.isRunning()).toBe(false);
  });

  it('pipeline.stage-error-recorded-next-stages-run', async () => {
    await prisma.user.create({ data: { name: 'U' } });
    const order: string[] = [];
    const f = fakes(order, { collect: async () => { throw new Error('network down'); } });
    const summary = await new PipelineService(prisma, f.collector, f.extract, f.matcher).run('manual');
    expect(summary.ok).toBe(false);
    expect(order).toContain('extract');
    const collect = await prisma.run.findFirstOrThrow({ where: { kind: 'COLLECT' } });
    expect(JSON.stringify(collect.errors)).toContain('network down');
  });

  it('stops extracting after a safety limit of batches', async () => {
    await prisma.user.create({ data: { name: 'U' } });
    const order: string[] = [];
    const f = fakes(order, { extractBatches: Array(50).fill(50) });
    await new PipelineService(prisma, f.collector, f.extract, f.matcher).run('manual');
    expect(order.filter((s) => s === 'extract')).toHaveLength(20);
  });
});
