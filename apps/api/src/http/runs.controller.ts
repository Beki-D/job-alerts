import { ConflictException, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { PipelineService } from '../scheduler/pipeline.service';
import { ScheduleService } from '../scheduler/schedule.service';
import { postLink } from './validate';

@Controller()
export class RunsController {
  constructor(private readonly prisma: PrismaService, private readonly pipeline: PipelineService, private readonly schedule: ScheduleService) {}

  @Get('runs')
  async runs(@Query('limit') limit = '20') {
    const items = await this.prisma.run.findMany({ orderBy: { startedAt: 'desc' }, take: Math.min(Number(limit) || 20, 100) });
    const today = new Date(new Date().toISOString().slice(0, 10));
    const usage = await this.prisma.aiUsage.findMany({ where: { day: today } });
    return { running: this.pipeline.isRunning(), discovery: await this.pipeline.status(), nextCollectAt: this.schedule.nextCollectAt(), aiCallsToday: Object.fromEntries(usage.map((u) => [u.provider, u.calls])), items };
  }

  /** Starts collect → extract → match now; answers at once. */
  @Post('refresh')
  @HttpCode(202)
  refresh() {
    void this.pipeline.run('manual').catch(() => undefined);
    return { started: true };
  }

  @Post('runs/:id/cancel')
  @HttpCode(202)
  cancel(@Param('id') id: string) {
    if (!this.pipeline.cancel(id)) throw new ConflictException('This discovery run is no longer active.');
    return { stopping: true };
  }

  @Post('runs/:id/resume')
  @HttpCode(202)
  async resume(@Param('id') id: string) {
    if (!await this.pipeline.resume(id)) throw new ConflictException('This discovery run cannot be resumed.');
    return { started: true };
  }

  @Get('posts/unparsed')
  async unparsed() {
    const posts = await this.prisma.rawPost.findMany({
      where: { extractState: { in: ['UNPARSED', 'PENDING_AI'] } },
      include: { source: true },
      orderBy: { postedAt: 'desc' },
      take: 100,
    });
    return {
      items: posts.map((p) => ({
        id: p.id, state: p.extractState, note: p.extractNote, channel: p.source.handle, label: p.source.label, postedAt: p.postedAt,
        text: p.text.slice(0, 600), postUrl: postLink(p.source, p),
      })),
    };
  }
}
