import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { recordPostJobs } from '../jobs/merge';
import { testPrisma, wipe } from '../testing/db';
import { defaultSet, extractedJob, rawPost } from '../testing/factories';
import { DigestService, formatDigest, localParts, roundRobin } from './digest';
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

/** A fresh match in `setId` (default: the user's first set). */
async function match(userId: string, score: number, title: string, status = 'NEW', setId?: string) {
  const p = await rawPost(prisma, 'freelance_ethio');
  const [jobId] = await recordPostJobs(prisma, p.id, [extractedJob({ title, applyUrl: `https://jobs.test/${title}` })]);
  const set = setId ?? (await defaultSet(prisma, userId)).set.id;
  const criteria = await prisma.criteria.findFirstOrThrow({ where: { setId: set }, orderBy: { version: 'desc' } });
  return prisma.match.create({ data: { userId, setId: set, criteriaId: criteria.id, jobId: jobId!, score, status, reasons: { fits: ['remote'], concerns: [], unknown: [] } } });
}

async function addSet(userId: string, name: string, position: number) {
  const set = await prisma.criteriaSet.create({ data: { userId, name, position } });
  await prisma.criteria.create({ data: { userId, setId: set.id, version: 1 } });
  return set;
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
    const text = formatDigest([{ name: null, items: [{ score: 91, title: 'Dev <Lead>', company: 'A & B', deadline: '2026-11-30', link: 'https://jobs.test/1' }] }], 'http://localhost:4901');
    expect(text).toContain('<b>91</b>');
    expect(text).toContain('Dev &lt;Lead&gt;');
    expect(text).toContain('A &amp; B');
    expect(text).toContain('deadline 2026-11-30');
    expect(text).toContain('href="https://jobs.test/1"');
  });

  it('puts each set under its own heading, in the order given, and skips empty sets', () => {
    const item = (title: string) => ({ score: 80, title, company: null, deadline: null, link: `https://jobs.test/${title}` });
    const text = formatDigest([{ name: 'Remote <dev>', items: [item('A')] }, { name: 'Empty', items: [] }, { name: 'Local', items: [item('B')] }], 'http://x');
    expect(text).toContain('<b>Remote &lt;dev&gt;</b>');
    expect(text).not.toContain('Empty');
    expect(text.indexOf('Remote')).toBeLessThan(text.indexOf('Local'));
    expect(text.indexOf('A</a>')).toBeLessThan(text.indexOf('Local'));
  });
});

describe('roundRobin', () => {
  it('takes one item from each list in turn, giving unused turns to the others', () => {
    expect(roundRobin([['a1', 'a2', 'a3', 'a4'], ['b1'], ['c1', 'c2', 'c3']], 5)).toEqual([['a1', 'a2'], ['b1'], ['c1', 'c2']]);
    expect(roundRobin([['a1'], [], ['c1', 'c2', 'c3', 'c4']], 4)).toEqual([['a1'], [], ['c1', 'c2', 'c3']]);
    expect(roundRobin([['a1'], ['b1']], 10)).toEqual([['a1'], ['b1']]);
  });
});

describe('DigestService', () => {
  beforeEach(() => wipe(prisma));
  afterAll(() => prisma.$disconnect());

  it('sends due items without new matches only after opt-in and only once per day', async () => {
    const user = await linkedUser();
    const job = await prisma.job.create({ data: { title: 'Fixture application', description: 'x', language: 'en', mergeKey: 'digest-follow-up' } });
    await prisma.application.create({ data: { userId: user.id, jobId: job.id, status: 'APPLIED', followUp: new Date('2026-11-19') } });
    const closing = await prisma.job.create({ data: { title: 'Closing role', description: 'x', language: 'en', mergeKey: 'digest-closing', deadline: new Date('2026-11-22') } });
    await prisma.application.create({ data: { userId: user.id, jobId: closing.id, status: 'SAVED', bookmarked: true } });
    const { sender: s, sent } = sender();
    const service = new DigestService(prisma, s, settings);
    expect(await service.sendDue(AFTER)).toBe(0);
    await prisma.telegramLink.update({ where: { userId: user.id }, data: { includeDue: true, lastDigestOn: null } });
    expect(await service.sendDue(AFTER)).toBe(1);
    expect(await service.sendDue(AFTER)).toBe(0);
    expect(sent[0]!.text).toContain('Follow up 2026-11-19');
    expect(sent[0]!.text).toContain('Deadline 2026-11-22');
  });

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

  it('shares the limit between sets in turns and groups the message by set in set order', async () => {
    const user = await linkedUser();
    const first = (await defaultSet(prisma, user.id)).set;
    await prisma.criteriaSet.update({ where: { id: first.id }, data: { name: 'Local' } });
    const remote = await addSet(user.id, 'Remote', 1);
    await match(user.id, 99, 'Local A', 'NEW', first.id);
    await match(user.id, 98, 'Local B', 'NEW', first.id);
    await match(user.id, 71, 'Remote A', 'NEW', remote.id);
    const { sender: s, sent } = sender();
    await new DigestService(prisma, s, settings).sendDue(AFTER);
    const text = sent[0]!.text;
    // Limit 2: one from each set, even though Local B scored higher than Remote A.
    expect(text).toContain('Local A');
    expect(text).toContain('Remote A');
    expect(text).not.toContain('Local B');
    expect(text.indexOf('<b>Local</b>')).toBeLessThan(text.indexOf('<b>Remote</b>'));
  });

  it('leaves out stale scores and archived sets', async () => {
    const user = await linkedUser();
    const first = (await defaultSet(prisma, user.id)).set;
    const archived = await addSet(user.id, 'Old', 1);
    await match(user.id, 95, 'Archived one', 'NEW', archived.id);
    await prisma.criteriaSet.update({ where: { id: archived.id }, data: { archivedAt: new Date() } });
    await match(user.id, 90, 'Stale one', 'NEW', first.id);
    await prisma.criteria.create({ data: { userId: user.id, setId: first.id, version: 2, description: 'changed' } });
    await match(user.id, 80, 'Fresh one', 'NEW', first.id);
    const { sender: s, sent } = sender();
    await new DigestService(prisma, s, settings).sendDue(AFTER);
    expect(sent[0]!.text).toContain('Fresh one');
    expect(sent[0]!.text).not.toContain('Stale one');
    expect(sent[0]!.text).not.toContain('Archived one');
    // One active set: no headings.
    expect(sent[0]!.text).not.toContain('<b>Default</b>');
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
