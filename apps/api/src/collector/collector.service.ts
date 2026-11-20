import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { type PreviewFetcher } from '../sources/telegram/fetch-preview';
import { type PreviewPost, parsePreview } from '../sources/telegram/parse-preview';

export const PREVIEW_FETCHER = Symbol('PREVIEW_FETCHER');
export const COLLECTOR_SETTINGS = Symbol('COLLECTOR_SETTINGS');
export const CLOCK = Symbol('CLOCK');

export interface CollectorSettings {
  backfillDays: number;
  catchUpDays: number;
}

export interface SourceReport {
  handle: string;
  newPosts: number;
  editedPosts: number;
  pages: number;
  gap: boolean;
  error?: string;
}

export interface CollectReport {
  sources: SourceReport[];
}

/** Safety stop: never page back more than this many pages in one run. */
const MAX_PAGES = 50;

const hash = (p: PreviewPost) => createHash('sha256').update(`${p.text}\n${p.links.join('\n')}`).digest('hex');

@Injectable()
export class CollectorService {
  private readonly log = new Logger('collector');

  constructor(
    private readonly prisma: PrismaService,
    @Inject(PREVIEW_FETCHER) private readonly fetcher: PreviewFetcher,
    @Inject(COLLECTOR_SETTINGS) private readonly settings: CollectorSettings,
    @Inject(CLOCK) private readonly now: () => Date = () => new Date(),
  ) {}

  async collect(sourceId?: string): Promise<CollectReport> {
    const sources = await this.prisma.source.findMany({
      where: { enabled: true, type: 'telegram_channel', ...(sourceId ? { id: sourceId } : {}) },
      orderBy: { handle: 'asc' },
    });
    const reports: SourceReport[] = [];
    for (const source of sources) {
      try {
        reports.push(await this.collectOne(source));
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        this.log.warn(`collect failed handle=${source.handle}: ${error}`);
        await this.prisma.source.update({ where: { id: source.id }, data: { lastError: error, lastCheckedAt: this.now() } });
        reports.push({ handle: source.handle, newPosts: 0, editedPosts: 0, pages: 0, gap: false, error });
      }
    }
    return { sources: reports };
  }

  private async collectOne(source: { id: string; handle: string; lastPostId: number | null }): Promise<SourceReport> {
    const firstRun = source.lastPostId === null;
    const windowDays = firstRun ? this.settings.backfillDays : this.settings.catchUpDays;
    const cutoff = new Date(this.now().getTime() - windowDays * 86_400_000);
    const report: SourceReport = { handle: source.handle, newPosts: 0, editedPosts: 0, pages: 0, gap: false };

    const collected: PreviewPost[] = [];
    let before: number | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const parsed = parsePreview(await this.fetcher.fetchPage(source.handle, before));
      report.pages++;
      collected.push(...parsed.posts);
      const reachedSeen = source.lastPostId !== null && parsed.oldestPostId !== null && parsed.oldestPostId <= source.lastPostId;
      const oldest = parsed.posts.reduce<Date | null>((m, p) => (!m || p.postedAt < m ? p.postedAt : m), null);
      const reachedCutoff = oldest !== null && oldest < cutoff;
      if (parsed.oldestPostId === null || reachedSeen || reachedCutoff) {
        report.gap = !firstRun && !reachedSeen && reachedCutoff;
        break;
      }
      before = parsed.oldestPostId;
    }

    // Edits of already-seen posts count; new posts must be inside the window.
    let maxId = source.lastPostId ?? 0;
    for (const post of collected) {
      maxId = Math.max(maxId, post.postId);
      const contentHash = hash(post);
      const existing = await this.prisma.rawPost.findUnique({
        where: { sourceId_postId: { sourceId: source.id, postId: post.postId } },
      });
      if (existing) {
        if (existing.contentHash !== contentHash) {
          await this.prisma.rawPost.update({
            where: { id: existing.id },
            data: { text: post.text, links: post.links, html: post.html, contentHash, editedAt: this.now(), extractState: 'NEW' },
          });
          report.editedPosts++;
        }
        continue;
      }
      if (post.postedAt < cutoff) continue;
      if (source.lastPostId !== null && post.postId <= source.lastPostId) continue;
      await this.prisma.rawPost.create({
        data: {
          sourceId: source.id,
          postId: post.postId,
          postedAt: post.postedAt,
          text: post.text,
          links: post.links,
          html: post.html,
          contentHash,
        },
      });
      report.newPosts++;
    }
    await this.prisma.source.update({
      where: { id: source.id },
      data: { lastPostId: maxId || null, lastCheckedAt: this.now(), lastError: null },
    });
    return report;
  }
}
