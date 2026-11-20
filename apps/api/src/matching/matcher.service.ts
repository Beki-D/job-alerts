import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { AiUnavailable } from '../ai/ai.port';
import { AiService } from '../ai/ai.service';
import { CLOCK } from '../collector/collector.service';
import { CriteriaService } from '../criteria/criteria.service';
import { applyHardRules } from '../criteria/hard-rules';
import { PrismaService } from '../prisma/prisma.service';

export interface MatchReport {
  scored: number;
  rejected: number;
  pending: number;
}

/**
 * Scores open, unexpired jobs against one person's current criteria. A job is (re)scored when it has
 * no match yet, was scored against older criteria, or changed since it was scored. Statuses the
 * person set (saved, hidden, applied) are kept.
 */
@Injectable()
export class MatcherService {
  private readonly log = new Logger('matcher');

  constructor(
    private readonly prisma: PrismaService,
    private readonly ai: AiService,
    private readonly criteria: CriteriaService,
    @Optional() @Inject(CLOCK) private readonly now: () => Date = () => new Date(),
  ) {}

  async matchPending(userId: string, limit = 200): Promise<MatchReport> {
    const report: MatchReport = { scored: 0, rejected: 0, pending: 0 };
    const criteria = await this.criteria.current(userId);
    const today = new Date(this.now().toISOString().slice(0, 10));
    const jobs = await this.prisma.job.findMany({
      where: { status: 'OPEN', OR: [{ deadline: null }, { deadline: { gte: today } }] },
      include: { matches: { where: { userId } } },
      orderBy: { createdAt: 'desc' },
      take: limit * 5,
    });
    const due = jobs
      .filter((j) => {
        const m = j.matches[0];
        return !m || m.criteriaVersion !== criteria.version || m.scoredAt < j.updatedAt;
      })
      .slice(0, limit);

    for (const job of due) {
      const outcome = applyHardRules(
        { ...job, salaryAmount: job.salaryAmount === null ? null : Number(job.salaryAmount) },
        criteria.rules,
      );
      // Wall-clock time, compared with job.updatedAt (also wall clock); the injected clock only decides "today".
      const base = { userId, jobId: job.id, criteriaVersion: criteria.version, scoredAt: new Date() };
      if (!outcome.pass) {
        await this.prisma.match.upsert({
          where: { userId_jobId: { userId, jobId: job.id } },
          create: { ...base, score: 0, reasons: { fits: [], concerns: [`rule: ${outcome.rule}`], unknown: [] }, rejectedBy: outcome.rule, status: 'HIDDEN' },
          update: { ...base, score: 0, reasons: { fits: [], concerns: [`rule: ${outcome.rule}`], unknown: [] }, rejectedBy: outcome.rule },
        });
        report.rejected++;
        continue;
      }
      try {
        const result = await this.ai.score({
          criteria: criteria.description,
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
        const reasons = { fits: result.fits, concerns: result.concerns, unknown: result.unknown };
        await this.prisma.match.upsert({
          where: { userId_jobId: { userId, jobId: job.id } },
          create: { ...base, score: result.score, reasons },
          update: { ...base, score: result.score, reasons, rejectedBy: null },
        });
        report.scored++;
      } catch (err) {
        if (!(err instanceof AiUnavailable)) throw err;
        this.log.warn(`scoring paused: ${err.message}`);
        report.pending = due.length - report.scored - report.rejected;
        break;
      }
    }
    return report;
  }
}
