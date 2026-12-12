import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { Bot } from 'grammy';
import { PrismaService } from '../prisma/prisma.service';
import type { DigestSender } from './digest';
import { LinkService } from './link.service';

export const BOT_SETTINGS = Symbol('BOT_SETTINGS');
/** app_settings key of a token entered in the app; it takes priority over TELEGRAM_BOT_TOKEN. */
export const BOT_TOKEN_KEY = 'telegramBotToken';

export interface BotSettings {
  telegramBotToken: string;
  scheduleEnabled: boolean;
}

export class BotTokenRejected extends Error {}

export interface BotStatus {
  username: string | null;
  /** Where the token came from: entered in the app, from .env, or none. */
  tokenSource: 'app' | 'env' | null;
  error: string | null;
}

/**
 * The digest bot. Long polling (works on a laptop, no webhook). It only answers people who message it
 * and sends digests to linked chats; it never reads or posts in job channels. The token is entered in
 * the app (or set in .env) and can be changed while the app runs.
 */
@Injectable()
export class BotService implements DigestSender, OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('bot');
  private bot: Bot | null = null;
  private username: string | null = null;
  private tokenSource: BotStatus['tokenSource'] = null;
  private error: string | null = null;

  constructor(
    private readonly links: LinkService,
    @Inject(BOT_SETTINGS) private readonly settings: BotSettings,
    private readonly prisma: PrismaService,
  ) {}

  botUsername(): string | null {
    return this.username;
  }

  status(): BotStatus {
    return { username: this.username, tokenSource: this.tokenSource, error: this.error };
  }

  /** What the bot answers to a message (separate from Telegram so it can be tested). */
  async replyTo(text: string, chatId: string): Promise<string> {
    const m = text.trim().match(/^\/start(?:@\w+)?\s+(\S+)/);
    if (m) {
      return (await this.links.link(m[1]!, chatId))
        ? 'Linked. You will get a daily message with your best new job matches.'
        : 'That code was not recognised. Copy the /start command from the Sources page in the app.';
    }
    return 'I send a daily digest of job matches. To link this chat, send the /start command shown in the app.';
  }

  /** Sends one HTML message to a linked chat. */
  async send(chatId: string, html: string): Promise<void> {
    if (!this.bot) throw new Error('The Telegram bot is not set up (Sources → Telegram bot).');
    await this.bot.api.sendMessage(chatId, html, { parse_mode: 'HTML', link_preview_options: { is_disabled: true } });
  }

  async onApplicationBootstrap(): Promise<void> {
    const saved = await this.savedToken();
    const token = saved ?? (this.settings.telegramBotToken || null);
    this.tokenSource = saved ? 'app' : token ? 'env' : null;
    if (!token || !this.settings.scheduleEnabled) return;
    const bot = new Bot(token);
    try {
      await bot.init();
    } catch (err) {
      this.error = `Telegram did not accept the bot token: ${(err as Error).message}`;
      this.log.error(this.error);
      return;
    }
    this.launch(bot);
  }

  /** Checks a token with Telegram, saves it, and switches to that bot at once. Returns the bot's username. */
  async setToken(token: string): Promise<string> {
    const bot = new Bot(token.trim());
    try {
      await bot.init();
    } catch (err) {
      throw new BotTokenRejected(`Telegram did not accept this token (${(err as Error).message}). Copy it again from @BotFather.`);
    }
    await this.prisma.appSetting.upsert({ where: { key: BOT_TOKEN_KEY }, create: { key: BOT_TOKEN_KEY, value: token.trim() }, update: { value: token.trim() } });
    await this.stop();
    this.tokenSource = 'app';
    this.error = null;
    if (this.settings.scheduleEnabled) this.launch(bot);
    else this.username = bot.botInfo.username;
    return bot.botInfo.username;
  }

  /** Forgets the token entered in the app and stops the bot (a .env token is used again after a restart). */
  async clearToken(): Promise<void> {
    await this.prisma.appSetting.deleteMany({ where: { key: BOT_TOKEN_KEY } });
    await this.stop();
    this.tokenSource = this.settings.telegramBotToken ? 'env' : null;
    this.error = null;
  }

  isReady(): boolean {
    return this.bot !== null;
  }

  async onModuleDestroy(): Promise<void> {
    await this.stop();
  }

  private async savedToken(): Promise<string | null> {
    try {
      return (await this.prisma.appSetting.findUnique({ where: { key: BOT_TOKEN_KEY } }))?.value || null;
    } catch {
      return null;
    }
  }

  private launch(bot: Bot): void {
    bot.on('message:text', async (ctx) => {
      await ctx.reply(await this.replyTo(ctx.message.text, String(ctx.chat.id)));
    });
    bot.catch((err) => this.log.error(`bot error: ${err.message}`));
    this.bot = bot;
    this.username = bot.botInfo.username;
    void bot.start({ drop_pending_updates: false }).catch((err: Error) => {
      this.error = `The bot stopped: ${err.message}`;
      this.log.error(this.error);
    });
    this.log.log(`bot @${this.username} started`);
  }

  private async stop(): Promise<void> {
    const bot = this.bot;
    this.bot = null;
    this.username = null;
    if (bot?.isRunning()) {
      try {
        await bot.stop();
      } catch (err) {
        this.log.warn(`bot stop: ${(err as Error).message}`);
      }
    }
  }
}
