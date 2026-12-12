import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { type PreviewFetcher } from '../sources/telegram/fetch-preview';
import { type PreviewPost, parsePreview } from '../sources/telegram/parse-preview';
import { findJobLinks } from '../sources/website/job-links';
import { type JobPage, readJobPage } from '../sources/website/job-page';
import { SITE_FETCHER, type SiteFetcher } from '../sources/website/site-fetcher';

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

export interface CollectionProgress {
  completed: ReadonlySet<string>;
  stopped(): boolean;
  onStart(source: { id: string; label: string }, totalSources: number): Promise<void>;
  onResult(source: { id: string; label: string }, report: SourceReport): Promise<void>;
}

/** Safety stop: never page back more than this many pages in one run. */
const MAX_PAGES = 50;
/** Polite: at most this many new job pages per website per run. */
export const MAX_SITE_PAGES = 25;
/** Job pages that say they were posted longer ago than this are skipped. */
const SITE_MAX_AGE_DAYS = 30;

const hash = (p: PreviewPost) => createHash('sha256').update(`${p.text}\n${p.links.join('\n')}`).digest('hex');

@Injectable()
export class CollectorService {
  private readonly log = new Logger('collector');

  constructor(
    private readonly prisma: PrismaService,
    @Inject(PREVIEW_FETCHER) private readonly fetcher: PreviewFetcher,
    @Inject(COLLECTOR_SETTINGS) private readonly settings: CollectorSettings,
    @Inject(CLOCK) private readonly now: () => Date = () => new Date(),
    @Optional() @Inject(SITE_FETCHER) private readonly site: SiteFetcher | null = null,
  ) {}

  async collect(sourceId?: string, recover = false, progress?: CollectionProgress): Promise<CollectReport> {
    const sources = await this.prisma.source.findMany({
      where: { enabled: true, type: { in: ['telegram_channel', 'website'] }, ...(sourceId ? { id: sourceId } : {}) },
      orderBy: { handle: 'asc' },
    });
    const reports: SourceReport[] = [];
    for (const source of sources) {
      if (progress?.stopped()) break;
      if (progress?.completed.has(source.id)) continue;
      await progress?.onStart(source, sources.length);
      if (progress?.stopped()) break;
      let report: SourceReport;
      try {
        report = source.type === 'website' ? await this.collectSite(source) : await this.collectOne(source, recover);
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        this.log.warn(`collect failed handle=${source.handle}: ${error}`);
        await this.prisma.source.update({ where: { id: source.id }, data: { lastError: error, lastCheckedAt: this.now() } });
        report = { handle: source.handle, newPosts: 0, editedPosts: 0, pages: 0, gap: source.coverageGapAfterId !== null, error };
      }
      reports.push(report);
      await progress?.onResult(source, report);
    }
    return { sources: reports };
  }

  private async collectOne(source: { id: string; handle: string; lastPostId: number | null; coveredSince: Date | null; coverageGapAfterId: number | null }, recover: boolean): Promise<SourceReport> {
    const firstRun = source.lastPostId === null;
    const repair = recover && source.coverageGapAfterId !== null;
    const windowDays = repair ? Math.max(30, this.settings.backfillDays, this.settings.catchUpDays)
      : firstRun ? this.settings.backfillDays : this.settings.catchUpDays;
    const cutoff = new Date(this.now().getTime() - windowDays * 86_400_000);
    const report: SourceReport = { handle: source.handle, newPosts: 0, editedPosts: 0, pages: 0, gap: false };

    const collected: PreviewPost[] = [];
    let anchor = source.coverageGapAfterId;
    const seenId = repair ? anchor : source.lastPostId;
    let reachedSeen = false;
    let before: number | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const parsed = parsePreview(await this.fetcher.fetchPage(source.handle, before));
      report.pages++;
      collected.push(...parsed.posts);
      reachedSeen = seenId !== null && parsed.oldestPostId !== null && parsed.oldestPostId <= seenId;
      const oldest = parsed.posts.reduce<Date | null>((m, p) => (!m || p.postedAt < m ? p.postedAt : m), null);
      const reachedCutoff = oldest !== null && oldest < cutoff;
      if (parsed.oldestPostId === null || reachedSeen || reachedCutoff) {
        break;
      }
      before = parsed.oldestPostId;
    }
    if (repair && reachedSeen) anchor = null;
    if (!repair && !firstRun && !reachedSeen && (collected.length || report.pages === MAX_PAGES)) anchor ??= source.lastPostId;
    report.gap = anchor !== null;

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
      if (seenId !== null && post.postId <= seenId) continue;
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
    const oldest = collected.reduce<Date | null>((date, post) => post.postedAt >= cutoff && (!date || post.postedAt < date) ? post.postedAt : date, null);
    const coveredSince = !report.gap && source.coveredSince && (!oldest || source.coveredSince < oldest) ? source.coveredSince : oldest ?? source.coveredSince;
    await this.prisma.source.update({
      where: { id: source.id },
      data: { lastPostId: maxId || null, lastCheckedAt: this.now(), lastError: null, coverageGapAfterId: anchor, coveredSince },
    });
    return report;
  }

  /**
   * A website: read its listing page, find the links to single jobs, and fetch each job page not
   * seen before (at most MAX_SITE_PAGES per run; the rest come next run). Each page becomes one
   * collected post with its own address, numbered in the order it was found.
   */
  private async collectSite(source: { id: string; handle: string; label: string; linkPattern: string | null; lastPostId: number | null }): Promise<SourceReport> {
    if (!this.site) throw new Error('Website reading is not available.');
    const report: SourceReport = { handle: source.label, newPosts: 0, editedPosts: 0, pages: 1, gap: false };
    const { links } = findJobLinks(await this.site.fetchPage(source.handle), source.handle, source.linkPattern);
    if (!links.length) {
      throw new Error(source.linkPattern
        ? `No links containing "${source.linkPattern}" on the page.`
        : 'No job links found on the page. Set "Job links contain" for this website.');
    }
    const known = new Set(
      (await this.prisma.rawPost.findMany({ where: { sourceId: source.id, url: { in: links } }, select: { url: true } })).map((p) => p.url),
    );
    // A listing shows what is open now, often posted weeks ago: a wider window than channels use.
    const cutoff = new Date(this.now().getTime() - SITE_MAX_AGE_DAYS * 86_400_000);
    let nextId = source.lastPostId ?? 0;
    let failed = 0;
    for (const url of links.filter((l) => !known.has(l)).slice(0, MAX_SITE_PAGES)) {
      let page: JobPage;
      try {
        page = readJobPage(await this.site.fetchPage(url));
        report.pages++;
      } catch (err) {
        failed++;
        this.log.warn(`job page failed url=${url}: ${err instanceof Error ? err.message : String(err)}`);
        continue;
      }
      nextId++;
      // An old job (by its own posting date) is remembered so it is not fetched again, but is not read.
      const old = page.postedAt !== null && page.postedAt < cutoff;
      await this.prisma.rawPost.create({
        data: {
          sourceId: source.id,
          postId: nextId,
          url,
          postedAt: page.postedAt ?? this.now(),
          text: page.text,
          links: [url],
          html: page.html,
          contentHash: createHash('sha256').update(page.text).digest('hex'),
          ...(old || !page.text ? { extractState: 'NOT_A_JOB', extractNote: old ? 'posted before the collection window' : 'empty page' } : {}),
        },
      });
      if (!old && page.text) report.newPosts++;
    }
    const error = failed ? `${failed} job page(s) could not be read; they are tried again next time.` : null;
    await this.prisma.source.update({
      where: { id: source.id },
      data: { lastPostId: nextId || null, lastCheckedAt: this.now(), lastError: error },
    });
    return error ? { ...report, error } : report;
  }
}
