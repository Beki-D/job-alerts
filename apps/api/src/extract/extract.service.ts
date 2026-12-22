import { Inject, Injectable, Logger } from '@nestjs/common';
import { AiUnavailable } from '../ai/ai.port';
import { AiService } from '../ai/ai.service';
import { applyClosure } from '../jobs/closures';
import { recordPostJobs } from '../jobs/merge';
import { PrismaService } from '../prisma/prisma.service';
import type { PreviewPost } from '../sources/telegram/parse-preview';
import { extractWebsitePage } from '../sources/website/extract-page';
import { DETAIL_FETCHER, type DetailFetcher } from './detail-page';
import { type ChannelProfile, extractByPattern, jobPageLink } from './patterns';
import type { ExtractedJob, PatternResult } from './types';

export interface ExtractReport {
  posts: number;
  byPattern: number;
  byAi: number;
  notJobs: number;
  closures: number;
  pendingAi: number;
  unparsed: number;
}

const URL_IN_TEXT = /https?:\/\/[^\s<>"')]+/g;

/** Turns collected posts and job pages into jobs: rules first, the job's own page when a post is cut short, AI last. */

/** RawPost.links is stored as JSON; anything that is not a list of strings reads as no links. */
function asLinks(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

@Injectable()
export class ExtractService {
  private readonly log = new Logger('extract');

  constructor(
    private readonly prisma: PrismaService,
    private readonly ai: AiService,
    @Inject(DETAIL_FETCHER) private readonly detail: DetailFetcher,
  ) {}

  async extractPending(limit = 50): Promise<ExtractReport> {
    const report: ExtractReport = { posts: 0, byPattern: 0, byAi: 0, notJobs: 0, closures: 0, pendingAi: 0, unparsed: 0 };
    const posts = await this.prisma.rawPost.findMany({
      where: { extractState: { in: ['NEW', 'PENDING_AI'] } },
      include: { source: true },
      orderBy: { postedAt: 'asc' },
      take: limit,
    });
    // Once no AI could answer, the rest of the batch waits for the next run instead of asking again.
    let aiDown: AiUnavailable | null = null;
    for (const raw of posts) {
      report.posts++;
      const preview: PreviewPost = { postId: raw.postId, postedAt: raw.postedAt, edited: false, text: raw.text, links: asLinks(raw.links), html: raw.html };
      const website = raw.source.type === 'website' && raw.url !== null;
      const own = website;
      const name = own ? raw.source.label : raw.source.handle;
      // A website page is already the job's own page: no profile links to follow.
      const profile: ChannelProfile = own
        ? { jobHost: null, titleFirstLine: false, companyAfterDivider: false }
        : { jobHost: raw.source.jobHost, titleFirstLine: raw.source.titleFirstLine, companyAfterDivider: raw.source.companyAfterDivider };
      const setState = (extractState: string, extractNote: string | null = null) =>
        this.prisma.rawPost.update({ where: { id: raw.id }, data: { extractState, extractNote } });
      try {
        const result: PatternResult = website
          ? extractWebsitePage({ url: raw.url!, text: raw.text, html: raw.html, postedAt: raw.postedAt })
          : extractByPattern(profile, preview);
        if (result.kind === 'not_a_job') {
          await setState('NOT_A_JOB');
          report.notJobs++;
        } else if (result.kind === 'closure') {
          const closed = await applyClosure(this.prisma, raw.sourceId, result);
          await setState('NOT_A_JOB', `closure: ${closed} job(s) closed`);
          report.closures++;
        } else if (result.kind === 'jobs') {
          const page = own ? null : await this.pageText(profile, preview, result.jobs);
          const jobs = page ? result.jobs.map((j) => ({ ...j, description: `${j.description}\n\n${page}`.trim().slice(0, 8000) })) : result.jobs;
          await recordPostJobs(this.prisma, raw.id, jobs);
          await setState('EXTRACTED');
          report.byPattern++;
        } else {
          if (aiDown) throw aiDown;
          const page = own ? null : await this.pageText(profile, preview, null);
          const answer = await this.ai.extract({ channel: name, postedAt: raw.postedAt, text: raw.text, detailText: page });
          if (answer === 'not_a_job') {
            await setState('NOT_A_JOB', 'by AI');
            report.notJobs++;
          } else {
            const fallback = website ? raw.url : jobPageLink(profile, preview.links);
            await recordPostJobs(this.prisma, raw.id, this.sanitise(answer, fallback, preview, page));
            await setState('EXTRACTED', `by AI (${result.reason})`);
            report.byAi++;
          }
        }
      } catch (err) {
        if (err instanceof AiUnavailable) {
          aiDown = err;
          await setState('PENDING_AI', err.message.slice(0, 500));
          report.pendingAi++;
        } else {
          const message = err instanceof Error ? err.message : String(err);
          this.log.warn(`extract failed post=${name}/${raw.postId}: ${message}`);
          await setState('UNPARSED', message.slice(0, 500));
          report.unparsed++;
        }
      }
    }
    return report;
  }

  /** The job page's text when the post is cut short or thin and links its own source's job page. */
  private async pageText(profile: ChannelProfile, post: PreviewPost, jobs: ExtractedJob[] | null): Promise<string | null> {
    const link = jobPageLink(profile, post.links);
    if (!link) return null;
    const thin = jobs === null || jobs.some((j) => j.truncated || j.description.length < 200);
    return thin ? this.detail.fetchText(link) : null;
  }

  /** Models invent things: keep only links that really appear, and only plausible deadlines. */
  private sanitise(jobs: ExtractedJob[], fallback: string | null, post: PreviewPost, page: string | null): ExtractedJob[] {
    const known = new Set([...post.links, ...(post.text.match(URL_IN_TEXT) ?? []), ...((page ?? '').match(URL_IN_TEXT) ?? [])]);
    const year = post.postedAt.getUTCFullYear();
    return jobs.map((j, i) => ({
      ...j,
      positionIndex: i,
      applyUrl: j.applyUrl && known.has(j.applyUrl) ? j.applyUrl : fallback,
      deadline: j.deadline && j.deadline.getUTCFullYear() >= year - 1 && j.deadline.getUTCFullYear() <= year + 2 ? j.deadline : null,
    }));
  }
}
