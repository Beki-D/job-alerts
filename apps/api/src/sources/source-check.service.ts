import { Inject, Injectable } from '@nestjs/common';
import { PREVIEW_FETCHER } from '../collector/collector.service';
import { guessJobHost } from '../extract/patterns';
import type { PreviewFetcher } from './telegram/fetch-preview';
import { parsePreview } from './telegram/parse-preview';
import { extractWebsitePage } from './website/extract-page';
import { findJobLinks, pageTitle } from './website/job-links';
import { readJobPage } from './website/job-page';
import { SITE_FETCHER, type SiteFetcher } from './website/site-fetcher';

export interface ChannelCheck {
  /** False only when Telegram answered and the page is not a public channel. */
  ok: boolean;
  /** Null when Telegram could not be reached; the channel can still be added. */
  title: string | null;
  posts: number;
  jobHost: string | null;
  message: string | null;
}

export interface SiteCheck {
  ok: boolean;
  title: string;
  links: string[];
  total: number;
  how: string;
  /** The first job page as the app reads it, so a person can see it works before adding. */
  sample: { url: string; title: string | null; company: string | null; readBy: 'structured data' | 'page labels' | 'AI (when available)' | null } | null;
  message: string | null;
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Looks at a channel or website before it is added, so mistakes show up at once instead of at the next run. */
@Injectable()
export class SourceCheckService {
  constructor(
    @Inject(PREVIEW_FETCHER) private readonly preview: PreviewFetcher,
    @Inject(SITE_FETCHER) private readonly site: SiteFetcher,
  ) {}

  async channel(handle: string): Promise<ChannelCheck> {
    let html: string;
    try {
      html = await this.preview.fetchPage(handle);
    } catch (err) {
      return { ok: true, title: null, posts: 0, jobHost: null, message: `Telegram could not be reached (${errorText(err)}); the channel is checked on the next run.` };
    }
    const page = parsePreview(html);
    if (!page.channelTitle && page.posts.length === 0) {
      return { ok: false, title: null, posts: 0, jobHost: null, message: `@${handle} is not a public channel (private channels, groups and bots cannot be read).` };
    }
    return { ok: true, title: page.channelTitle || null, posts: page.posts.length, jobHost: guessJobHost(page.posts.map((p) => p.links)), message: null };
  }

  async website(url: string, linkPattern: string | null): Promise<SiteCheck> {
    let html: string;
    try {
      html = await this.site.fetchPage(url);
    } catch (err) {
      return { ok: false, title: '', links: [], total: 0, how: 'none', sample: null, message: `Could not open the page: ${errorText(err)}` };
    }
    const title = pageTitle(html) || new URL(url).hostname.replace(/^www\./, '');
    const found = findJobLinks(html, url, linkPattern);
    if (!found.links.length) {
      return {
        ok: false, title, links: [], total: 0, how: found.how, sample: null,
        message: linkPattern
          ? `No links on the page contain "${linkPattern}".`
          : 'No job links found. Open one job on the site and copy a part of its address that every job shares (for example /job/) into "Job links contain".',
      };
    }
    let sample: SiteCheck['sample'] = null;
    const first = found.links[0]!;
    try {
      const page = readJobPage(await this.site.fetchPage(first));
      const result = extractWebsitePage({ url: first, text: page.text, html: page.html, postedAt: page.postedAt ?? new Date() });
      const job = result.kind === 'jobs' ? result.jobs[0] : undefined;
      const structured = /application\/ld\+json/.test(page.html) && result.kind === 'jobs';
      sample = {
        url: first,
        title: job?.title ?? null,
        company: job?.company ?? null,
        readBy: job ? (structured ? 'structured data' : 'page labels') : result.kind === 'needs_ai' ? 'AI (when available)' : null,
      };
    } catch (err) {
      sample = { url: first, title: null, company: null, readBy: null };
      return { ok: true, title, links: found.links.slice(0, 10), total: found.links.length, how: found.how, sample, message: `The first job page could not be opened: ${errorText(err)}` };
    }
    const message = sample.readBy === null ? 'The first link does not look like a job page; check "Job links contain".' : null;
    return { ok: true, title, links: found.links.slice(0, 10), total: found.links.length, how: found.how, sample, message };
  }
}
