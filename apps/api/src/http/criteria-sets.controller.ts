import {
  BadRequestException, Body, ConflictException, Controller, Get, HttpCode, NotFoundException, Param, Post, Put, Query, ServiceUnavailableException,
} from '@nestjs/common';
import { z } from 'zod';
import { AiUnavailable } from '../ai/ai.port';
import { AiService } from '../ai/ai.service';
import { CriteriaSetConflict, CriteriaSetNotFound, CriteriaSetService, CriteriaValidationError } from '../criteria/criteria-sets.service';
import { applyHardRules, rulesSchema } from '../criteria/hard-rules';
import { loadAssignment, openJobWhere, startOfDay } from '../criteria/ownership';
import { MatcherService } from '../matching/matcher.service';
import { PrismaService } from '../prisma/prisma.service';
import { applicantSummary } from '../profile/applicant';
import { CurrentUser } from './current-user';
import { parseBody } from './validate';

const id = z.uuid();
const name = z.string().max(200);
const description = z.string().max(4000);
const createBody = z.object({ name, description: description.default(''), rules: z.unknown().optional() });
const updateBody = z.object({ name: name.optional(), description: description.optional(), rules: z.unknown().optional(), expectedVersion: z.number().int().positive().optional() });
const orderBody = z.object({ ids: z.array(id).min(1) });
const archiveBody = z.object({ moveSourcesTo: id });
const previewBody = z.object({ description: description.default(''), rules: z.unknown() });

/** How many of a set's newest jobs a preview scores. */
const PREVIEW_JOBS = 10;

/** Maps service errors to HTTP statuses. */
async function http<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (err instanceof CriteriaValidationError) throw new BadRequestException(err.message);
    if (err instanceof CriteriaSetNotFound) throw new NotFoundException(err.message);
    if (err instanceof CriteriaSetConflict) throw new ConflictException(err.message);
    throw err;
  }
}

/** Criteria sets: each with its own criteria; sources are assigned to a set and their jobs scored by it. */
@Controller('criteria-sets')
export class CriteriaSetsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sets: CriteriaSetService,
    private readonly matcher: MatcherService,
    private readonly ai: AiService,
    private readonly user: CurrentUser,
  ) {}

  @Get()
  async list(@Query('archived') archived?: string) {
    const items = await this.sets.list(await this.user.id(), { includeArchived: archived === '1' || archived === 'true' });
    return { items };
  }

  @Post()
  async create(@Body() raw: unknown) {
    const input = parseBody(createBody, raw);
    return http(() => this.user.id().then((u) => this.sets.create(u, input)));
  }

  /** Declared before `:id` so "order" is not read as an id. */
  @Put('order')
  async reorder(@Body() raw: unknown) {
    const { ids } = parseBody(orderBody, raw);
    const userId = await this.user.id();
    const items = await http(() => this.sets.reorder(userId, ids));
    this.rescore(userId);
    return { items };
  }

  /** Rename and/or save new criteria (a new version); the set's open jobs are scored again in the background. */
  @Put(':id')
  async update(@Param('id') setId: string, @Body() raw: unknown) {
    this.assertId(setId);
    const input = parseBody(updateBody, raw);
    const userId = await this.user.id();
    const saved = await http(() => this.sets.update(userId, setId, input));
    if (input.description !== undefined || input.rules !== undefined) this.rescore(userId);
    return saved;
  }

  /** Archives a set; its sources move to `moveSourcesTo`. */
  @Post(':id/archive')
  @HttpCode(200)
  async archive(@Param('id') setId: string, @Body() raw: unknown) {
    this.assertId(setId);
    const { moveSourcesTo } = parseBody(archiveBody, raw);
    const userId = await this.user.id();
    const items = await http(() => this.sets.archive(userId, setId, moveSourcesTo));
    this.rescore(userId);
    return { items };
  }

  /** Scores this set's newest open jobs against unsaved criteria, so a person sees the effect before saving. */
  @Post(':id/preview')
  @HttpCode(200)
  async preview(@Param('id') setId: string, @Body() raw: unknown) {
    this.assertId(setId);
    const input = parseBody(previewBody, raw);
    const rules = rulesSchema.safeParse(input.rules);
    if (!rules.success) throw new BadRequestException(rules.error.issues.map((i) => i.message).join('; '));
    const userId = await this.user.id();
    const set = await http(() => this.sets.get(userId, setId));
    if (set.archived) throw new ConflictException(`${set.name} is archived.`);

    const assignment = await loadAssignment(this.prisma, userId);
    const candidates = await this.prisma.job.findMany({
      where: openJobWhere(startOfDay(new Date())),
      include: { sightings: { select: { rawPost: { select: { sourceId: true } } } } },
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
    const jobs = candidates.filter((j) => assignment.ownerOf(j.sightings.map((s) => s.rawPost.sourceId)) === setId).slice(0, PREVIEW_JOBS);
    if (!jobs.length) {
      const reason = set.sources === 0 ? 'No sources use this set yet. Assign some under Sources.' : 'No open jobs from this set’s sources yet.';
      return { items: [], reason };
    }
    const items = [];
    const applicant = await applicantSummary(this.prisma, userId);
    try {
      for (const job of jobs) {
        const outcome = applyHardRules({ ...job, salaryAmount: job.salaryAmount === null ? null : Number(job.salaryAmount) }, rules.data);
        if (!outcome.pass) {
          items.push({ jobId: job.id, title: job.title, company: job.company, score: 0, rejectedBy: outcome.rule, reasons: null });
          continue;
        }
        const r = await this.ai.score({
          criteria: input.description,
          applicant,
          job: {
            title: job.title,
            company: job.company,
            location: job.location,
            employmentType: job.employmentType,
            workArrangement: job.workArrangement,
            salaryText: job.salaryText,
            deadline: job.deadline ? job.deadline.toISOString().slice(0, 10) : null,
            description: job.description,
          },
        });
        items.push({ jobId: job.id, title: job.title, company: job.company, score: r.score, rejectedBy: null, reasons: { fits: r.fits, concerns: r.concerns, unknown: r.unknown } });
      }
    } catch (err) {
      if (err instanceof AiUnavailable) throw new ServiceUnavailableException('No AI is available right now; try again later.');
      throw err;
    }
    return { items, reason: null };
  }

  private assertId(setId: string) {
    if (!id.safeParse(setId).success) throw new NotFoundException('No such criteria set.');
  }

  private rescore(userId: string) {
    void this.matcher.matchPending(userId).catch(() => undefined);
  }
}
