import { Module } from '@nestjs/common';
import { HealthController } from './http/health.controller';
import { PipelineModule } from './pipeline.module';
import { PrismaModule } from './prisma/prisma.module';

@Module({ imports: [PrismaModule, PipelineModule], controllers: [HealthController] })
export class AppModule {}
