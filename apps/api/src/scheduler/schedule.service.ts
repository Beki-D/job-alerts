import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { CronJob } from 'cron';
import { PipelineService } from './pipeline.service';

export const SCHEDULE_SETTINGS = Symbol('SCHEDULE_SETTINGS');

export interface ScheduleSettings {
  scheduleEnabled: boolean;
  collectCron: string;
  timezone: string;
}

/** Runs the pipeline on the collect cron and once when the app starts (catching up after the laptop was off). */
@Injectable()
export class ScheduleService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('schedule');
  private job: CronJob | null = null;

  constructor(
    private readonly pipeline: PipelineService,
    @Inject(SCHEDULE_SETTINGS) private readonly settings: ScheduleSettings,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!this.settings.scheduleEnabled) return;
    try {
      this.job = CronJob.from({
        cronTime: this.settings.collectCron,
        timeZone: this.settings.timezone,
        onTick: () => void this.pipeline.runAutomatic('schedule').catch(error => this.log.error('Scheduled collection failed', error)),
        start: true,
      });
    } catch (err) {
      throw new Error(`COLLECT_CRON "${this.settings.collectCron}" is not a valid cron expression: ${(err as Error).message}`);
    }
    this.log.log(`next collection at ${this.nextCollectAt()?.toISOString()}`);
    // Not awaited: the API must answer while the first run works.
    void this.pipeline.runAutomatic('startup').catch(error => this.log.error('Startup collection failed', error));
  }

  nextCollectAt(): Date | null {
    return this.job ? this.job.nextDate().toJSDate() : null;
  }

  onModuleDestroy(): void {
    this.job?.stop();
  }
}
