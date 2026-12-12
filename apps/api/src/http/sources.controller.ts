import { Body, ConflictException, Controller, Delete, Get, HttpCode, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { CriteriaSetService } from '../criteria/criteria-sets.service';
import { activeSets, recomputeOwners, startOfDay } from '../criteria/ownership';
import { MatcherService } from '../matching/matcher.service';
import { PrismaService } from '../prisma/prisma.service';
import { PipelineService } from '../scheduler/pipeline.service';
import { SourceCheckService } from '../sources/source-check.service';
import { addChannel, addWebsite, jobHost, label, linkPattern, setErrors, SourcesService } from '../sources/sources.service';
import { CurrentUser } from './current-user';
import { parseBody, postLink } from './validate';

const update = z.object({
  enabled: z.boolean().optional(),
  label: label.optional(),
  jobHost: jobHost.optional(),
  titleFirstLine: z.boolean().optional(),
  companyAfterDivider: z.boolean().optional(),
  linkPattern: linkPattern.optional(),
  criteriaSetId: z.uuid().optional(),
});

@Controller('sources')
export class SourcesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly check: SourceCheckService,
    private readonly user: CurrentUser,
    private readonly sets: CriteriaSetService,
    private readonly matcher: MatcherService,
    private readonly sources: SourcesService,
    private readonly pipeline: PipelineService,
  ) {}

  /** criteriaSetId is the set the source's jobs are scored by now (a source without one belongs to the first set). */
  @Get()
  async list() {
    const userId = await this.user.id();
    const first = await this.sets.ensureDefault(userId);
    const active = new Set((await activeSets(this.prisma, userId)).map((s) => s.id));
    const sources = await this.prisma.source.findMany({ orderBy: [{ type: 'asc' }, { label: 'asc' }], include: { _count: { select: { posts: true } } } });
    return {
      items: sources.map(({ _count, criteriaSetId: setId, ...s }) => ({ ...s, criteriaSetId: setId && active.has(setId) ? setId : first, posts: _count.posts })),
    };
  }

  /** Looks at a channel or website without saving it: is it readable, and what would be found. */
  @Post('test')
  @HttpCode(200)
  async test(@Body() raw: unknown) {
    const kind = (raw as { type?: string } | null)?.type;
    if (kind === 'website') {
      const input = parseBody(addWebsite, raw);
      return this.check.website(input.url, input.linkPattern ?? null);
    }
    const input = parseBody(addChannel, raw);
    return this.check.channel(input.handle);
  }

  @Post()
  async create(@Body() raw: unknown) {
    return this.sources.add(raw);
  }

  @Post(':id/refresh')
  @HttpCode(202)
  async refresh(@Param('id') id: string) {
    if (!z.uuid().safeParse(id).success || !(await this.prisma.source.findFirst({ where: { id, enabled: true } }))) {
      throw new NotFoundException('Enable the source before checking it.');
    }
    if (!this.pipeline.runSource(id)) throw new ConflictException('A source check is already running.');
    return { started: true };
  }

  @Get(':id/jobs')
  async jobs(@Param('id') id: string, @Query() raw: Record<string, string>) {
    if (!z.uuid().safeParse(id).success || !(await this.prisma.source.findUnique({ where: { id } }))) {
      throw new NotFoundException('No such source.');
    }
    const { offset } = parseBody(z.object({ offset: z.coerce.number().int().min(0).default(0) }), raw);
    const userId = await this.user.id();
    const where = { sightings: { some: { rawPost: { sourceId: id } } } };
    const [total, jobs] = await Promise.all([
      this.prisma.job.count({ where }),
      this.prisma.job.findMany({
        where, skip: offset, take: 20, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        include: {
          matches: { where: { userId }, select: { score: true, status: true, rejectedBy: true }, take: 1 },
          sightings: { where: { rawPost: { sourceId: id } }, include: { rawPost: { include: { source: true } } }, take: 1, orderBy: { rawPostId: 'asc' } },
        },
      }),
    ]);
    return { total, items: jobs.map(job => ({
      id: job.id, title: job.title, company: job.company, location: job.location, score: job.matches[0]?.score ?? null,
      status: job.matches[0]?.status ?? null, rejectedBy: job.matches[0]?.rejectedBy ?? null, availability: job.status,
      link: job.sightings[0] ? postLink(job.sightings[0].rawPost.source, job.sightings[0].rawPost) : null,
    })) };
  }

  /** A new criteriaSetId moves the source's open jobs to that set; they are scored again in the background. */
  @Patch(':id')
  async update(@Param('id') id: string, @Body() raw: unknown) {
    const { criteriaSetId: setId, ...input } = parseBody(update, raw);
    if (!z.uuid().safeParse(id).success || !(await this.prisma.source.findUnique({ where: { id } }))) throw new NotFoundException('No such source.');
    if (Object.keys(input).length) await this.prisma.source.update({ where: { id }, data: input });
    if (setId) {
      const userId = await this.user.id();
      await setErrors(() => this.sets.assignSource(userId, id, setId));
      void this.matcher.matchPending(userId).catch(() => undefined);
    }
    return this.prisma.source.findUniqueOrThrow({ where: { id } });
  }

  /** Removes the source and its untracked orphan jobs. Saved and application records stay. */
  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id') id: string) {
    const source = await this.prisma.source.findUnique({ where: { id } });
    if (!source) throw new NotFoundException('No such source.');
    const userId = await this.user.id();
    await this.sets.ensureDefault(userId);
    await this.prisma.$transaction(async (tx) => {
      const jobIds = (await tx.jobSighting.findMany({ where: { rawPost: { sourceId: id } }, select: { jobId: true } })).map((s) => s.jobId);
      await tx.source.delete({ where: { id } });
      await tx.job.deleteMany({
        where: {
          id: { in: [...new Set(jobIds)] }, sightings: { none: {} }, applications: { none: {} }, chatThreads: { none: {} },
          matches: { none: { status: { in: ['SAVED', 'APPLIED'] } } },
        },
      });
      // Jobs also seen elsewhere may now belong to another set.
      await recomputeOwners(tx, userId, startOfDay(new Date()), [...new Set(jobIds)]);
    });
    void this.matcher.matchPending(userId).catch(() => undefined);
  }
}
