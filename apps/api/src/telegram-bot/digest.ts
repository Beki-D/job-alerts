import { Inject, Injectable, Logger } from '@nestjs/common';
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

/** Telegram HTML message: best first, one line per job with a link. */
export function formatDigest(items: DigestItem[], webOrigin: string): string {
  const lines = items.map((i) => {
    const who = i.company ? ` · ${esc(i.company)}` : '';
    const when = i.deadline ? ` · deadline ${i.deadline}` : '';
    return `<b>${i.score}</b> <a href="${esc(i.link)}">${esc(i.title)}</a>${who}${when}`;
  });
  return [`<b>New job matches</b>`, '', ...lines, '', `All matches: ${esc(webOrigin)}`].join('\n');
}

/** Once a day per linked user, at or after the digest time (or on the first run after it): new good matches. */
@Injectable()
export class DigestService {
  private readonly log = new Logger('digest');

  constructor(
    private readonly prisma: PrismaService,
    @Inject(DIGEST_SENDER) private readonly sender: DigestSender,
    @Inject(DIGEST_SETTINGS) private readonly settings: DigestSettings,
  ) {}

  async sendDue(now: Date = new Date()): Promise<number> {
    const { date, time } = localParts(now, this.settings.timezone);
    if (time < this.settings.digestTime) return 0;
    const today = new Date(`${date}T00:00:00Z`);
    const links = await this.prisma.telegramLink.findMany({
      where: { chatId: { not: null }, OR: [{ lastDigestOn: null }, { lastDigestOn: { lt: today } }] },
    });
    let sent = 0;
    for (const link of links) {
      const matches = await this.prisma.match.findMany({
        where: { userId: link.userId, status: 'NEW', notifiedAt: null, score: { gte: this.settings.digestMinScore }, job: { status: 'OPEN' } },
        include: { job: { include: { sightings: { include: { rawPost: { include: { source: true } } }, take: 1 } } } },
        orderBy: { score: 'desc' },
        take: this.settings.digestMaxItems,
      });
      if (matches.length) {
        const items: DigestItem[] = matches.map((m) => {
          const s = m.job.sightings[0];
          const postLink = s ? `https://t.me/${s.rawPost.source.handle}/${s.rawPost.postId}` : this.settings.webOrigin;
          return { score: m.score, title: m.job.title, company: m.job.company, deadline: m.job.deadline?.toISOString().slice(0, 10) ?? null, link: m.job.applyUrl ?? postLink };
        });
        await this.sender.send(link.chatId!, formatDigest(items, this.settings.webOrigin));
        await this.prisma.match.updateMany({ where: { id: { in: matches.map((m) => m.id) } }, data: { notifiedAt: now } });
        sent++;
      }
      await this.prisma.telegramLink.update({ where: { userId: link.userId }, data: { lastDigestOn: today } });
    }
    if (sent) this.log.log(`sent ${sent} digest(s)`);
    return sent;
  }
}
