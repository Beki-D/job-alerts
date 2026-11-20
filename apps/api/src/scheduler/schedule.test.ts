import { describe, expect, it } from 'vitest';
import type { PipelineService } from './pipeline.service';
import { ScheduleService } from './schedule.service';

function fakePipeline() {
  const triggers: string[] = [];
  return { pipeline: { run: async (t: string) => { triggers.push(t); return {} as never; } } as unknown as PipelineService, triggers };
}

describe('ScheduleService', () => {
  it('registers the collect cron and runs once on startup', async () => {
    const { pipeline, triggers } = fakePipeline();
    const s = new ScheduleService(pipeline, { scheduleEnabled: true, collectCron: '0 */3 * * *', timezone: 'Africa/Addis_Ababa' });
    await s.onApplicationBootstrap();
    expect(s.nextCollectAt()).toBeInstanceOf(Date);
    expect(triggers).toEqual(['startup']);
    s.onModuleDestroy();
  });

  it('does nothing when the schedule is switched off (tests, one-off scripts)', async () => {
    const { pipeline, triggers } = fakePipeline();
    const s = new ScheduleService(pipeline, { scheduleEnabled: false, collectCron: '0 */3 * * *', timezone: 'Africa/Addis_Ababa' });
    await s.onApplicationBootstrap();
    expect(s.nextCollectAt()).toBeNull();
    expect(triggers).toEqual([]);
  });

  it('refuses an invalid cron expression at start', async () => {
    const { pipeline } = fakePipeline();
    const s = new ScheduleService(pipeline, { scheduleEnabled: true, collectCron: 'every three hours', timezone: 'Africa/Addis_Ababa' });
    await expect(s.onApplicationBootstrap()).rejects.toThrow(/COLLECT_CRON/);
  });
});
