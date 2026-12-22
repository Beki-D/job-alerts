import { load } from 'cheerio';
import { mainText } from '../../extract/detail-page';
import { amharicShare, parseEmployment } from '../../extract/patterns/labels';
import type { ExtractedJob } from '../../extract/types';

type Node = Record<string, unknown>;

/** Every JSON-LD object on the page, @graph and arrays flattened. Broken blocks are skipped. */
export function ldNodes(html: string): Node[] {
  const $ = load(html);
  const out: Node[] = [];
  const walk = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') {
      out.push(v as Node);
      if (Array.isArray((v as Node)['@graph'])) walk((v as Node)['@graph']);
    }
  };
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      walk(JSON.parse($(el).text().trim()));
    } catch {
      /* invalid JSON-LD: ignore */
    }
  });
  return out;
}

const isType = (n: Node, type: string) => {
  const t = n['@type'];
  return t === type || (Array.isArray(t) && t.includes(type));
};

export const jobPostingNodes = (nodes: Node[]) => nodes.filter((n) => isType(n, 'JobPosting'));

const str = (v: unknown): string | null => {
  if (typeof v === 'string') return v.trim() || null;
  if (typeof v === 'number') return String(v);
  if (v && typeof v === 'object' && !Array.isArray(v)) return str((v as Node).name);
  return null;
};
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);

/** HTML (descriptions are often HTML) → plain text with line breaks. */
function htmlText(value: string): string {
  const $ = load(`<div id="x">${value}</div>`);
  $('#x br').replaceWith('\n');
  $('#x p, #x li, #x h1, #x h2, #x h3, #x h4, #x div').each((_, el) => {
    $(el).append('\n');
  });
  return $('#x').text().split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
}

/** "2026-12-31", "2026-12-31T23:59:00+03:00" → that calendar date at 00:00 UTC; null when not a date. */
function dateOnly(v: unknown): Date | null {
  const s = str(v);
  const m = s?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const d = new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

function location(n: Node): string | null {
  const parts = list(n.jobLocation).map((loc) => {
    const address = (loc as Node | undefined)?.address;
    if (typeof address === 'string') return address.trim();
    const a = (address ?? {}) as Node;
    return [str(a.addressLocality), str(a.addressRegion), str(a.addressCountry)].filter(Boolean).join(', ') || str(loc);
  });
  return [...new Set(parts.filter((p): p is string => Boolean(p)))].join('; ') || null;
}

const PERIODS: Record<string, ExtractedJob['salaryPeriod']> = { MONTH: 'month', YEAR: 'year', HOUR: 'hour', DAY: 'day' };

function salary(n: Node): Pick<ExtractedJob, 'salaryAmount' | 'salaryCurrency' | 'salaryPeriod' | 'salaryText'> {
  const none = { salaryAmount: null, salaryCurrency: null, salaryPeriod: null, salaryText: null };
  const base = n.baseSalary;
  if (base === undefined || base === null) return none;
  if (typeof base === 'string' || typeof base === 'number') return { ...none, salaryText: String(base) };
  const b = base as Node;
  const value = (typeof b.value === 'object' && b.value !== null ? b.value : { value: b.value }) as Node;
  const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && /^\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : null);
  const amount = num(value.value) ?? num(value.minValue);
  const max = num(value.maxValue);
  const currency = str(b.currency)?.toUpperCase() ?? null;
  const unit = (str(value.unitText) ?? str(b.unitText) ?? '').toUpperCase();
  const period = PERIODS[unit] ?? null;
  if (amount === null) return none;
  const range = max !== null && max !== amount ? `${amount.toLocaleString('en-US')}–${max.toLocaleString('en-US')}` : amount.toLocaleString('en-US');
  return {
    salaryAmount: amount,
    salaryCurrency: currency,
    salaryPeriod: period,
    salaryText: [currency, range, period ? `per ${period}` : null].filter(Boolean).join(' '),
  };
}

/** Jobs from the page's schema.org JobPosting data (the form job boards publish for search engines). */
export function jobsFromStructuredData(html: string, pageUrl: string): ExtractedJob[] {
  return jobPostingNodes(ldNodes(html))
    .map((n, i): ExtractedJob | null => {
      const title = str(n.title) ?? str(n.name);
      if (!title) return null;
      const description = htmlText(str(n.description) ?? '').slice(0, 8000);
      const { employmentType, workArrangement } = parseEmployment(list(n.employmentType).map((e) => String(e).replace(/_/g, ' ')).join(' ') || null);
      const remote = list(n.jobLocationType).some((t) => String(t).toUpperCase() === 'TELECOMMUTE');
      const validThrough = dateOnly(n.validThrough);
      const share = amharicShare(`${title}\n${description}`);
      return {
        positionIndex: i,
        title: title.slice(0, 200),
        company: str(n.hiringOrganization),
        location: location(n) ?? (remote ? 'Remote' : null),
        employmentType,
        workArrangement: remote ? 'Remote' : workArrangement,
        ...salary(n),
        deadline: validThrough,
        deadlineText: str(n.validThrough),
        applyUrl: pageUrl,
        description: description || title,
        language: share > 0.3 ? 'am' : share > 0.05 ? 'mixed' : 'en',
        truncated: false,
      };
    })
    .filter((j): j is ExtractedJob => j !== null);
}

/** What is kept of a job page: its readable text, a small HTML part (title, heading, structured data) and when it was posted. */
export interface JobPage {
  text: string;
  html: string;
  postedAt: Date | null;
}

export function readJobPage(html: string): JobPage {
  const $ = load(html);
  const postings = jobPostingNodes(ldNodes(html));
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const title = $('title').first().text().replace(/\s+/g, ' ').trim();
  const heading = $('h1').first().text().replace(/\s+/g, ' ').trim();
  const keep = [
    title ? `<title>${esc(title)}</title>` : '',
    heading ? `<h1>${esc(heading)}</h1>` : '',
    ...postings.map((p) => `<script type="application/ld+json">${JSON.stringify(p).replace(/</g, '\\u003c')}</script>`),
  ].filter(Boolean).join('\n');
  let text = mainText(html);
  // Script-rendered pages may have little readable text but full structured data.
  if (text.length < 200 && postings.length) {
    text = postings.map((p) => [str(p.title) ?? str(p.name), str(p.hiringOrganization), htmlText(str(p.description) ?? '')].filter(Boolean).join('\n')).join('\n\n').slice(0, 8000);
  }
  const posted = postings.map((p) => dateOnly(p.datePosted)).find((d) => d !== null) ?? null;
  return { text, html: keep, postedAt: posted };
}

/** The page's main heading (a job page's heading is usually the job title). */
export function pageHeading(html: string): string | null {
  const h1 = load(html)('h1').first().text().replace(/\s+/g, ' ').trim();
  return h1 && h1.length <= 150 ? h1 : null;
}
