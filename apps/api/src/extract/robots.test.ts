import { describe, expect, it } from 'vitest';
import { RobotsCache } from './robots';

describe('RobotsCache', () => {
  const robots = 'User-agent: *\nDisallow: /search-jobs?\nDisallow: /cvs/\n';
  const fetchText = async (url: string) => (url.endsWith('/robots.txt') ? robots : null);

  it('allows pages robots.txt does not disallow and refuses the others', async () => {
    const cache = new RobotsCache(fetchText);
    await expect(cache.allowed('https://jobs.test/job-detail/1')).resolves.toBe(true);
    await expect(cache.allowed('https://jobs.test/cvs/2')).resolves.toBe(false);
  });

  it('fetches robots.txt once per host', async () => {
    let calls = 0;
    const cache = new RobotsCache(async (url) => { calls++; return fetchText(url); });
    await cache.allowed('https://jobs.test/a');
    await cache.allowed('https://jobs.test/b');
    expect(calls).toBe(1);
  });

  it('allows everything when there is no robots.txt', async () => {
    await expect(new RobotsCache(async () => null).allowed('https://jobs.test/anything')).resolves.toBe(true);
  });
});
