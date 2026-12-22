import { load } from 'cheerio';
import { jobPostingNodes, ldNodes } from './job-page';

/** Files and feeds, never a job page. */
const ASSET = /\.(png|jpe?g|gif|svg|webp|ico|css|js|json|xml|rss|zip|mp4|mp3)$/i;
/** Path segments of site navigation, accounts and archives. */
const NAV = /^(login|log-in|signin|sign-in|register|signup|sign-up|logout|account|profile|about|about-us|contact|contact-us|privacy|privacy-policy|terms|terms-of-use|faq|help|blog|news|pricing|cart|search|category|categories|tag|tags|page|author|feed|wp-admin|wp-login\.php|employers?|post-a-job|cdn-cgi)$/i;
const JOB_WORDS = /job|career|vacanc|position|opening|opportunit|recruit|hiring|employment/i;
/** A path segment that names one item: has a digit, or is a slug of several words. */
const ITEM = (s: string) => /\d/.test(s) || (s.split('-').length >= 3 && s.length >= 12);

export const MAX_LINKS = 100;

const bare = (host: string) => host.toLowerCase().replace(/^www\./, '');

/** Absolute http(s) URL on the same site (subdomains included), without #fragment; null otherwise. */
function sameSite(href: string, base: URL): URL | null {
  let u: URL;
  try {
    u = new URL(href, base);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = bare(u.hostname);
  const site = bare(base.hostname);
  if (host !== site && !host.endsWith(`.${site}`) && !site.endsWith(`.${host}`)) return null;
  u.hash = '';
  if (ASSET.test(u.pathname)) return null;
  if (u.pathname.replace(/\/+$/, '') === base.pathname.replace(/\/+$/, '') && u.search === base.search) return null;
  return u;
}

/** "/jobs/123-backend" → "/jobs/*"; "/job.php?id=7" → "/job.php?id=*". Null when the link does not name one item. */
function shape(u: URL): string | null {
  const segments = u.pathname.split('/').filter(Boolean);
  if (segments.some((s) => NAV.test(s))) return null;
  const idParam = [...u.searchParams.entries()].find(([, v]) => /^\d+$/.test(v) || (/^[a-z0-9-]{8,}$/i.test(v) && /\d/.test(v)));
  if (idParam) return `/${segments.join('/')}?${idParam[0]}=*`;
  const last = segments.at(-1);
  if (!last || !ITEM(last)) return null;
  return `/${segments.slice(0, -1).join('/')}/*`;
}

export interface JobLinks {
  links: string[];
  /** How they were found: the person's pattern, the page's structured data, or the most common job-like link shape. */
  how: 'pattern' | 'structured' | 'auto' | 'none';
}

/**
 * The links on a listing page that each lead to one job.
 * 1. With a pattern: same-site links containing it (case-insensitive).
 * 2. Structured data (JSON-LD JobPosting / ItemList) when the page has it.
 * 3. Otherwise the largest group of links sharing one path shape that names an item
 *    (e.g. /jobs/123, /job-detail/backend-developer-42), preferring shapes with job words.
 */
export function findJobLinks(html: string, pageUrl: string, pattern?: string | null): JobLinks {
  const base = new URL(pageUrl);
  const $ = load(html);
  const seen = new Map<string, URL>();
  $('a[href]').each((_, a) => {
    const u = sameSite($(a).attr('href') ?? '', base);
    if (u && !seen.has(u.toString())) seen.set(u.toString(), u);
  });

  const needle = pattern?.trim().toLowerCase();
  if (needle) {
    return { links: [...seen.keys()].filter((l) => l.toLowerCase().includes(needle)).slice(0, MAX_LINKS), how: 'pattern' };
  }

  const structured = new Set<string>();
  const nodes = ldNodes(html);
  for (const node of nodes) {
    const items = (node as { itemListElement?: unknown }).itemListElement;
    if (Array.isArray(items)) {
      for (const item of items as Record<string, unknown>[]) {
        const url = item?.url ?? (item?.item as Record<string, unknown> | undefined)?.url ?? (typeof item?.item === 'string' ? item.item : undefined);
        const u = typeof url === 'string' ? sameSite(url, base) : null;
        if (u) structured.add(u.toString());
      }
    }
  }
  for (const node of jobPostingNodes(nodes)) {
    const u = typeof node.url === 'string' ? sameSite(node.url, base) : null;
    if (u) structured.add(u.toString());
  }
  if (structured.size) return { links: [...structured].slice(0, MAX_LINKS), how: 'structured' };

  const groups = new Map<string, string[]>();
  for (const [link, u] of seen) {
    const s = shape(u);
    if (s) groups.set(s, [...(groups.get(s) ?? []), link]);
  }
  let best: { links: string[]; score: number } | null = null;
  for (const [s, links] of groups) {
    const wordy = JOB_WORDS.test(s) || links.filter((l) => JOB_WORDS.test(new URL(l).pathname)).length * 2 >= links.length;
    // One job-looking link is enough under a job path; otherwise a group of at least three.
    if (links.length < (wordy ? 1 : 3)) continue;
    const score = links.length * (wordy ? 3 : 1);
    if (!best || score > best.score) best = { links, score };
  }
  return best ? { links: best.links.slice(0, MAX_LINKS), how: 'auto' } : { links: [], how: 'none' };
}

/** The page's <title>, for a default name. */
export function pageTitle(html: string): string {
  return load(html)('title').first().text().replace(/\s+/g, ' ').trim().slice(0, 80);
}
