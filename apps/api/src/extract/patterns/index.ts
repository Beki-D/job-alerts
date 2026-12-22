import type { PreviewPost } from '../../sources/telegram/parse-preview';
import { parseDeadline } from '../dates';
import type { ExtractedJob, PatternResult } from '../types';
import { amharicShare, hasAnyLabel, labelValue, looksLikeJob, parseEmployment, parseSalary } from './labels';

/**
 * How to read one source's posts; set per source in the app (stored on the source row).
 * Nothing here is tied to a particular channel.
 */
export interface ChannelProfile {
  /** The domain whose links are a job's own page (apply/detail), e.g. "afriworket.com". */
  jobHost: string | null;
  /** The post's first line is the title when no "Job Title:" label exists. */
  titleFirstLine: boolean;
  /** Company from the block after the "____" divider. */
  companyAfterDivider: boolean;
}

export const PLAIN_PROFILE: ChannelProfile = { jobHost: null, titleFirstLine: false, companyAfterDivider: false };

/** Links on these paths are listings or navigation, never one job. */
const NAV_PATHS = /^\/($|search|study\/|category\/|categories\/|tag\/|page\/\d|about|contact|login|register)/i;

/** "www.Example.com" → "example.com"; also accepts a pasted URL. */
export function bareHost(value: string): string {
  const v = value.trim().toLowerCase();
  try {
    return new URL(/^https?:\/\//.test(v) ? v : `https://${v}`).hostname.replace(/^www\./, '');
  } catch {
    return v.replace(/^www\./, '');
  }
}

const onHost = (host: string, jobHost: string) => host === jobHost || host.endsWith(`.${jobHost}`);

/** The first link that is this source's own page for one job (not a listing or home page). */
export function jobPageLink(profile: ChannelProfile, links: string[]): string | null {
  if (!profile.jobHost) return null;
  const jobHost = bareHost(profile.jobHost);
  for (const l of links) {
    try {
      const u = new URL(l);
      if (onHost(u.hostname.replace(/^www\./, '').toLowerCase(), jobHost) && !NAV_PATHS.test(u.pathname)) return l;
    } catch {
      /* not a URL */
    }
  }
  return null;
}

/** The domain most posts link to (ignoring Telegram itself): a good guess for a new channel's job site. */
export function guessJobHost(linkLists: string[][]): string | null {
  const counts = new Map<string, number>();
  for (const links of linkLists) {
    const hosts = new Set<string>();
    for (const l of links) {
      try {
        const host = new URL(l).hostname.replace(/^www\./, '').toLowerCase();
        if (!/(^|\.)(t\.me|telegram\.(me|org)|youtube\.com|youtu\.be|facebook\.com|instagram\.com|tiktok\.com|x\.com|twitter\.com|linkedin\.com|forms\.gle|docs\.google\.com|bit\.ly)$/.test(host)) hosts.add(host);
      } catch {
        /* not a URL */
      }
    }
    for (const h of hosts) counts.set(h, (counts.get(h) ?? 0) + 1);
  }
  const [best] = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  // At least a few posts, and at least a third of the posts that have links.
  return best && best[1] >= 3 && best[1] * 3 >= linkLists.filter((l) => l.length).length ? best[0] : null;
}

/** First non-empty line without leading emoji/markers and without Amharic tags like {በ0 አመት} or "- በ0 አመት". */
const firstLine = (text: string) =>
  (text.split('\n')
    .map((l) => l.replace(/\{[^}]*\}/g, '').replace(/^[^\p{L}\d]+/u, '').replace(/\s+-\s*[\u1200-\u137F][^-]*$/u, '').trim())
    .find((l) => l.length > 0) ?? '');

function companyAfterDivider(text: string): string | null {
  const parts = text.split(/_{5,}/);
  if (parts.length < 2) return null;
  const line = parts[1]!.split('\n').map((l) => l.trim()).find((l) => l.length > 0);
  return line && !/verified|jobs posted/i.test(line) ? line : null;
}

const CLOSED = /closed\s*\/\s*hired|position (?:is )?(?:closed|filled)/i;

/** Read one post with rules only. Anything the rules cannot read with confidence goes to AI. */
export function extractByPattern(profile: ChannelProfile, post: Pick<PreviewPost, 'text' | 'links' | 'postedAt'>): PatternResult {
  const text = post.text;

  if (CLOSED.test(text.split('\n').slice(0, 3).join(' '))) {
    const title = labelValue(text, 'title');
    if (title) {
      const company = labelValue(text, 'company');
      return company ? { kind: 'closure', title, company } : { kind: 'closure', title };
    }
  }

  if (amharicShare(text) > 0.3) return looksLikeJob(text) || text.length > 80 ? { kind: 'needs_ai', reason: 'amharic' } : { kind: 'not_a_job' };
  if (!looksLikeJob(text)) return text.length < 300 ? { kind: 'not_a_job' } : { kind: 'needs_ai', reason: 'no_title' };

  const deadlineRaw = labelValue(text, 'deadline');
  const deadline = deadlineRaw ? parseDeadline(deadlineRaw, post.postedAt) : null;
  if (deadline && (deadline.ambiguous || (deadline.calendar === 'ethiopian' && !deadline.date))) return { kind: 'needs_ai', reason: 'deadline' };

  const head = firstLine(text);
  const vacancyHeader = head.match(/^(.+?)\s+(?:new\s+)?(?:job\s+)?vacanc/i);
  const company = labelValue(text, 'company') ?? (profile.companyAfterDivider ? companyAfterDivider(text) : null) ?? (vacancyHeader ? vacancyHeader[1]!.trim() : null);
  const { employmentType, workArrangement } = parseEmployment(labelValue(text, 'employment'));
  const salary = parseSalary(labelValue(text, 'salary'));
  const descriptionMatch = text.match(/description:\s*([\s\S]*?)(?:_{5,}|$)/i);
  const description = (descriptionMatch ? descriptionMatch[1]! : text).trim();
  const base: Omit<ExtractedJob, 'title' | 'positionIndex' | 'location'> = {
    company,
    employmentType,
    workArrangement,
    ...salary,
    deadline: deadline?.date ?? null,
    deadlineText: deadlineRaw,
    applyUrl: jobPageLink(profile, post.links),
    description,
    language: amharicShare(text) > 0.05 ? 'mixed' : 'en',
    truncated: /\[view details below\]|\.\.\.\s*$/i.test(text),
  };

  // "Position 1: Junior Electrician (Sebeta Plant)" lines: one job each.
  const positions = [...text.matchAll(/position\s*\d+\s*:\s*([^\n(]+?)\s*(?:\(([^)]+)\))?\s*$/gim)];
  if (positions.length > 1) {
    return {
      kind: 'jobs',
      jobs: positions.map((p, i) => ({ ...base, positionIndex: i, title: p[1]!.trim(), location: p[2]?.trim() ?? labelValue(text, 'location') })),
    };
  }

  const title = labelValue(text, 'title') ?? (profile.titleFirstLine && !vacancyHeader && hasAnyLabel(text) ? head : null);
  if (!title) return { kind: 'needs_ai', reason: vacancyHeader ? 'positions' : 'no_title' };
  return { kind: 'jobs', jobs: [{ ...base, positionIndex: 0, title, location: labelValue(text, 'location') }] };
}
