import { BadRequestException, Body, Controller, Get, HttpCode, Post, Put, ServiceUnavailableException } from '@nestjs/common';
import { z } from 'zod';
import { AiUnavailable } from '../ai/ai.port';
import { AiService } from '../ai/ai.service';
import { CriteriaService, CriteriaValidationError } from '../criteria/criteria.service';
import { applyHardRules, rulesSchema } from '../criteria/hard-rules';
import { MatcherService } from '../matching/matcher.service';
import { PrismaService } from '../prisma/prisma.service';
import { CurrentUser } from './current-user';
import { parseBody } from './validate';

const body = z.object({ description: z.string().max(4000).default(''), rules: z.unknown() });

@Controller('criteria')
export class CriteriaController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly criteria: CriteriaService,
    private readonly matcher: MatcherService,
    private readonly ai: AiService,
    private readonly user: CurrentUser,
  ) {}

  @Get()
  async current() {
    return this.criteria.current(await this.user.id());
  }

  /** Saves a new version; open jobs are re-scored in the background (statuses kept). */
  @Put()
  async save(@Body() raw: unknown) {
    const input = parseBody(body, raw);
    const userId = await this.user.id();
    try {
      const saved = await this.criteria.save(userId, input);
      void this.matcher.matchPending(userId).catch(() => undefined);
      return saved;
    } catch (err) {
      if (err instanceof CriteriaValidationError) throw new BadRequestException(err.message);
      throw err;
    }
  }

  /** Scores the 10 newest open jobs against unsaved criteria, so a person sees the effect before saving. */
  @Post('preview')
  @HttpCode(200)
  async preview(@Body() raw: unknown) {
    const input = parseBody(body, raw);
    const rules = rulesSchema.safeParse(input.rules);
    if (!rules.success) throw new BadRequestException(rules.error.issues.map((i) => i.message).join('; '));
    const jobs = await this.prisma.job.findMany({ where: { status: 'OPEN' }, orderBy: { createdAt: 'desc' }, take: 10 });
    const items = [];
    try {
      for (const job of jobs) {
        const outcome = applyHardRules({ ...job, salaryAmount: job.salaryAmount === null ? null : Number(job.salaryAmount) }, rules.data);
        if (!outcome.pass) {
          items.push({ jobId: job.id, title: job.title, company: job.company, score: 0, rejectedBy: outcome.rule, reasons: null });
          continue;
        }
        const r = await this.ai.score({
          criteria: input.description,
          job: { ...job, deadline: job.deadline ? job.deadline.toISOString().slice(0, 10) : null },
        });
        items.push({ jobId: job.id, title: job.title, company: job.company, score: r.score, rejectedBy: null, reasons: { fits: r.fits, concerns: r.concerns, unknown: r.unknown } });
      }
    } catch (err) {
      if (err instanceof AiUnavailable) throw new ServiceUnavailableException('No AI is available right now; try again later.');
      throw err;
    }
    return { items };
  }
}
