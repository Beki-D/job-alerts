import { load } from 'cheerio';
import { HostThrottle, politeGet } from '../sources/telegram/fetch-preview';
import { RobotsCache } from './robots';

/** Fetches the readable text of a job's own page, or null when not allowed or not reachable. */
export interface DetailFetcher {
  fetchText(url: string): Promise<string | null>;
}

export const DETAIL_FETCHER = Symbol('DETAIL_FETCHER');

/** The main readable text of a page: article/main content, without navigation, scripts or footers. */
export function mainText(html: string): string {
  const $ = load(html);
  $('script, style, noscript, nav, header, footer, aside, form, iframe, svg').remove();
  const root = $('article').first().length ? $('article').first() : $('main').first().length ? $('main').first() : $('body');
  root.find('br').replaceWith('\n');
  root.find('p, h1, h2, h3, h4, li, div').each((_, el) => {
    $(el).append('\n');
  });
  return root
    .text()
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .slice(0, 8000);
}

export class HttpDetailFetcher implements DetailFetcher {
  private readonly robots: RobotsCache;

  constructor(private readonly throttle = new HostThrottle()) {
    this.robots = new RobotsCache(async (url) => {
      try {
        return await politeGet(url, this.throttle, 1);
      } catch {
        return null;
      }
    });
  }

  async fetchText(url: string): Promise<string | null> {
    if (!(await this.robots.allowed(url))) return null;
    try {
      return mainText(await politeGet(url, this.throttle));
    } catch {
      return null;
    }
  }
}
