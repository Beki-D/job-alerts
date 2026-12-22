import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CollectionProgress, CollectorService } from '../collector/collector.service';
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

  it('saves completed sources when cancelled and skips them when the checkpoint is resumed', async () => {
    const order: string[] = [];
    const { extract, matcher } = fakes(order);
    const sourceIds = ['a', 'b'];
    let finishFirst!: () => void;
    const gate = new Promise<void>(resolve => { finishFirst = resolve; });
    const collect = async (_id: string | undefined, _recover: boolean, progress: CollectionProgress) => {
      for (const id of sourceIds) {
        if (progress.stopped()) break;
        if (progress.completed.has(id)) continue;
        const source = { id, label: id.toUpperCase() };
        await progress.onStart(source, sourceIds.length);
        order.push(id);
        if (id === 'a') await gate;
        await progress.onResult(source, { handle: id, newPosts: 1, editedPosts: 0, pages: 1, gap: false });
      }
      return { sources: [] };
    };
    const collector = { collect } as unknown as CollectorService;
    const pipeline = new PipelineService(prisma, collector, extract, matcher);
    const first = pipeline.run('manual');
    await vi.waitFor(() => expect(order).toEqual(['a']));
    const { id } = (await pipeline.status())!;
    expect(pipeline.cancel('a-different-run')).toBe(false);
    expect(pipeline.cancel(id)).toBe(true);
    expect((await pipeline.status())?.status).toBe('stopping');
    finishFirst();
    expect((await first).ok).toBe(false);
    expect((await pipeline.status())).toMatchObject({ status: 'cancelled', stage: 'COLLECT', sources: [{ id: 'a' }] });
    const restarted = new PipelineService(prisma, collector, extract, matcher);
    await restarted.runAutomatic('startup');
    expect(order).toEqual(['a']);
    expect(await restarted.resume(id)).toBe(true);
    await vi.waitFor(() => expect(restarted.isRunning()).toBe(false));
    expect(order).toEqual(['a', 'b', 'extract', 'extract']);
    expect(await restarted.status()).toMatchObject({ id, status: 'completed', sources: [{ id: 'a' }, { id: 'b' }] });
  });

  it('resumes interrupted extraction without reading sources again', async () => {
    const order: string[] = [];
    const f = fakes(order);
    const checkpoint = await prisma.discoveryRun.create({ data: { trigger: 'manual', stage: 'EXTRACT' } });
    const pipeline = new PipelineService(prisma, f.collector, f.extract, f.matcher);
    expect(await pipeline.status()).toMatchObject({ id: checkpoint.id, status: 'interrupted' });
    expect(await pipeline.resume(checkpoint.id)).toBe(true);
    await vi.waitFor(() => expect(pipeline.isRunning()).toBe(false));
    expect(order).toEqual(['extract', 'extract']);
  });

  it('resumes a run left running by a crash on the next automatic run instead of stalling', async () => {
    const order: string[] = [];
    const f = fakes(order);
    const checkpoint = await prisma.discoveryRun.create({ data: { trigger: 'schedule', stage: 'EXTRACT' } });
    const pipeline = new PipelineService(prisma, f.collector, f.extract, f.matcher);
    await pipeline.runAutomatic('startup');
    expect(order).toEqual(['extract', 'extract']);
    expect(await pipeline.status()).toMatchObject({ id: checkpoint.id, status: 'completed' });
    await pipeline.runAutomatic('schedule');
    expect(order.slice(2, 4)).toEqual(['collect', 'extract']);
  });
});
