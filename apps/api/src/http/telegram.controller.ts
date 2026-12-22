import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Put } from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service';
import { BotService, BotTokenRejected } from '../telegram-bot/bot.service';
import { CurrentUser } from './current-user';
import { parseBody } from './validate';

/** A BotFather token: "<bot id>:<secret>". */
const token = z.string().trim().regex(/^\d{5,}:[A-Za-z0-9_-]{30,}$/, 'this does not look like a bot token from @BotFather (digits, a colon, then letters)');

@Controller('telegram')
export class TelegramController {
  constructor(private readonly prisma: PrismaService, private readonly bot: BotService, private readonly user: CurrentUser) {}

  /** The /start code to send the bot, whether a chat is linked, and the bot (null when none is set up). The token itself is never returned. */
  @Get('link')
  async link() {
    const link = await this.prisma.telegramLink.findUnique({ where: { userId: await this.user.id() } });
    const status = this.bot.status();
    return { linkCode: link?.linkCode ?? null, linked: Boolean(link?.chatId), botUsername: status.username,
      tokenSource: status.tokenSource, botError: status.error, includeDue: link?.includeDue ?? false };
  }

  @Put('due')
  async due(@Body() raw: unknown) {
    const { includeDue } = parseBody(z.object({ includeDue: z.boolean() }), raw);
    const result = await this.prisma.telegramLink.updateMany({
      where: { userId: await this.user.id(), chatId: { not: null } }, data: { includeDue },
    });
    if (!result.count) throw new ConflictException('Link the Telegram digest first.');
    return this.link();
  }

  /** Sets the digest bot from a BotFather token; Telegram checks it first. */
  @Put('bot')
  async setBot(@Body() raw: unknown) {
    const input = parseBody(z.object({ token }), raw);
    try {
      await this.bot.setToken(input.token);
    } catch (err) {
      if (err instanceof BotTokenRejected) throw new BadRequestException(err.message);
      throw err;
    }
    return this.link();
  }

  @Delete('bot')
  @HttpCode(204)
  async removeBot() {
    await this.bot.clearToken();
  }
}
