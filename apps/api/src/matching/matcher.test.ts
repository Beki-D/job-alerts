import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { AiUnavailable, type ScoreInput, type ScoreResult } from '../ai/ai.port';
import type { AiService } from '../ai/ai.service';
import { CriteriaService } from '../criteria/criteria.service';
import { recordPostJobs } from '../jobs/merge';
import { testPrisma, wipe } from '../testing/db';
import { extractedJob, rawPost } from '../testing/factories';
import { MatcherService } from './matcher.service';

const prisma = testPrisma();
const criteria = new CriteriaService(prisma);
const NOW = new Date('2026-11-20T12:00:00Z');

function fakeAi(result: (i: ScoreInput) => Promise<ScoreResult> = async () => ({ score: 82, fits: ['remote'], concerns: [], unknown: ['salary'] })) {
  const calls: ScoreInput[] = [];
  const ai = { score: async (i: ScoreInput) => { calls.push(i); return result(i); } } as unknown as AiService;
  return { ai, calls };
}

async function setup(jobs = [extractedJob()]) {
  const user = await prisma.user.create({ data: { name: 'U' } });
  await criteria.save(user.id, { description: 'Backend roles', rules: { salaryNotStated: 'keep' } });
  const p = await rawPost(prisma);
  await recordPostJobs(prisma, p.id, jobs);
  return user;
}

describe('MatcherService', () => {
  beforeEach(() => wipe(prisma));
  afterAll(() => prisma.$disconnect());

  it('match.scored-with-reasons: stores score, reasons and criteria version', async () => {
    const user = await setup();
    const { ai, calls } = fakeAi();
    const report = await new MatcherService(prisma, ai, criteria, () => NOW).matchPending(user.id);
    expect(report).toMatchObject({ scored: 1, rejected: 0, pending: 0 });
    expect(calls[0]!.criteria).toBe('Backend roles');
    expect(await prisma.match.findFirstOrThrow()).toMatchObject({ score: 82, criteriaVersion: 1, status: 'NEW', reasons: { fits: ['remote'], concerns: [], unknown: ['salary'] } });
  });

  it('match.hard-rule-no-ai-call: a rejected job is stored hidden with the rule, without AI', async () => {
    const user = await setup([extractedJob({ salaryAmount: 10000, salaryCurrency: 'ETB', salaryPeriod: 'month' })]);
    await criteria.save(user.id, { description: 'x', rules: { salaryNotStated: 'keep', salaryFloor: { amount: 50000, currency: 'ETB', period: 'month' } } });
    const { ai, calls } = fakeAi();
    await new MatcherService(prisma, ai, criteria, () => NOW).matchPending(user.id);
    expect(calls).toHaveLength(0);
    expect(await prisma.match.findFirstOrThrow()).toMatchObject({ score: 0, rejectedBy: 'salary_floor', status: 'HIDDEN' });
  });

  it('match.status-kept-on-rescore: a new criteria version re-scores but keeps what the person did', async () => {
    const user = await setup();
    const matcher = new MatcherService(prisma, fakeAi().ai, criteria, () => NOW);
    await matcher.matchPending(user.id);
    await prisma.match.updateMany({ data: { status: 'SAVED' } });
    await criteria.save(user.id, { description: 'Data roles', rules: { salaryNotStated: 'keep' } });
    await new MatcherService(prisma, fakeAi(async () => ({ score: 40, fits: [], concerns: ['not data'], unknown: [] })).ai, criteria, () => NOW).matchPending(user.id);
    expect(await prisma.match.findFirstOrThrow()).toMatchObject({ score: 40, criteriaVersion: 2, status: 'SAVED' });
  });

  it('does not score again when nothing changed', async () => {
    const user = await setup();
    await new MatcherService(prisma, fakeAi().ai, criteria, () => NOW).matchPending(user.id);
    const { ai, calls } = fakeAi();
    await new MatcherService(prisma, ai, criteria, () => NOW).matchPending(user.id);
    expect(calls).toHaveLength(0);
  });

  it('match.expired-skipped: jobs past their deadline and closed jobs are not scored', async () => {
    const user = await setup([
      extractedJob({ title: 'Old', deadline: new Date('2026-11-01T00:00:00Z') }),
      extractedJob({ title: 'No deadline', deadline: null }),
    ]);
    await prisma.job.updateMany({ where: { title: 'No deadline' }, data: {} });
    const { ai, calls } = fakeAi();
    await new MatcherService(prisma, ai, criteria, () => NOW).matchPending(user.id);
    expect(calls.map((c) => c.job.title)).toEqual(['No deadline']);
  });

  it('skips closed jobs', async () => {
    const user = await setup();
    await prisma.job.updateMany({ data: { status: 'CLOSED' } });
    const { ai, calls } = fakeAi();
    await new MatcherService(prisma, ai, criteria, () => NOW).matchPending(user.id);
    expect(calls).toHaveLength(0);
  });

  it('match.ai-down-pending: unmatched jobs wait for the next run', async () => {
    const user = await setup();
    const report = await new MatcherService(prisma, fakeAi(async () => { throw new AiUnavailable(['down']); }).ai, criteria, () => NOW).matchPending(user.id);
    expect(report.pending).toBe(1);
    expect(await prisma.match.count()).toBe(0);
  });

  it('scores a job again after its details changed (merge filled a field)', async () => {
    const user = await setup();
    await new MatcherService(prisma, fakeAi().ai, criteria, () => NOW).matchPending(user.id);
    await prisma.job.updateMany({ data: { salaryText: 'Negotiable', updatedAt: new Date(Date.now() + 1000) } });
    const { ai, calls } = fakeAi();
    await new MatcherService(prisma, ai, criteria, () => NOW).matchPending(user.id);
    expect(calls).toHaveLength(1);
  });
});
