import type { PreviewPost } from '../../sources/telegram/parse-preview';
import { parseDeadline } from '../dates';
import type { ExtractedJob, PatternResult } from '../types';
import { amharicShare, hasAnyLabel, labelValue, looksLikeJob, parseEmployment, parseSalary } from './labels';

/** What differs between channels: where the title and company are, and which links are job pages. */
interface ChannelProfile {
  /** The post's first line is the title when no "Job Title:" label exists. */
  firstLineTitle: boolean;
  /** Company from the block after the "____" divider (Afriwork). */
  companyAfterDivider: boolean;
  /** Hosts whose links are the job's own page (apply/detail). */
  jobHosts: string[];
  /** Links on these paths are listings or navigation, never one job. */
  navPaths: RegExp;
}

const DEFAULT: ChannelProfile = { firstLineTitle: false, companyAfterDivider: false, jobHosts: [], navPaths: /^\/$/ };

export const CHANNEL_PROFILES: Record<string, ChannelProfile> = {
  freelance_ethio: { ...DEFAULT, companyAfterDivider: true, jobHosts: ['afriworket.com'] },
  geezjobs_ethiopia: { ...DEFAULT, firstLineTitle: true, jobHosts: ['geezjobs.com'], navPaths: /^\/($|search-jobs|study\/)/ },
  maroset: { ...DEFAULT, jobHosts: ['maroset.com'] },
  effoyjobs: { ...DEFAULT, firstLineTitle: true, jobHosts: ['effoysira.com'] },
};

const profileFor = (handle: string) => CHANNEL_PROFILES[handle.toLowerCase()] ?? DEFAULT;

/** The first link that is this channel's own page for one job (not a listing or home page). */
export function jobPageLink(handle: string, links: string[]): string | null {
  return jobLink(links, profileFor(handle));
}

function jobLink(links: string[], profile: ChannelProfile): string | null {
  for (const l of links) {
    try {
      const u = new URL(l);
      const host = u.hostname.replace(/^www\./, '');
      if (profile.jobHosts.includes(host) && !profile.navPaths.test(u.pathname)) return l;
    } catch {
      /* not a URL */
    }
  }
  return null;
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
export function extractByPattern(handle: string, post: PreviewPost): PatternResult {
  const text = post.text;
  const profile = profileFor(handle);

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
    applyUrl: jobLink(post.links, profile),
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

  const title = labelValue(text, 'title') ?? (profile.firstLineTitle && !vacancyHeader && hasAnyLabel(text) ? head : null);
  if (!title) return { kind: 'needs_ai', reason: vacancyHeader ? 'positions' : 'no_title' };
  return { kind: 'jobs', jobs: [{ ...base, positionIndex: 0, title, location: labelValue(text, 'location') }] };
}
