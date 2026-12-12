import { type CheerioAPI, load } from 'cheerio';

/** One post from a channel's public web preview (https://t.me/s/<handle>). */
export interface PreviewPost {
  postId: number;
  postedAt: Date;
  edited: boolean;
  text: string;
  links: string[];
  html: string;
}

export interface PreviewPage {
  channelTitle: string;
  posts: PreviewPost[];
  /** Smallest post id on the page, service messages included; page back with `?before=<id>`. */
  oldestPostId: number | null;
}

const TELEGRAM_APP_HOSTS = ['telegram.org', 'telegram.me'];

function textOf($: CheerioAPI, el: ReturnType<CheerioAPI>): string {
  const clone = el.clone();
  clone.find('br').replaceWith('\n');
  return clone.text().replace(/ /g, ' ').replace(/[ \t]+\n/g, '\n').trim();
}

export function parsePreview(html: string): PreviewPage {
  const $ = load(html);
  const channelTitle = $('.tgme_channel_info_header_title').first().text().trim();
  const posts: PreviewPost[] = [];
  let oldestPostId: number | null = null;

  $('.js-widget_message').each((_, node) => {
    const el = $(node);
    const id = Number((el.attr('data-post') ?? '').split('/').pop());
    if (!Number.isInteger(id)) return;
    oldestPostId = oldestPostId === null ? id : Math.min(oldestPostId, id);
    if (el.hasClass('service_message')) return;

    const body = el.find('.tgme_widget_message_text').first();
    const datetime = el.find('.tgme_widget_message_date time').attr('datetime');
    if (!datetime) return;
    const links = new Set<string>();
    body.find('a[href]').each((__, a) => {
      const href = $(a).attr('href') ?? '';
      if (!/^https?:\/\//.test(href)) return;
      let host: string;
      try {
        host = new URL(href).hostname;
      } catch {
        return; // a malformed link must not fail the whole page
      }
      if (!TELEGRAM_APP_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) links.add(href);
    });
    posts.push({
      postId: id,
      postedAt: new Date(datetime),
      edited: /\bedited\b/i.test(el.find('.tgme_widget_message_meta').text()),
      text: body.length ? textOf($, body) : '',
      links: [...links],
      html: $.html(el),
    });
  });

  return { channelTitle, posts, oldestPostId };
}
