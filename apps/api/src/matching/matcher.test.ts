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

  it('final.I5 loosening a rule brings a rule-hidden job back', async () => {
    const user = await setup([extractedJob({ salaryAmount: 10000, salaryCurrency: 'ETB', salaryPeriod: 'month' })]);
    await criteria.save(user.id, { description: 'x', rules: { salaryNotStated: 'keep', salaryFloor: { amount: 50000, currency: 'ETB', period: 'month' } } });
    await new MatcherService(prisma, fakeAi().ai, criteria, () => NOW).matchPending(user.id);
    await criteria.save(user.id, { description: 'x', rules: { salaryNotStated: 'keep' } });
    await new MatcherService(prisma, fakeAi().ai, criteria, () => NOW).matchPending(user.id);
    expect(await prisma.match.findFirstOrThrow()).toMatchObject({ status: 'NEW', rejectedBy: null, score: 82 });
  });

  it('final.I5 a rule that now rejects a new match hides it, but never a status the person chose', async () => {
    const user = await setup([extractedJob({ title: 'Sales Officer' }), extractedJob({ title: 'Sales Lead', positionIndex: 1 })]);
    await new MatcherService(prisma, fakeAi().ai, criteria, () => NOW).matchPending(user.id);
    await prisma.match.updateMany({ where: { job: { title: 'Sales Lead' } }, data: { status: 'SAVED', statusAt: new Date() } });
    await criteria.save(user.id, { description: 'x', rules: { salaryNotStated: 'keep', excludeWords: ['sales'] } });
    await new MatcherService(prisma, fakeAi().ai, criteria, () => NOW).matchPending(user.id);
    const byTitle = Object.fromEntries((await prisma.match.findMany({ include: { job: true } })).map((m) => [m.job.title, m.status]));
    expect(byTitle).toEqual({ 'Sales Officer': 'HIDDEN', 'Sales Lead': 'SAVED' });
  });

  it('final.I6 scores the whole backlog in one call and reports what is left when AI stops', async () => {
    const jobs = Array.from({ length: 5 }, (_, i) => extractedJob({ title: `Job ${i}`, positionIndex: i }));
    const user = await setup(jobs);
    const report = await new MatcherService(prisma, fakeAi().ai, criteria, () => NOW).matchPending(user.id, 2);
    expect(report).toMatchObject({ scored: 5, remaining: 0 });
    let n = 0;
    await prisma.match.deleteMany();
    const flaky = fakeAi(async () => { if (++n > 2) throw new AiUnavailable(['down']); return { score: 60, fits: [], concerns: [], unknown: [] }; });
    const r2 = await new MatcherService(prisma, flaky.ai, criteria, () => NOW).matchPending(user.id, 2);
    expect(r2).toMatchObject({ scored: 2, remaining: 3 });
  });

  it('final.I7 two scorings at once do not score the same job twice', async () => {
    const user = await setup();
    const { ai, calls } = fakeAi(async () => { await new Promise((r) => setTimeout(r, 50)); return { score: 70, fits: [], concerns: [], unknown: [] }; });
    const m = new MatcherService(prisma, ai, criteria, () => NOW);
    await Promise.all([m.matchPending(user.id), m.matchPending(user.id)]);
    expect(calls).toHaveLength(1);
  });
});
\n