import { Module } from '@nestjs/common';
import { ApplicationsService } from './applications/applications.service';
import { QuickApplyService } from './applications/quick-apply.service';
import { ChatService } from './chat/chat.service';
import { ApplicationsController } from './http/applications.controller';
import { ChatController } from './http/chat.controller';
import { CriteriaSetsController } from './http/criteria-sets.controller';
import { CurrentUser } from './http/current-user';
import { CvsController } from './http/cvs.controller';
import { HealthController } from './http/health.controller';
import { MatchesController } from './http/matches.controller';
import { ProfileController } from './http/profile.controller';
import { RunsController } from './http/runs.controller';
import { SourcesController } from './http/sources.controller';
import { TelegramController } from './http/telegram.controller';
import { PipelineModule } from './pipeline.module';
import { PrismaModule } from './prisma/prisma.module';
import { CvService } from './profile/cv.service';
import { ProfileService } from './profile/profile.service';
import { SourcesService } from './sources/sources.service';
import { TelegramModule } from './telegram-bot/telegram.module';

@Module({
  imports: [PrismaModule, PipelineModule, TelegramModule],
  controllers: [
    HealthController, MatchesController, CriteriaSetsController, SourcesController, RunsController, TelegramController,
    ProfileController, CvsController, ApplicationsController, ChatController,
  ],
  providers: [CurrentUser, SourcesService, ProfileService, CvService, ApplicationsService, QuickApplyService, ChatService],
})
export class AppModule {}
