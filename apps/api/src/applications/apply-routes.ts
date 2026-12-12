import { isIP } from 'node:net';
import { load } from 'cheerio';
import { applyContacts } from '../jobs/contacts';
import { afriworkLaunch } from './telegram-apply';

export type ApplyRoute = { kind: 'website' | 'email' | 'telegram' | 'telegram-mini-app' | 'source'; url: string; label: string; evidence: string };
type Sighting = { url: string | null; postId: number; text: string; html: string; links: unknown; _count: { sightings: number };
  source: { label: string; handle: string; type: string } };

const applyLabel = /^(apply|apply now|apply here|apply for (?:this job|this position)|application form|submit (?:an |your )?application)$/i;
const hostedForm = /^(forms\.gle|docs\.google\.com|(?:[\w-]+\.)?myworkdayjobs\.com|(?:boards|job-boards)\.greenhouse\.io|jobs\.lever\.co|jobs\.ashbyhq\.com|apply\.workable\.com|jobs\.smartrecruiters\.com)$/i;
const telegram = (url: URL) => /^(?:www\.)?(t\.me|telegram\.me)$/i.test(url.hostname);

export function publicHttps(value: string, base?: string): URL | null {
  try {
    const url = new URL(value, base);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || !url.hostname.includes('.')
      || isIP(url.hostname) || /\.(local|localhost|internal|home|lan|test|invalid)\.?$/i.test(url.hostname)
      || /(?:^|\/)(logout|signout|delete|withdraw|pay|checkout|payment|submit|formResponse)(?:\/|$)/i.test(url.pathname)
      || url.href.length > 2000) return null;
    return url;
  } catch { return null; }
}

export function applicationRoutes(job: { applyUrl: string | null; title: string }, sightings: Sighting[]): ApplyRoute[] {
  const routes = new Map<string, ApplyRoute>();
  const add = (route: ApplyRoute) => { if (!routes.has(route.url)) routes.set(route.url, route); };
  const link = (value: string, label: string, evidence: string, base?: string) => {
    const url = publicHttps(value, base);
    if (!url) return;
    const miniApp = afriworkLaunch(url.href);
    add({ kind: miniApp ? 'telegram-mini-app' : telegram(url) ? 'telegram' : 'website', url: url.href,
      label: miniApp ? 'Afriwork in Telegram' : label, evidence });
  };
  if (job.applyUrl) {
    if (/^mailto:/i.test(job.applyUrl)) {
      for (const address of applyContacts([job.applyUrl.split('?')[0]!]).emails) {
        add({ kind: 'email', url: `mailto:${address}`, label: address, evidence: 'Job application instructions' });
      }
    } else link(job.applyUrl, 'Application link', 'Job application instructions');
  }
  for (const post of sightings) {
    // A shared digest can contain a different apply link for every opening.
    if (post._count.sightings !== 1) continue;
    const $ = load(post.html.slice(0, 200_000));
    for (const anchor of $('a[href]').toArray()) {
      const label = $(anchor).text().replace(/\s+/g, ' ').trim();
      const href = $(anchor).attr('href')!;
      const afriworkDetails = afriworkLaunch(href)?.exact && ($(anchor).hasClass('tgme_widget_message_inline_button') || /^view details\b/i.test(label));
      if (applyLabel.test(label) || afriworkDetails) link(href, 'Application link', post.source.label, post.url ?? undefined);
    }
    for (const value of Array.isArray(post.links) ? post.links : []) {
      if (typeof value !== 'string') continue;
      const url = publicHttps(value);
      const recognized = url && hostedForm.test(url.hostname) && url.pathname.length > 1 && (url.hostname !== 'docs.google.com' || url.pathname.startsWith('/forms/'));
      if (url && (recognized || afriworkLaunch(url.href)?.exact || /\/apply(?:\/|$)/i.test(url.pathname)
        || (telegram(url) && /^(start|startapp)$/.test([...url.searchParams.keys()].at(0) ?? '')))) {
        link(value, 'Application link', post.source.label);
      }
    }
    const contacts = applyContacts([post.text], [post.source.handle]);
    for (const email of contacts.emails) add({ kind: 'email', url: `mailto:${email}`, label: email, evidence: post.source.label });
    for (const handle of contacts.telegram) {
      if (['afriworkapplicantbot', 'freelanceethbot'].includes(handle.toLowerCase()) && post.source.handle.toLowerCase() === 'freelance_ethio') continue;
      add({ kind: 'telegram', url: `https://t.me/${handle}`, label: `@${handle}`, evidence: post.source.label });
    }
  }
  for (const post of sightings) {
    const url = publicHttps(post.url ?? `https://t.me/${post.source.handle}/${post.postId}`);
    if (url) {
      if (post._count.sightings === 1 && afriworkLaunch(url.href) && ![...routes.values()].some(route => route.kind === 'telegram-mini-app')) {
        link(url.href, 'Afriwork in Telegram', post.source.label);
      } else add({ kind: telegram(url) ? 'source' : 'website', url: url.href, label: 'Original job posting', evidence: post.source.label });
    }
  }
  return [...routes.values()].slice(0, 12);
}
