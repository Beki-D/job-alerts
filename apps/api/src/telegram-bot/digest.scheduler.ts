import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { CronJob } from 'cron';
import { BOT_SETTINGS, type BotSettings, BotService } from './bot.service';
import { DigestService } from './digest';

/** Every 15 minutes (and once at start, to catch up a missed morning) sends any digest that is due. */
@Injectable()
export class DigestScheduler implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('digest');
  private job: CronJob | null = null;

  constructor(
    private readonly bot: BotService,
    private readonly digest: DigestService,
    @Inject(BOT_SETTINGS) private readonly settings: BotSettings,
  ) {}

  onApplicationBootstrap(): void {
    // The bot can be set up later in the app, so the schedule always runs; a tick without a bot does nothing.
    if (!this.settings.scheduleEnabled) return;
    this.job = CronJob.from({ cronTime: '*/15 * * * *', onTick: () => void this.tick(), start: true });
    // After the bot has started (its bootstrap ran first; this module's providers come later).
    setTimeout(() => void this.tick(), 5_000);
  }

  private async tick(): Promise<void> {
    if (!this.bot.isReady()) return;
    try {
      await this.digest.sendDue(new Date());
    } catch (err) {
      this.log.error(`digest failed: ${(err as Error).message}`);
    }
  }

  onModuleDestroy(): void {
    this.job?.stop();
  }
}
