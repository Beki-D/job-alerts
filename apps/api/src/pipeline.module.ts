import { Module } from '@nestjs/common';
import { AiModule } from './ai/ai.module';
import { CLOCK, COLLECTOR_SETTINGS, CollectorService, PREVIEW_FETCHER } from './collector/collector.service';
import { loadSettings } from './config/settings';
import { CriteriaSetService } from './criteria/criteria-sets.service';
import { DETAIL_FETCHER, HttpDetailFetcher } from './extract/detail-page';
import { ExtractService } from './extract/extract.service';
import { MatcherService } from './matching/matcher.service';
import { PipelineService } from './scheduler/pipeline.service';
import { SCHEDULE_SETTINGS, ScheduleService } from './scheduler/schedule.service';
import { SourceCheckService } from './sources/source-check.service';
import { HostThrottle, HttpPreviewFetcher } from './sources/telegram/fetch-preview';
import { HttpSiteFetcher, SITE_FETCHER } from './sources/website/site-fetcher';

/** One throttle for every outbound request, so per-host spacing holds across collector and detail pages. */
const throttle = new HostThrottle();

@Module({
  imports: [AiModule],
  providers: [
    { provide: PREVIEW_FETCHER, useFactory: () => new HttpPreviewFetcher(throttle) },
    { provide: DETAIL_FETCHER, useFactory: () => new HttpDetailFetcher(throttle) },
    { provide: SITE_FETCHER, useFactory: () => new HttpSiteFetcher(throttle) },
    SourceCheckService,
    { provide: COLLECTOR_SETTINGS, useFactory: () => loadSettings() },
    { provide: SCHEDULE_SETTINGS, useFactory: () => loadSettings() },
    { provide: CLOCK, useValue: () => new Date() },
    CollectorService,
    ExtractService,
    CriteriaSetService,
    MatcherService,
    PipelineService,
    ScheduleService,
  ],
  exports: [PipelineService, CriteriaSetService, MatcherService, ScheduleService, SourceCheckService],
})
export class PipelineModule {}
