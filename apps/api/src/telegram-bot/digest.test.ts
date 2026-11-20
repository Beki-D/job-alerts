import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { recordPostJobs } from '../jobs/merge';
import { testPrisma, wipe } from '../testing/db';
import { extractedJob, rawPost } from '../testing/factories';
import { DigestService, formatDigest, localParts } from './digest';
import { LinkService } from './link.service';

const prisma = testPrisma();
const settings = { timezone: 'Africa/Addis_Ababa', digestTime: '08:00', digestMinScore: 70, digestMaxItems: 2, webOrigin: 'http://localhost:4901' };

function sender() {
  const sent: { chatId: string; text: string }[] = [];
  return { sender: { send: async (chatId: string, text: string) => { sent.push({ chatId, text }); } }, sent };
}

async function linkedUser(chatId: string | null = '555') {
  const user = await prisma.user.create({ data: { name: 'U' } });
  await prisma.telegramLink.create({ data: { userId: user.id, linkCode: `code${Math.random()}`, chatId, linkedAt: chatId ? new Date() : null } });
  return user;
}

async function match(userId: string, score: number, title: string, status = 'NEW') {
  const p = await rawPost(prisma, 'freelance_ethio');
  const [jobId] = await recordPostJobs(prisma, p.id, [extractedJob({ title, applyUrl: `https://jobs.test/${title}` })]);
  return prisma.match.create({ data: { userId, jobId: jobId!, criteriaVersion: 1, score, status, reasons: { fits: ['remote'], concerns: [], unknown: [] } } });
}

// 08:30 in Addis Ababa (UTC+3) on 20 Nov 2026.
const AFTER = new Date('2026-11-20T05:30:00Z');
const BEFORE = new Date('2026-11-20T04:30:00Z');

describe('localParts', () => {
  it('gives the date and time in the configured zone', () => {
    expect(localParts(AFTER, 'Africa/Addis_Ababa')).toEqual({ date: '2026-11-20', time: '08:30' });
  });
});

describe('formatDigest', () => {
  it('digest.formats-items with score, company, deadline, link, escaping HTML', () => {
    const text = formatDigest([{ score: 91, title: 'Dev <Lead>', company: 'A & B', deadline: '2026-11-30', link: 'https://jobs.test/1' }], 'http://localhost:4901');
    expect(text).toContain('<b>91</b>');
    expect(text).toContain('Dev &lt;Lead&gt;');
    expect(text).toContain('A &amp; B');
    expect(text).toContain('deadline 2026-11-30');
    expect(text).toContain('href="https://jobs.test/1"');
  });
});

describe('DigestService', () => {
  beforeEach(() => wipe(prisma));
  afterAll(() => prisma.$disconnect());

  it('sends good new matches best first, at most the limit, and marks them notified', async () => {
    const user = await linkedUser();
    await match(user.id, 75, 'Second');
    await match(user.id, 95, 'First');
    await match(user.id, 72, 'Third');
    await match(user.id, 50, 'Too low');
    await match(user.id, 99, 'Hidden', 'HIDDEN');
    const { sender: s, sent } = sender();
    await new DigestService(prisma, s, settings).sendDue(AFTER);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.chatId).toBe('555');
    expect(sent[0]!.text.indexOf('First')).toBeLessThan(sent[0]!.text.indexOf('Second'));
    expect(sent[0]!.text).not.toContain('Third');
    expect(await prisma.match.count({ where: { notifiedAt: { not: null } } })).toBe(2);
  });

  it('digest.once-per-day', async () => {
    const user = await linkedUser();
    await match(user.id, 95, 'First');
    const { sender: s, sent } = sender();
    const digest = new DigestService(prisma, s, settings);
    await digest.sendDue(AFTER);
    await match(user.id, 96, 'Later');
    await digest.sendDue(new Date(AFTER.getTime() + 3_600_000));
    expect(sent).toHaveLength(1);
  });

  it('waits until the digest time', async () => {
    const user = await linkedUser();
    await match(user.id, 95, 'First');
    const { sender: s, sent } = sender();
    await new DigestService(prisma, s, settings).sendDue(BEFORE);
    expect(sent).toHaveLength(0);
  });

  it('digest.catch-up-on-start: a run later in the day still sends today\'s digest', async () => {
    const user = await linkedUser();
    await match(user.id, 95, 'First');
    const { sender: s, sent } = sender();
    await new DigestService(prisma, s, settings).sendDue(new Date('2026-11-20T15:00:00Z'));
    expect(sent).toHaveLength(1);
  });

  it('digest.nothing-new-no-message', async () => {
    await linkedUser();
    const { sender: s, sent } = sender();
    await new DigestService(prisma, s, settings).sendDue(AFTER);
    expect(sent).toHaveLength(0);
  });

  it('skips users who have not linked a chat', async () => {
    const user = await linkedUser(null);
    await match(user.id, 95, 'First');
    const { sender: s, sent } = sender();
    await new DigestService(prisma, s, settings).sendDue(AFTER);
    expect(sent).toHaveLength(0);
  });
});

describe('LinkService', () => {
  beforeEach(() => wipe(prisma));

  it('bot.links-chat-with-code', async () => {
    const user = await prisma.user.create({ data: { name: 'U' } });
    await prisma.telegramLink.create({ data: { userId: user.id, linkCode: 'abc123' } });
    await expect(new LinkService(prisma).link('abc123', '777')).resolves.toBe(true);
    expect(await prisma.telegramLink.findUniqueOrThrow({ where: { userId: user.id } })).toMatchObject({ chatId: '777' });
  });

  it('bot.wrong-code-refused', async () => {
    await expect(new LinkService(prisma).link('nope', '777')).resolves.toBe(false);
  });
});
