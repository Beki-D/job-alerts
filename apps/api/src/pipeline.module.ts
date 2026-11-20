import { Module } from '@nestjs/common';
import { AiModule } from './ai/ai.module';
import { CLOCK, COLLECTOR_SETTINGS, CollectorService, PREVIEW_FETCHER } from './collector/collector.service';
import { loadSettings } from './config/settings';
import { CriteriaService } from './criteria/criteria.service';
import { DETAIL_FETCHER, HttpDetailFetcher } from './extract/detail-page';
import { ExtractService } from './extract/extract.service';
import { MatcherService } from './matching/matcher.service';
import { PipelineService } from './scheduler/pipeline.service';
import { SCHEDULE_SETTINGS, ScheduleService } from './scheduler/schedule.service';
import { HostThrottle, HttpPreviewFetcher } from './sources/telegram/fetch-preview';

/** One throttle for every outbound request, so per-host spacing holds across collector and detail pages. */
const throttle = new HostThrottle();

@Module({
  imports: [AiModule],
  providers: [
    { provide: PREVIEW_FETCHER, useFactory: () => new HttpPreviewFetcher(throttle) },
    { provide: DETAIL_FETCHER, useFactory: () => new HttpDetailFetcher(throttle) },
    { provide: COLLECTOR_SETTINGS, useFactory: () => loadSettings() },
    { provide: SCHEDULE_SETTINGS, useFactory: () => loadSettings() },
    { provide: CLOCK, useValue: () => new Date() },
    CollectorService,
    ExtractService,
    CriteriaService,
    MatcherService,
    PipelineService,
    ScheduleService,
  ],
  exports: [PipelineService, CriteriaService, MatcherService, ScheduleService],
})
export class PipelineModule {}
