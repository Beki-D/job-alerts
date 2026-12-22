import { extractByPattern, PLAIN_PROFILE } from '../../extract/patterns';
import { hasAnyLabel, looksLikeJob } from '../../extract/patterns/labels';
import type { PatternResult } from '../../extract/types';
import { jobsFromStructuredData, pageHeading } from './job-page';

export interface WebsitePage {
  url: string;
  text: string;
  /** The kept part of the page: title, main heading, JSON-LD. */
  html: string;
  postedAt: Date;
}

/**
 * Read one job page without AI when possible:
 * 1. schema.org JobPosting data (most job boards publish it);
 * 2. the same "Label: value" rules as channel posts, with the page's heading as the title when no label names it.
 * Anything else goes to AI, like a channel post the rules cannot read. The page itself is always the apply link.
 */
export function extractWebsitePage(page: WebsitePage): PatternResult {
  const structured = jobsFromStructuredData(page.html, page.url);
  if (structured.length) return { kind: 'jobs', jobs: structured };

  const read = (text: string) => extractByPattern(PLAIN_PROFILE, { text, links: [], postedAt: page.postedAt });
  let result = read(page.text);
  if (result.kind === 'needs_ai' && result.reason === 'no_title') {
    const heading = pageHeading(page.html);
    if (heading && looksLikeJob(page.text) && hasAnyLabel(page.text)) result = read(`Job Title: ${heading}\n${page.text}`);
  }
  // "Position closed" on a site's own page: nothing to record.
  if (result.kind === 'closure') return { kind: 'not_a_job' };
  if (result.kind === 'jobs') {
    return { kind: 'jobs', jobs: result.jobs.map((j) => ({ ...j, applyUrl: j.applyUrl ?? page.url, truncated: false })) };
  }
  return result;
}
