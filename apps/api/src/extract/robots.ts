import robotsParser from 'robots-parser';
import { USER_AGENT } from '../sources/telegram/fetch-preview';

/** robots.txt per host, fetched once. No robots.txt means everything is allowed. */
export class RobotsCache {
  private readonly byHost = new Map<string, Promise<ReturnType<typeof robotsParser> | null>>();

  constructor(private readonly fetchText: (url: string) => Promise<string | null>) {}

  async allowed(url: string): Promise<boolean> {
    const { origin } = new URL(url);
    let robots = this.byHost.get(origin);
    if (!robots) {
      const robotsUrl = `${origin}/robots.txt`;
      robots = this.fetchText(robotsUrl)
        .then((text) => (text ? robotsParser(robotsUrl, text) : null))
        .catch(() => null);
      this.byHost.set(origin, robots);
    }
    const parsed = await robots;
    return parsed ? parsed.isAllowed(url, USER_AGENT) !== false : true;
  }
}
