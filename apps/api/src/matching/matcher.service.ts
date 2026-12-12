import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { AiUnavailable, type JobSummary, type ScoreResult } from '../ai/ai.port';
import { SCORE_BATCH_SIZE } from '../ai/score-batch';
import type { Job } from '../generated/prisma/client';
import { AiService } from '../ai/ai.service';
import { CLOCK } from '../collector/collector.service';
import { CriteriaSetService } from '../criteria/criteria-sets.service';
import { applyHardRules, type RuleOutcome, rulesSchema } from '../criteria/hard-rules';
import { type CurrentCriteriaRow, currentCriteria, loadAssignment, openJobWhere, recomputeOwners, startOfDay } from '../criteria/ownership';
import { PrismaService } from '../prisma/prisma.service';
import { applicantSummary } from '../profile/applicant';

export interface MatchReport {
  scored: number;
  rejected: number;
  /** Jobs still due when scoring stopped (AI unavailable); 0 when everything was scored. */
  remaining: number;
  /** Another process is scoring this person's jobs; nothing was done. */
  busy?: true;
}

type Outcome = 'scored' | 'rejected' | 'discarded';

type ScorableJob = Job;

/** The job as scoring prompts see it. */
const summary = (job: Job): JobSummary => ({
  title: job.title,
  company: job.company,
  location: job.location,
  employmentType: job.employmentType,
  workArrangement: job.workArrangement,
  salaryText: job.salaryText,
  deadline: job.deadline ? job.deadline.toISOString().slice(0, 10) : null,
  description: job.description,
});

/** One pass over the due jobs; aiStopped: AI became unavailable, so another pass now would not help. */
type Pass = MatchReport & { aiStopped: boolean };

/** Cross-process lease, renewed after every batch; a crashed holder's lease runs out. */
const LEASE_MINUTES = 10;

/** The lease row's value: { holder, until (ISO time) }. Null when unreadable (then it can be taken). */
function parseLease(value: string): { holder: string; until: number } | null {
  try {
    const v = JSON.parse(value) as { holder?: unknown; until?: unknown };
    const until = typeof v.until === 'string' ? Date.parse(v.until) : NaN;
    return typeof v.holder === 'string' && !Number.isNaN(until) ? { holder: v.holder, until } : null;
  } catch {
    return null;
  }
}

/**
 * Scores open, unexpired jobs for one person. Each job is scored once, by the criteria set that owns
 * it (ownership.ts). A job is due when it has no match, its match belongs to another set, its score
 * came from criteria that are not its set's current version, or the job changed since.
 *
 * - One run per person at a time: a call during a run joins it and makes it run once more at the end;
 *   another process holding the lease makes the call return `busy`.
 * - A result is written only if the job's owner and that set's criteria are still what was scored
 *   against, so an older result never overwrites a newer one.
 * - Statuses the person set (statusAt) are kept. A rule hides a NEW match; when the rule no longer
 *   rejects it, a match the rule hid comes back as NEW.
 */
@Injectable()
export class MatcherService {
  private readonly log = new Logger('matcher');
  private readonly running = new Map<string, { again: boolean; promise: Promise<MatchReport> }>();
  private readonly holder = randomUUID();

  constructor(
    private readonly prisma: PrismaService,
    private readonly ai: AiService,
    private readonly sets: CriteriaSetService,
    @Optional() @Inject(CLOCK) private readonly now: () => Date = () => new Date(),
  ) {}

  /** Scores everything that is due, in batches of `limit`, until done or AI is unavailable. */
  matchPending(userId: string, limit = 200): Promise<MatchReport> {
    const active = this.running.get(userId);
    if (active) {
      active.again = true;
      return active.promise;
    }
    const entry = { again: false, promise: Promise.resolve({ scored: 0, rejected: 0, remaining: 0 } as MatchReport) };
    this.running.set(userId, entry);
    entry.promise = this.loop(userId, limit, entry).finally(() => this.running.delete(userId));
    return entry.promise;
  }

  private async loop(userId: string, limit: number, entry: { again: boolean }): Promise<MatchReport> {
    const total: MatchReport = { scored: 0, rejected: 0, remaining: 0 };
    do {
      entry.again = false;
      const { aiStopped, ...r } = await this.locked(userId, limit);
      total.scored += r.scored;
      total.rejected += r.rejected;
      total.remaining = r.remaining;
      if (r.busy) total.busy = true;
      // Without AI or with another process at work, running again now would do nothing.
      if (r.busy || aiStopped) break;
    } while (entry.again);
    return total;
  }

  private async locked(userId: string, limit: number): Promise<Pass> {
    const key = `lock:matcher:${userId}`;
    if (!(await this.lease(key))) {
      this.log.log(`another process is scoring for ${userId}; skipped`);
      return { scored: 0, rejected: 0, remaining: 0, busy: true, aiStopped: false };
    }
    try {
      return await this.scoreDue(userId, limit, () => this.lease(key));
    } finally {
      await this.release(key);
    }
  }

  /**
   * Takes or renews the lease; false when another holder's lease has not run out.
   * Portable compare-and-swap through the ORM: a row is only overwritten when it still holds the
   * value just read, so two processes cannot both win. Uses the wall clock, not the injected one.
   */
  private async lease(key: string): Promise<boolean> {
    const value = JSON.stringify({ holder: this.holder, until: new Date(Date.now() + LEASE_MINUTES * 60_000).toISOString() });
    const current = await this.prisma.appSetting.findUnique({ where: { key } });
    if (!current) {
      try {
        await this.prisma.appSetting.create({ data: { key, value } });
        return true;
      } catch {
        return false; // another process created it first
      }
    }
    const held = parseLease(current.value);
    if (held && held.holder !== this.holder && held.until > Date.now()) return false;
    const { count } = await this.prisma.appSetting.updateMany({ where: { key, value: current.value }, data: { value } });
    return count === 1;
  }

  private async release(key: string): Promise<void> {
    const current = await this.prisma.appSetting.findUnique({ where: { key } });
    if (current && parseLease(current.value)?.holder === this.holder) {
      await this.prisma.appSetting.deleteMany({ where: { key, value: current.value } });
    }
  }

  private async scoreDue(userId: string, limit: number, renew: () => Promise<boolean>): Promise<Pass> {
    await this.sets.ensureDefault(userId);
    const today = startOfDay(this.now());
    const report: Pass = { scored: 0, rejected: 0, remaining: 0, aiStopped: false };
    // Each job at most once per pass, so a job that stays due (say, its updatedAt is ahead of this
    // clock) cannot be scored over and over; the next pass picks it up again.
    const done = new Set<string>();
    for (;;) {
      await recomputeOwners(this.prisma, userId, today);
      const due = (await this.dueJobs(userId, today)).filter((d) => !done.has(d.jobId));
      if (!due.length) return report;
      let progressed = 0;
      const batch = due.slice(0, limit);
      const count = (jobId: string, outcome: Outcome) => {
        if (outcome !== 'discarded') {
          done.add(jobId);
          progressed++;
        }
        if (outcome === 'scored') report.scored++;
        if (outcome === 'rejected') report.rejected++;
      };
      // Hard rules first: rejected jobs never cost an AI call.
      const toScore: { d: (typeof batch)[number]; job: ScorableJob }[] = [];
      for (const d of batch) {
        const job = await this.prisma.job.findUnique({ where: { id: d.jobId } });
        if (!job) continue;
        const outcome = applyHardRules({ ...job, salaryAmount: job.salaryAmount === null ? null : Number(job.salaryAmount) }, rulesSchema.parse(d.criteria.rules));
        if (!outcome.pass) count(d.jobId, await this.write(userId, d.jobId, d.owner, d.criteria.id, outcome, null));
        else toScore.push({ d, job });
      }
      // The rest in batches per criteria version, with the person's profile, SCORE_BATCH_SIZE jobs per call.
      const applicant = toScore.length ? await applicantSummary(this.prisma, userId) : '';
      const groups = new Map<string, typeof toScore>();
      for (const t of toScore) groups.set(t.d.criteria.id, [...(groups.get(t.d.criteria.id) ?? []), t]);
      let handled = 0;
      for (const group of groups.values()) {
        for (let i = 0; i < group.length; i += SCORE_BATCH_SIZE) {
          const chunk = group.slice(i, i + SCORE_BATCH_SIZE);
          let results: Map<string, ScoreResult>;
          try {
            results = await this.ai.scoreBatch({ criteria: chunk[0]!.d.criteria.description, applicant, jobs: chunk.map((t) => ({ ref: String(chunk.indexOf(t) + 1), ...summary(t.job) })) });
          } catch (err) {
            if (!(err instanceof AiUnavailable)) throw err;
            this.log.warn(`scoring paused: ${err.message}`);
            report.remaining = due.length - (batch.length - toScore.length) - handled;
            report.aiStopped = true;
            return report;
          }
          for (const [k, t] of chunk.entries()) {
            const result = results.get(String(k + 1));
            // A job the model skipped stays due for the next pass.
            if (result) count(t.d.jobId, await this.write(userId, t.d.jobId, t.d.owner, t.d.criteria.id, { pass: true }, result));
          }
          handled += chunk.length;
        }
      }
      // Every result in the batch was outdated before it could be written: stop rather than spin; the
      // change that outdated them triggers another run.
      if (!progressed) {
        report.remaining = due.length;
        return report;
      }
      if (!(await renew())) return report;
    }
  }

  private async dueJobs(userId: string, today: Date): Promise<{ jobId: string; owner: string; criteria: CurrentCriteriaRow }[]> {
    const assignment = await loadAssignment(this.prisma, userId);
    const current = await currentCriteria(this.prisma, assignment.sets.map((s) => s.id));
    const jobs = await this.prisma.job.findMany({
      where: openJobWhere(today),
      select: {
        id: true,
        updatedAt: true,
        matches: { where: { userId }, select: { setId: true, criteriaId: true, scoredAt: true } },
        sightings: { select: { rawPost: { select: { sourceId: true } } } },
      },
      orderBy: { createdAt: 'desc' },
    });
    const due = [];
    for (const job of jobs) {
      const owner = assignment.ownerOf(job.sightings.map((s) => s.rawPost.sourceId));
      const criteria = current.get(owner)!;
      const m = job.matches[0];
      if (!m || m.setId !== owner || m.criteriaId !== criteria.id || m.scoredAt < job.updatedAt) due.push({ jobId: job.id, owner, criteria });
    }
    return due;
  }

  /** Writes the result only if the job's owner and that set's current criteria are unchanged since scoring began. */
  private write(userId: string, jobId: string, owner: string, criteriaId: string, outcome: RuleOutcome, result: ScoreResult | null): Promise<Outcome> {
    return this.prisma.$transaction(async (tx) => {
      const assignment = await loadAssignment(tx, userId);
      const sightings = await tx.jobSighting.findMany({ where: { jobId }, select: { rawPost: { select: { sourceId: true } } } });
      if (assignment.ownerOf(sightings.map((s) => s.rawPost.sourceId)) !== owner) return 'discarded';
      const latest = await tx.criteria.findFirst({ where: { setId: owner }, orderBy: { version: 'desc' }, select: { id: true } });
      if (latest?.id !== criteriaId) return 'discarded';

      const where = { userId_jobId: { userId, jobId } };
      const tracking = await tx.application.findUnique({ where, select: { status: true, bookmarked: true, appliedAt: true } });
      const trackedStatus = tracking?.status === 'APPLIED' ? 'APPLIED' : tracking?.bookmarked ? 'SAVED' : undefined;
      // Wall-clock time, compared with job.updatedAt (also wall clock); the injected clock only decides "today".
      const base = { userId, jobId, setId: owner, criteriaId, scoredAt: new Date() };
      if (!outcome.pass) {
        const reasons = { fits: [], concerns: [`rule: ${outcome.rule}`], unknown: [] };
        await tx.match.upsert({
          where,
          create: { ...base, score: 0, reasons, rejectedBy: outcome.rule, status: trackedStatus ?? 'HIDDEN', statusAt: tracking?.appliedAt },
          update: { ...base, score: 0, reasons, rejectedBy: outcome.rule },
        });
        await tx.match.updateMany({ where: { userId, jobId, status: 'NEW', statusAt: null }, data: { status: 'HIDDEN' } });
        return 'rejected';
      }
      // Back from a rule: only a match the rule hid (never one the person hid).
      await tx.match.updateMany({ where: { userId, jobId, status: 'HIDDEN', statusAt: null, rejectedBy: { not: null } }, data: { status: 'NEW' } });
      const reasons = { fits: result!.fits, concerns: result!.concerns, unknown: result!.unknown, ...(result!.eligibility ? { eligibility: result!.eligibility } : {}) };
      await tx.match.upsert({
        where,
        create: { ...base, score: result!.score, reasons, status: trackedStatus, statusAt: tracking?.appliedAt },
        update: { ...base, score: result!.score, reasons, rejectedBy: null },
      });
      return 'scored';
    });
  }
}
