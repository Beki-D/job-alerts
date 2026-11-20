import { Body, Controller, Get, NotFoundException, Param, Patch, Query } from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service';
import { CurrentUser } from './current-user';
import { parseBody, postUrl } from './validate';

const STATUSES = ['NEW', 'SAVED', 'HIDDEN', 'APPLIED'] as const;
const query = z.object({
  status: z.enum([...STATUSES, 'ALL']).optional(),
  minScore: z.coerce.number().min(0).max(100).optional(),
  deadlineWithinDays: z.coerce.number().int().positive().optional(),
  includeExpired: z.enum(['true', 'false']).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

@Controller('matches')
export class MatchesController {
  constructor(private readonly prisma: PrismaService, private readonly user: CurrentUser) {}

  @Get()
  async list(@Query() raw: Record<string, string>) {
    const q = parseBody(query, raw);
    const userId = await this.user.id();
    const today = new Date(new Date().toISOString().slice(0, 10));
    const deadlineFilter = q.deadlineWithinDays
      ? { deadline: { gte: today, lte: new Date(today.getTime() + q.deadlineWithinDays * 86_400_000) } }
      : q.includeExpired === 'true' ? {} : { OR: [{ deadline: null }, { deadline: { gte: today } }] };
    const where = {
      userId,
      ...(q.status && q.status !== 'ALL' ? { status: q.status } : q.status === 'ALL' ? {} : { status: { not: 'HIDDEN' } }),
      ...(q.minScore !== undefined ? { score: { gte: q.minScore } } : {}),
      job: { ...(q.includeExpired === 'true' ? {} : { status: 'OPEN' }), ...deadlineFilter },
    };
    const [rows, total] = await Promise.all([
      this.prisma.match.findMany({
        where,
        include: { job: { include: { sightings: { include: { rawPost: { include: { source: true } } } } } } },
        orderBy: [{ score: 'desc' }, { job: { deadline: 'asc' } }],
        take: q.limit,
        skip: q.offset,
      }),
      this.prisma.match.count({ where }),
    ]);
    return {
      total,
      items: rows.map((m) => ({
        id: m.id,
        score: m.score,
        status: m.status,
        statusAt: m.statusAt,
        reasons: m.reasons,
        rejectedBy: m.rejectedBy,
        scoredAt: m.scoredAt,
        job: {
          id: m.job.id,
          title: m.job.title,
          company: m.job.company,
          location: m.job.location,
          employmentType: m.job.employmentType,
          workArrangement: m.job.workArrangement,
          salaryText: m.job.salaryText,
          salaryAmount: m.job.salaryAmount === null ? null : Number(m.job.salaryAmount),
          salaryCurrency: m.job.salaryCurrency,
          salaryPeriod: m.job.salaryPeriod,
          deadline: m.job.deadline ? m.job.deadline.toISOString().slice(0, 10) : null,
          deadlineText: m.job.deadlineText,
          applyUrl: m.job.applyUrl,
          description: m.job.description,
          status: m.job.status,
        },
        sightings: m.job.sightings.map((s) => ({
          channel: s.rawPost.source.handle,
          label: s.rawPost.source.label,
          postedAt: s.rawPost.postedAt,
          postUrl: postUrl(s.rawPost.source.handle, s.rawPost.postId),
        })),
      })),
    };
  }

  @Patch(':id')
  async setStatus(@Param('id') id: string, @Body() body: unknown) {
    const { status } = parseBody(z.object({ status: z.enum(STATUSES) }), body);
    const userId = await this.user.id();
    const { count } = await this.prisma.match.updateMany({ where: { id, userId }, data: { status, statusAt: new Date() } });
    if (!count) throw new NotFoundException('No such match.');
    return this.prisma.match.findUniqueOrThrow({ where: { id }, select: { id: true, status: true, statusAt: true } });
  }
}
