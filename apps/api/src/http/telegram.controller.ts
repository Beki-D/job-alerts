import { Controller, Get } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { BotService } from '../telegram-bot/bot.service';
import { CurrentUser } from './current-user';

@Controller('telegram')
export class TelegramController {
  constructor(private readonly prisma: PrismaService, private readonly bot: BotService, private readonly user: CurrentUser) {}

  /** The /start code to send the bot, whether a chat is linked, and the bot's username (null when no bot is configured). */
  @Get('link')
  async link() {
    const link = await this.prisma.telegramLink.findUnique({ where: { userId: await this.user.id() } });
    return { linkCode: link?.linkCode ?? null, linked: Boolean(link?.chatId), botUsername: this.bot.botUsername() };
  }
}
