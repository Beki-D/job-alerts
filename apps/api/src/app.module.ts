import { Module } from '@nestjs/common';
import { CriteriaController } from './http/criteria.controller';
import { CurrentUser } from './http/current-user';
import { HealthController } from './http/health.controller';
import { MatchesController } from './http/matches.controller';
import { RunsController } from './http/runs.controller';
import { SourcesController } from './http/sources.controller';
import { TelegramController } from './http/telegram.controller';
import { TelegramModule } from './telegram-bot/telegram.module';
import { PipelineModule } from './pipeline.module';
import { PrismaModule } from './prisma/prisma.module';

@Module({ imports: [PrismaModule, PipelineModule, TelegramModule], controllers: [HealthController, MatchesController, CriteriaController, SourcesController, RunsController, TelegramController],
  providers: [CurrentUser] })
export class AppModule {}
