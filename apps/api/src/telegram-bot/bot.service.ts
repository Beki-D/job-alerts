import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { Bot } from 'grammy';
import type { DigestSender } from './digest';
import { LinkService } from './link.service';

export const BOT_SETTINGS = Symbol('BOT_SETTINGS');

export interface BotSettings {
  telegramBotToken: string;
  scheduleEnabled: boolean;
}

/**
 * The digest bot. Long polling (works on a laptop, no webhook). It only answers people who message it
 * and sends digests to linked chats; it never reads or posts in job channels.
 */
@Injectable()
export class BotService implements DigestSender, OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('bot');
  private bot: Bot | null = null;
  private username: string | null = null;

  constructor(
    private readonly links: LinkService,
    @Inject(BOT_SETTINGS) private readonly settings: BotSettings,
  ) {}

  botUsername(): string | null {
    return this.username;
  }

  /** What the bot answers to a message (separate from Telegram so it can be tested). */
  async replyTo(text: string, chatId: string): Promise<string> {
    const m = text.trim().match(/^\/start(?:@\w+)?\s+(\S+)/);
    if (m) {
      return (await this.links.link(m[1]!, chatId))
        ? 'Linked. You will get a daily message with your best new job matches.'
        : 'That code was not recognised. Copy the /start command from the Telegram panel in the app.';
    }
    return 'I send a daily digest of job matches. To link this chat, send the /start command shown in the app.';
  }

  /** Sends one HTML message to a linked chat. */
  async send(chatId: string, html: string): Promise<void> {
    if (!this.bot) throw new Error('The Telegram bot is not configured (TELEGRAM_BOT_TOKEN).');
    await this.bot.api.sendMessage(chatId, html, { parse_mode: 'HTML', link_preview_options: { is_disabled: true } });
  }

  async onApplicationBootstrap(): Promise<void> {
    if (!this.settings.telegramBotToken || !this.settings.scheduleEnabled) return;
    const bot = new Bot(this.settings.telegramBotToken);
    bot.on('message:text', async (ctx) => {
      await ctx.reply(await this.replyTo(ctx.message.text, String(ctx.chat.id)));
    });
    bot.catch((err) => this.log.error(`bot error: ${err.message}`));
    try {
      await bot.init();
    } catch (err) {
      this.log.error(`Telegram bot could not start: ${(err as Error).message}`);
      return;
    }
    this.bot = bot;
    this.username = bot.botInfo.username;
    void bot.start({ drop_pending_updates: false });
    this.log.log(`bot @${this.username} started`);
  }

  isReady(): boolean {
    return this.bot !== null;
  }

  async onModuleDestroy(): Promise<void> {
    await this.bot?.stop();
  }
}
