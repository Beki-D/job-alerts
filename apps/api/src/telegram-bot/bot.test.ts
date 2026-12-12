import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { testPrisma, wipe } from '../testing/db';
import { BotService } from './bot.service';
import { LinkService } from './link.service';

const prisma = testPrisma();

describe('BotService.replyTo', () => {
  beforeEach(() => wipe(prisma));
  afterAll(() => prisma.$disconnect());

  const bot = () => new BotService(new LinkService(prisma), { telegramBotToken: '', scheduleEnabled: false }, prisma);

  it('links with /start <code> and says so', async () => {
    const user = await prisma.user.create({ data: { name: 'U' } });
    await prisma.telegramLink.create({ data: { userId: user.id, linkCode: 'abc123' } });
    expect(await bot().replyTo('/start abc123', '42')).toMatch(/linked/i);
    expect((await prisma.telegramLink.findFirstOrThrow()).chatId).toBe('42');
  });

  it('refuses an unknown code', async () => {
    expect(await bot().replyTo('/start wrong', '42')).toMatch(/not recognised/i);
  });

  it('explains how to link for anything else', async () => {
    expect(await bot().replyTo('hello', '42')).toMatch(/\/start/);
  });
});
