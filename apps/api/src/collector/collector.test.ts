import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { PreviewFetcher } from '../sources/telegram/fetch-preview';
import { testPrisma, wipe } from '../testing/db';
import { CollectorService } from './collector.service';

const prisma = testPrisma();
const NOW = new Date('2026-11-20T12:00:00Z');
const days = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

type FakePost = { id: number; at: Date; text: string; edited?: boolean };

/** Renders a t.me/s page from posts, 3 per page, newest last, paging with ?before=. */
function fakeChannel(posts: FakePost[], pageSize = 3) {
  const calls: (number | undefined)[] = [];
  const fetcher: PreviewFetcher = {
    async fetchPage(handle, before) {
      calls.push(before);
      const older = posts.filter((p) => before === undefined || p.id < before).sort((a, b) => a.id - b.id);
      const page = older.slice(-pageSize);
      const html = page
        .map(
          (p) => `<div class="tgme_widget_message js-widget_message" data-post="${handle}/${p.id}">
<div class="tgme_widget_message_text">${p.text}</div>
<span class="tgme_widget_message_meta">${p.edited ? 'edited ' : ''}<a class="tgme_widget_message_date"><time datetime="${p.at.toISOString()}"></time></a></span></div>`,
        )
        .join('');
      return `<html><body>${html}</body></html>`;
    },
  };
  return { fetcher, calls };
}

const settings = { backfillDays: 3, catchUpDays: 7 };

async function source(lastPostId: number | null = null) {
  return prisma.source.create({ data: { handle: 'demo_jobs', label: 'Demo', lastPostId } });
}

describe('CollectorService', () => {
  beforeEach(() => wipe(prisma));
  afterAll(() => prisma.$disconnect());

  it('collector.first-run-backfill: takes the last 3 days only', async () => {
    await source();
    const { fetcher } = fakeChannel([
      { id: 1, at: days(5), text: 'old' },
      { id: 2, at: days(4), text: 'old' },
      { id: 3, at: days(2), text: 'a' },
      { id: 4, at: days(1), text: 'b' },
      { id: 5, at: days(0.5), text: 'c' },
      { id: 6, at: days(0.1), text: 'd' },
    ]);
    const report = await new CollectorService(prisma, fetcher, settings, () => NOW).collect();
    expect(report.sources[0]).toMatchObject({ handle: 'demo_jobs', newPosts: 4, gap: false });
    expect((await prisma.rawPost.findMany({ orderBy: { postId: 'asc' } })).map((p) => p.postId)).toEqual([3, 4, 5, 6]);
    expect((await prisma.source.findFirstOrThrow()).lastPostId).toBe(6);
  });

  it('collector.incremental: stops at the last post already seen', async () => {
    await source(4);
    const { fetcher, calls } = fakeChannel([
      { id: 3, at: days(2), text: 'a' },
      { id: 4, at: days(1), text: 'b' },
      { id: 5, at: days(0.5), text: 'c' },
      { id: 6, at: days(0.1), text: 'd' },
    ]);
    const report = await new CollectorService(prisma, fetcher, settings, () => NOW).collect();
    expect(report.sources[0]!.newPosts).toBe(2);
    expect(calls).toEqual([undefined]);
  });

  it('collector.edited-post: updates the text and asks for extraction again', async () => {
    const s = await source(6);
    await prisma.rawPost.create({
      data: { sourceId: s.id, postId: 6, postedAt: days(0.1), text: 'd', contentHash: 'x', extractState: 'EXTRACTED' },
    });
    const { fetcher } = fakeChannel([{ id: 6, at: days(0.1), text: 'd (deadline extended)', edited: true }]);
    const report = await new CollectorService(prisma, fetcher, settings, () => NOW).collect();
    expect(report.sources[0]).toMatchObject({ newPosts: 0, editedPosts: 1 });
    const post = await prisma.rawPost.findFirstOrThrow();
    expect(post.text).toBe('d (deadline extended)');
    expect(post.extractState).toBe('NEW');
    expect(post.editedAt).not.toBeNull();
    expect(await prisma.rawPost.count()).toBe(1);
  });

  it('collector.catch-up-cap: after a long gap stops at 7 days and flags the gap', async () => {
    const channel = await source(1);
    const { fetcher } = fakeChannel([
      { id: 1, at: days(12), text: 'seen' },
      { id: 2, at: days(10), text: 'lost' },
      { id: 3, at: days(6), text: 'a' },
      { id: 4, at: days(1), text: 'b' },
    ]);
    const collector = new CollectorService(prisma, fetcher, settings, () => NOW);
    const report = await collector.collect();
    expect(report.sources[0]).toMatchObject({ newPosts: 2, gap: true });
    expect(await prisma.source.findUnique({ where: { id: channel.id } })).toMatchObject({ coverageGapAfterId: 1 });
    expect((await collector.collect()).sources[0]).toMatchObject({ gap: true });
    expect((await collector.collect(channel.id, true)).sources[0]).toMatchObject({ newPosts: 1, gap: false });
    expect((await prisma.rawPost.findMany({ orderBy: { postId: 'asc' } })).map(post => post.postId)).toEqual([2, 3, 4]);
  });

  it('collector.one-source-fails: records the error and carries on', async () => {
    await prisma.source.create({ data: { handle: 'broken_one', label: 'Broken' } });
    await source();
    const { fetcher: ok } = fakeChannel([{ id: 9, at: days(0.2), text: 'x' }]);
    const fetcher: PreviewFetcher = {
      fetchPage: (handle, before) => (handle === 'broken_one' ? Promise.reject(new Error('HTTP 502')) : ok.fetchPage(handle, before)),
    };
    const report = await new CollectorService(prisma, fetcher, settings, () => NOW).collect();
    const byHandle = Object.fromEntries(report.sources.map((s) => [s.handle, s]));
    expect(byHandle.broken_one!.error).toContain('502');
    expect(byHandle.demo_jobs!.newPosts).toBe(1);
    expect((await prisma.source.findUniqueOrThrow({ where: { handle: 'broken_one' } })).lastError).toContain('502');
  });

  it('skips disabled sources', async () => {
    await prisma.source.create({ data: { handle: 'demo_jobs', label: 'Demo', enabled: false } });
    const { fetcher, calls } = fakeChannel([{ id: 1, at: days(0.1), text: 'x' }]);
    await new CollectorService(prisma, fetcher, settings, () => NOW).collect();
    expect(calls).toEqual([]);
  });
});
