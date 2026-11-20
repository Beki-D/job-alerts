import { Module } from '@nestjs/common';
import { CriteriaController } from './http/criteria.controller';
import { CurrentUser } from './http/current-user';
import { HealthController } from './http/health.controller';
import { MatchesController } from './http/matches.controller';
import { RunsController } from './http/runs.controller';
import { SourcesController } from './http/sources.controller';
import { PipelineModule } from './pipeline.module';
import { PrismaModule } from './prisma/prisma.module';

@Module({ imports: [PrismaModule, PipelineModule], controllers: [HealthController, MatchesController, CriteriaController, SourcesController, RunsController],
  providers: [CurrentUser] })
export class AppModule {}
