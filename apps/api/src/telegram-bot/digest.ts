import { Inject, Injectable, Logger } from '@nestjs/common';
import { activeSets, currentCriteria, freshMatchWhere } from '../criteria/ownership';
import { PrismaService } from '../prisma/prisma.service';

export const DIGEST_SENDER = Symbol('DIGEST_SENDER');
export const DIGEST_SETTINGS = Symbol('DIGEST_SETTINGS');

export interface DigestSender {
  send(chatId: string, html: string): Promise<void>;
}

export interface DigestSettings {
  timezone: string;
  digestTime: string;
  digestMinScore: number;
  digestMaxItems: number;
  webOrigin: string;
}

export interface DigestItem {
  score: number;
  title: string;
  company: string | null;
  deadline: string | null;
  link: string;
}

/** Date (YYYY-MM-DD) and time (HH:MM) of an instant in a time zone. */
export function localParts(at: Date, timeZone: string): { date: string; time: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** One criteria set's part of the digest; name is null when the person has only one set. */
export interface DigestGroup {
  name: string | null;
  items: DigestItem[];
}

interface DueItem { title: string; date: string; kind: 'Follow up' | 'Deadline'; link: string }

/**
 * Takes up to `max` items from per-set lists (each best first), one from each set in turn, in set
 * order. A set with fewer items leaves its turns to the others; no set's scores are compared with another's.
 */
export function roundRobin<T>(lists: T[][], max: number): T[][] {
  const taken = lists.map(() => [] as T[]);
  let n = 0;
  for (let round = 0; n < max; round++) {
    let any = false;
    for (const [i, list] of lists.entries()) {
      if (n >= max) break;
      const item = list[round];
      if (item === undefined) continue;
      taken[i]!.push(item);
      any = true;
      n++;
    }
    if (!any) break;
  }
  return taken;
}

const line = (i: DigestItem) => {
  const who = i.company ? ` · ${esc(i.company)}` : '';
  const when = i.deadline ? ` · deadline ${i.deadline}` : '';
  return `<b>${i.score}</b> <a href="${esc(i.link)}">${esc(i.title)}</a>${who}${when}`;
};

/** Telegram HTML message: one section per criteria set in set order, best first within each. */
export function formatDigest(groups: DigestGroup[], webOrigin: string, due: DueItem[] = []): string {
  const body = groups
    .filter((g) => g.items.length)
    .flatMap((g, i) => [...(i > 0 ? [''] : []), ...(g.name ? [`<b>${esc(g.name)}</b>`] : []), ...g.items.map(line)]);
  const dueLines = due.map(item => `${item.kind} ${item.date} · <a href="${esc(item.link)}">${esc(item.title.slice(0, 100))}</a>`);
  return [
    ...(body.length ? ['<b>New job matches</b>', '', ...body, ''] : []),
    ...(due.length ? ['<b>Due today and coming up</b>', ...dueLines, ''] : []),
    `All matches: ${esc(webOrigin)}`,
  ].join('\n');
}

/** Once a day per linked user, at or after the digest time (or on the first run after it): new good matches. */
@Injectable()
export class DigestService {
  private readonly log = new Logger('digest');
  private sending = false;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(DIGEST_SENDER) private readonly sender: DigestSender,
    @Inject(DIGEST_SETTINGS) private readonly settings: DigestSettings,
  ) {}

  async sendDue(now: Date = new Date()): Promise<number> {
    if (this.sending) return 0;
    this.sending = true;
    try { return await this.sendDay(now); }
    finally { this.sending = false; }
  }

  private async sendDay(now: Date): Promise<number> {
    const { date, time } = localParts(now, this.settings.timezone);
    if (time < this.settings.digestTime) return 0;
    const today = new Date(`${date}T00:00:00Z`);
    const links = await this.prisma.telegramLink.findMany({
      where: { chatId: { not: null }, OR: [{ lastDigestOn: null }, { lastDigestOn: { lt: today } }] },
    });
    let sent = 0;
    for (const link of links) {
      const groups = await this.pick(link.userId);
      const ids = groups.flatMap((g) => g.ids);
      const due = link.includeDue ? await this.dueItems(link.userId, today) : [];
      if (ids.length || due.length) {
        await this.sender.send(link.chatId!, formatDigest(groups, this.settings.webOrigin, due));
        sent++;
      }
      await this.prisma.$transaction([
        this.prisma.match.updateMany({ where: { id: { in: ids } }, data: { notifiedAt: now } }),
        this.prisma.telegramLink.update({ where: { userId: link.userId }, data: { lastDigestOn: today } }),
      ]);
    }
    if (sent) this.log.log(`sent ${sent} digest(s)`);
    return sent;
  }

  private async dueItems(userId: string, today: Date): Promise<DueItem[]> {
    const soon = new Date(today.getTime() + 3 * 86_400_000);
    const select = { id: true, followUp: true, job: { select: { title: true, deadline: true } } } as const;
    const [followUps, closing] = await Promise.all([
      this.prisma.application.findMany({
        where: { userId, status: 'APPLIED', followUp: { lte: today },
          OR: [{ outcome: null }, { outcome: { notIn: ['OFFER', 'REJECTED', 'WITHDRAWN'] } }] },
        select, orderBy: [{ followUp: 'asc' }, { id: 'asc' }], take: 5,
      }),
      this.prisma.application.findMany({
        where: { userId, bookmarked: true, status: { not: 'APPLIED' }, job: { status: 'OPEN', deadline: { gte: today, lte: soon } } },
        select, orderBy: [{ job: { deadline: 'asc' } }, { id: 'asc' }], take: 5,
      }),
    ]);
    const link = (id: string) => `${this.settings.webOrigin.replace(/\/$/, '')}/#applications/${id}`;
    return [
      ...followUps.map(a => ({ title: a.job.title, date: a.followUp!.toISOString().slice(0, 10), kind: 'Follow up' as const, link: link(a.id) })),
      ...closing.map(a => ({ title: a.job.title, date: a.job.deadline!.toISOString().slice(0, 10), kind: 'Deadline' as const, link: link(a.id) })),
    ];
  }

  /**
   * New, un-notified, good matches whose score is fresh (stale ones wait until they are scored again by
   * their set), shared between the active sets in turns.
   */
  private async pick(userId: string): Promise<(DigestGroup & { ids: string[] })[]> {
    const sets = await activeSets(this.prisma, userId);
    const fresh = freshMatchWhere(await currentCriteria(this.prisma, sets.map((s) => s.id)));
    const max = this.settings.digestMaxItems;
    const perSet = await Promise.all(
      sets.map((s) =>
        this.prisma.match.findMany({
          where: { AND: [{ userId, setId: s.id, status: 'NEW', notifiedAt: null, score: { gte: this.settings.digestMinScore }, job: { status: 'OPEN' } }, fresh] },
          include: { job: { include: { sightings: { include: { rawPost: { include: { source: true } } }, take: 1 } } } },
          orderBy: [{ score: 'desc' }, { id: 'asc' }],
          take: max,
        }),
      ),
    );
    return roundRobin(perSet, max).map((matches, i) => ({
      name: sets.length > 1 ? sets[i]!.name : null,
      ids: matches.map((m) => m.id),
      items: matches.map((m) => {
        const s = m.job.sightings[0];
        const postLink = s ? (s.rawPost.url ?? `https://t.me/${s.rawPost.source.handle}/${s.rawPost.postId}`) : this.settings.webOrigin;
        return { score: m.score, title: m.job.title, company: m.job.company, deadline: m.job.deadline?.toISOString().slice(0, 10) ?? null, link: m.job.applyUrl ?? postLink };
      }),
    }));
  }
}
