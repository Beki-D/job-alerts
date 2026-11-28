import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parsePreview } from './parse-preview';

const fixture = (name: string) => readFileSync(join(__dirname, '..', '..', '..', 'test', 'fixtures', 'tme', name), 'utf8');

describe('parsePreview', () => {
  const page = parsePreview(fixture('page-latest.html'));

  it('reads the channel title', () => {
    expect(page.channelTitle).toBe('Demo Jobs & More');
  });

  it('skips service messages and keeps posts in page order', () => {
    expect(page.posts.map((p) => p.postId)).toEqual([1002, 1003]);
  });

  it('reads id, time, text with line breaks and decoded entities', () => {
    const p = page.posts[0]!;
    expect(p.postId).toBe(1002);
    expect(p.postedAt.toISOString()).toBe('2026-11-18T07:15:00.000Z');
    expect(p.edited).toBe(false);
    expect(p.text.split('\n')[0]).toBe('Job Title: Backend Developer');
    expect(p.text).toContain('Build APIs & services');
  });

  it('collects outbound links but not Telegram app links', () => {
    expect(page.posts[0]!.links).toEqual(['https://example-jobs.test/job/1002']);
    expect(page.posts[1]!.links).toEqual(['https://t.me/demo_jobs']);
  });

  it('notices edited posts', () => {
    expect(page.posts[1]!.edited).toBe(true);
  });

  it('gives the oldest post id on the page (including service messages) for paging back', () => {
    expect(page.oldestPostId).toBe(1001);
  });

  it('handles an empty page', () => {
    expect(parsePreview(fixture('page-empty.html'))).toMatchObject({ posts: [], oldestPostId: null });
  });

  it('final.bad-link a malformed link is skipped instead of failing the page', () => {
    const html = '<div class="js-widget_message" data-post="c/5"><div class="tgme_widget_message_text"><a href="http://exa mple.com/%">x</a> ok</div><a class="tgme_widget_message_date"><time datetime="2026-11-20T08:00:00Z"></time></a></div>';
    expect(parsePreview(html).posts[0]).toMatchObject({ postId: 5, links: [] });
  });
});
\n