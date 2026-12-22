import { RobotsCache } from '../../extract/robots';
import { HostThrottle, politeGet } from '../telegram/fetch-preview';

/** Fetches a page of a job website. Same manners as the channel reader: robots.txt, one request per host every few seconds. */
export interface SiteFetcher {
  /** The page's HTML. Throws when robots.txt forbids it or the site does not answer. */
  fetchPage(url: string): Promise<string>;
}

export const SITE_FETCHER = Symbol('SITE_FETCHER');

export class NotAllowedByRobots extends Error {
  constructor(url: string) {
    super(`The site's robots.txt does not allow reading ${url}`);
    this.name = 'NotAllowedByRobots';
  }
}

export class HttpSiteFetcher implements SiteFetcher {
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

  async fetchPage(url: string): Promise<string> {
    if (!(await this.robots.allowed(url))) throw new NotAllowedByRobots(url);
    return politeGet(url, this.throttle);
  }
}
