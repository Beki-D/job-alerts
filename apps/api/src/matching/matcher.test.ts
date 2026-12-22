import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { AiUnavailable, type ScoreBatchInput, type ScoreInput, type ScoreResult } from '../ai/ai.port';
import type { AiService } from '../ai/ai.service';
import { CriteriaSetService } from '../criteria/criteria-sets.service';
import { recordPostJobs } from '../jobs/merge';
import { testPrisma, wipe } from '../testing/db';
import { extractedJob, rawPost } from '../testing/factories';
import { MatcherService } from './matcher.service';

const prisma = testPrisma();
const NOW = new Date('2026-11-20T12:00:00Z');
const sets = new CriteriaSetService(prisma, () => NOW);

function fakeAi(result: (i: ScoreInput) => Promise<ScoreResult> = async () => ({ score: 82, fits: ['remote'], concerns: [], unknown: ['salary'] })) {
  const calls: ScoreInput[] = [];
  // Batch scoring is recorded per job, as if each had been scored alone.
  const ai = {
    scoreBatch: async (b: ScoreBatchInput) => {
      const out = new Map<string, ScoreResult>();
      for (const { ref, ...job } of b.jobs) {
        const i = { criteria: b.criteria, job, applicant: b.applicant };
        calls.push(i);
        out.set(ref, await result(i));
      }
      return out;
    },
  } as unknown as AiService;
  return { ai, calls };
}

const matcher = (ai: AiService) => new MatcherService(prisma, ai, sets, () => NOW);
const run = (userId: string, ai = fakeAi().ai) => matcher(ai).matchPending(userId);

/** Saves new criteria on the user's first set. */
async function save(userId: string, input: { description?: string; rules?: unknown }) {
  const [first] = await sets.list(userId);
  return sets.update(userId, first!.id, input);
}

async function setup(jobs = [extractedJob()], handle = 'demo_jobs') {
  const user = await prisma.user.create({ data: { name: 'U' } });
  await save(user.id, { description: 'Backend roles', rules: { salaryNotStated: 'keep' } });
  const p = await rawPost(prisma, handle);
  await recordPostJobs(prisma, p.id, jobs);
  return user;
}

/** A second set "Remote" (listed after Default) with its own criteria, and a source assigned to it. */
async function remoteSet(userId: string, handle = 'remote_jobs') {
  const remote = await sets.create(userId, { name: 'Remote', description: 'Remote roles only', rules: { salaryNotStated: 'keep' } });
  const p = await rawPost(prisma, handle);
  await sets.assignSource(userId, p.sourceId, remote.id);
  return { remote, post: p };
}

const matchOf = async (title: string) =>
  prisma.match.findFirstOrThrow({ where: { job: { title } }, include: { criteria: true, set: true } });

describe('MatcherService', () => {
  beforeEach(() => wipe(prisma));
  afterAll(() => prisma.$disconnect());

  it('match.scored-with-reasons: stores score, reasons, set and the exact criteria version', async () => {
    const user = await setup();
    const { ai, calls } = fakeAi();
    const report = await run(user.id, ai);
    expect(report).toEqual({ scored: 1, rejected: 0, remaining: 0 });
    expect(calls[0]!.criteria).toBe('Backend roles');
    const m = await matchOf('Backend Developer');
    expect(m).toMatchObject({ score: 82, status: 'NEW', reasons: { fits: ['remote'], concerns: [], unknown: ['salary'] } });
    expect(m.set.name).toBe('Default');
    expect(m.criteria).toMatchObject({ version: 2, description: 'Backend roles' });
  });

  it('match.hard-rule-no-ai-call: a rejected job is stored hidden with the rule, without AI', async () => {
    const user = await setup([extractedJob({ salaryAmount: 10000, salaryCurrency: 'ETB', salaryPeriod: 'month' })]);
    await save(user.id, { description: 'x', rules: { salaryNotStated: 'keep', salaryFloor: { amount: 50000, currency: 'ETB', period: 'month' } } });
    const { ai, calls } = fakeAi();
    await run(user.id, ai);
    expect(calls).toHaveLength(0);
    expect(await prisma.match.findFirstOrThrow()).toMatchObject({ score: 0, rejectedBy: 'salary_floor', status: 'HIDDEN' });
  });

  it('match.status-kept-on-rescore: a new criteria version re-scores but keeps what the person did', async () => {
    const user = await setup();
    await run(user.id);
    await prisma.match.updateMany({ data: { status: 'SAVED', statusAt: new Date() } });
    await save(user.id, { description: 'Data roles' });
    await run(user.id, fakeAi(async () => ({ score: 40, fits: [], concerns: ['not data'], unknown: [] })).ai);
    const m = await matchOf('Backend Developer');
    expect(m).toMatchObject({ score: 40, status: 'SAVED' });
    expect(m.criteria.version).toBe(3);
  });

  it('does not score again when nothing changed', async () => {
    const user = await setup();
    await run(user.id);
    const { ai, calls } = fakeAi();
    await run(user.id, ai);
    expect(calls).toHaveLength(0);
  });

  it('match.expired-skipped: jobs past their deadline and closed jobs are not scored', async () => {
    const user = await setup([
      extractedJob({ title: 'Old', deadline: new Date('2026-11-01T00:00:00Z') }),
      extractedJob({ title: 'No deadline', deadline: null }),
    ]);
    const { ai, calls } = fakeAi();
    await run(user.id, ai);
    expect(calls.map((c) => c.job.title)).toEqual(['No deadline']);
  });

  it('skips closed jobs', async () => {
    const user = await setup();
    await prisma.job.updateMany({ data: { status: 'CLOSED' } });
    const { ai, calls } = fakeAi();
    await run(user.id, ai);
    expect(calls).toHaveLength(0);
  });

  it('match.ai-down-pending: unmatched jobs wait for the next run', async () => {
    const user = await setup();
    const report = await run(user.id, fakeAi(async () => { throw new AiUnavailable(['down']); }).ai);
    expect(report.remaining).toBe(1);
    expect(await prisma.match.count()).toBe(0);
  });

  it('scores a job again after its details changed (merge filled a field)', async () => {
    const user = await setup();
    await run(user.id);
    await prisma.job.updateMany({ data: { salaryText: 'Negotiable', updatedAt: new Date(Date.now() + 1000) } });
    const { ai, calls } = fakeAi();
    await run(user.id, ai);
    expect(calls).toHaveLength(1);
  });

  it('final.I5 loosening a rule brings a rule-hidden job back', async () => {
    const user = await setup([extractedJob({ salaryAmount: 10000, salaryCurrency: 'ETB', salaryPeriod: 'month' })]);
    await save(user.id, { description: 'x', rules: { salaryNotStated: 'keep', salaryFloor: { amount: 50000, currency: 'ETB', period: 'month' } } });
    await run(user.id);
    await save(user.id, { description: 'x', rules: { salaryNotStated: 'keep' } });
    await run(user.id);
    expect(await prisma.match.findFirstOrThrow()).toMatchObject({ status: 'NEW', rejectedBy: null, score: 82 });
  });

  it('final.I5 loosening a rule does not bring back a job the person hid', async () => {
    const user = await setup([extractedJob({ salaryAmount: 10000, salaryCurrency: 'ETB', salaryPeriod: 'month' })]);
    await save(user.id, { description: 'x', rules: { salaryNotStated: 'keep', salaryFloor: { amount: 50000, currency: 'ETB', period: 'month' } } });
    await run(user.id);
    await prisma.match.updateMany({ data: { status: 'HIDDEN', statusAt: new Date() } });
    await save(user.id, { description: 'x', rules: { salaryNotStated: 'keep' } });
    await run(user.id);
    expect(await prisma.match.findFirstOrThrow()).toMatchObject({ status: 'HIDDEN', rejectedBy: null, score: 82 });
  });

  it('final.I5 a rule that now rejects a new match hides it, but never a status the person chose', async () => {
    const user = await setup([extractedJob({ title: 'Sales Officer' }), extractedJob({ title: 'Sales Lead', positionIndex: 1 })]);
    await run(user.id);
    await prisma.match.updateMany({ where: { job: { title: 'Sales Lead' } }, data: { status: 'SAVED', statusAt: new Date() } });
    await save(user.id, { description: 'x', rules: { salaryNotStated: 'keep', excludeWords: ['sales'] } });
    await run(user.id);
    const byTitle = Object.fromEntries((await prisma.match.findMany({ include: { job: true } })).map((m) => [m.job.title, m.status]));
    expect(byTitle).toEqual({ 'Sales Officer': 'HIDDEN', 'Sales Lead': 'SAVED' });
  });

  it('final.I6 scores the whole backlog in one call and reports what is left when AI stops', async () => {
    const jobs = Array.from({ length: 5 }, (_, i) => extractedJob({ title: `Job ${i}`, positionIndex: i }));
    const user = await setup(jobs);
    const report = await matcher(fakeAi().ai).matchPending(user.id, 2);
    expect(report).toMatchObject({ scored: 5, remaining: 0 });
    let n = 0;
    await prisma.match.deleteMany();
    const flaky = fakeAi(async () => { if (++n > 2) throw new AiUnavailable(['down']); return { score: 60, fits: [], concerns: [], unknown: [] }; });
    const r2 = await matcher(flaky.ai).matchPending(user.id, 2);
    expect(r2).toMatchObject({ scored: 2, remaining: 3 });
  });

  it('final.I7 two scorings at once do not score the same job twice', async () => {
    const user = await setup();
    const { ai, calls } = fakeAi(async () => { await new Promise((r) => setTimeout(r, 50)); return { score: 70, fits: [], concerns: [], unknown: [] }; });
    const m = matcher(ai);
    await Promise.all([m.matchPending(user.id), m.matchPending(user.id)]);
    expect(calls).toHaveLength(1);
  });

  it('a call during a run makes it run once more, so a change made meanwhile is not missed', async () => {
    const user = await setup();
    let saved = false;
    const { ai, calls } = fakeAi(async () => {
      await new Promise((r) => setTimeout(r, 30));
      return { score: 70, fits: [], concerns: [], unknown: [] };
    });
    const m = matcher(ai);
    const first = m.matchPending(user.id);
    await new Promise((r) => setTimeout(r, 5));
    await save(user.id, { description: 'Changed while scoring' });
    saved = true;
    await Promise.all([first, m.matchPending(user.id)]);
    expect(saved).toBe(true);
    // The first result was outdated by the save and discarded; the rerun scored with the new criteria.
    expect(calls.map((c) => c.criteria)).toEqual(['Backend roles', 'Changed while scoring']);
    expect((await matchOf('Backend Developer')).criteria.description).toBe('Changed while scoring');
  });

  it('writes nothing when the criteria change during the AI call (an older result never wins)', async () => {
    const user = await setup();
    const { ai } = fakeAi(async () => {
      await save(user.id, { description: 'Newer' });
      return { score: 10, fits: [], concerns: [], unknown: [] };
    });
    const report = await matcher(ai).matchPending(user.id);
    expect(report).toMatchObject({ scored: 0, remaining: 1 });
    expect(await prisma.match.count()).toBe(0);
  });

  it('returns busy without scoring while another process holds the lease', async () => {
    const user = await setup();
    await prisma.appSetting.create({ data: { key: `lock:matcher:${user.id}`, value: JSON.stringify({ holder: 'other-process', until: new Date(Date.now() + 5 * 60_000).toISOString() }) } });
    const { ai, calls } = fakeAi();
    expect(await matcher(ai).matchPending(user.id)).toMatchObject({ busy: true, scored: 0 });
    expect(calls).toHaveLength(0);
  });

  it('takes over a lease that ran out, and releases it afterwards', async () => {
    const user = await setup();
    const key = `lock:matcher:${user.id}`;
    await prisma.appSetting.create({ data: { key, value: JSON.stringify({ holder: 'crashed', until: new Date(Date.now() - 60_000).toISOString() }) } });
    expect(await run(user.id)).toMatchObject({ scored: 1 });
    expect(await prisma.appSetting.count({ where: { key } })).toBe(0);
  });
});

describe('MatcherService with several criteria sets', () => {
  beforeEach(() => wipe(prisma));

  it('scores each job with the criteria of the set its source belongs to', async () => {
    const user = await setup([extractedJob({ title: 'Local job' })]);
    const { post } = await remoteSet(user.id);
    await recordPostJobs(prisma, post.id, [extractedJob({ title: 'Remote job', company: 'Elsewhere' })]);
    const { ai, calls } = fakeAi();
    await run(user.id, ai);
    expect(Object.fromEntries(calls.map((c) => [c.job.title, c.criteria]))).toEqual({ 'Local job': 'Backend roles', 'Remote job': 'Remote roles only' });
    expect((await matchOf('Remote job')).set.name).toBe('Remote');
    expect((await matchOf('Local job')).set.name).toBe('Default');
  });

  it('applies each set\'s own rules', async () => {
    const user = await setup([extractedJob({ title: 'Sales Manager' })]);
    const { remote, post } = await remoteSet(user.id);
    await sets.update(user.id, remote.id, { rules: { salaryNotStated: 'keep', excludeWords: ['sales'] } });
    await recordPostJobs(prisma, post.id, [extractedJob({ title: 'Sales Engineer', company: 'Elsewhere' })]);
    await run(user.id);
    expect((await matchOf('Sales Manager')).rejectedBy).toBeNull();
    expect((await matchOf('Sales Engineer')).rejectedBy).toBe('exclude_word');
  });

  it('a job seen in sources of two sets is scored once, by the set listed first; reordering rescores it once', async () => {
    const user = await setup();
    const { remote, post } = await remoteSet(user.id);
    await recordPostJobs(prisma, post.id, [extractedJob()]);
    expect(await prisma.job.count()).toBe(1);
    const first = fakeAi();
    await run(user.id, first.ai);
    expect(first.calls.map((c) => c.criteria)).toEqual(['Backend roles']);

    const def = (await sets.list(user.id))[0]!.id;
    await sets.reorder(user.id, [remote.id, def]);
    expect((await matchOf('Backend Developer')).set.name).toBe('Remote');
    const second = fakeAi();
    await run(user.id, second.ai);
    expect(second.calls.map((c) => c.criteria)).toEqual(['Remote roles only']);
    expect(await prisma.match.count()).toBe(1);
  });

  it('moving a source to a set with the same version number still rescores its jobs, and keeps statuses', async () => {
    const user = await prisma.user.create({ data: { name: 'U' } });
    const def = await sets.ensureDefault(user.id); // version 1
    const remote = await sets.create(user.id, { name: 'Remote', description: 'Remote roles only' }); // version 1 too
    const p = await rawPost(prisma, 'chan_a');
    await recordPostJobs(prisma, p.id, [extractedJob()]);
    await run(user.id);
    await prisma.match.updateMany({ data: { status: 'SAVED', statusAt: new Date() } });
    expect((await matchOf('Backend Developer')).set.id).toBe(def);

    await sets.assignSource(user.id, p.sourceId, remote.id);
    const { ai, calls } = fakeAi();
    await run(user.id, ai);
    expect(calls.map((c) => c.criteria)).toEqual(['Remote roles only']);
    expect(await matchOf('Backend Developer')).toMatchObject({ setId: remote.id, status: 'SAVED' });
  });

  it('editing one set makes no AI calls for the other set\'s jobs', async () => {
    const user = await setup([extractedJob({ title: 'Local job' })]);
    const { remote, post } = await remoteSet(user.id);
    await recordPostJobs(prisma, post.id, [extractedJob({ title: 'Remote job', company: 'Elsewhere' })]);
    await run(user.id);
    await sets.update(user.id, remote.id, { description: 'Remote, senior' });
    const { ai, calls } = fakeAi();
    await run(user.id, ai);
    expect(calls.map((c) => c.job.title)).toEqual(['Remote job']);
  });

  it('archiving a set moves its open jobs to the chosen set; a saved match on a closed job keeps the archived set', async () => {
    const user = await setup();
    const { remote, post } = await remoteSet(user.id);
    await recordPostJobs(prisma, post.id, [extractedJob({ title: 'Open remote', company: 'R1' }), extractedJob({ title: 'Closed remote', company: 'R2', positionIndex: 1 })]);
    await run(user.id);
    await prisma.match.updateMany({ where: { job: { title: 'Closed remote' } }, data: { status: 'APPLIED', statusAt: new Date() } });
    await prisma.job.updateMany({ where: { title: 'Closed remote' }, data: { status: 'CLOSED' } });

    const def = (await sets.list(user.id))[0]!.id;
    await sets.archive(user.id, remote.id, def);
    expect((await matchOf('Open remote')).setId).toBe(def);
    const closed = await matchOf('Closed remote');
    expect(closed).toMatchObject({ setId: remote.id, status: 'APPLIED' });
    expect(closed.set.archivedAt).not.toBeNull();

    const { ai, calls } = fakeAi();
    await run(user.id, ai);
    expect(calls.map((c) => [c.job.title, c.criteria])).toEqual([['Open remote', 'Backend roles']]);
  });

  it('refuses to archive the last set and to assign a source to an archived set', async () => {
    const user = await prisma.user.create({ data: { name: 'U' } });
    const def = await sets.ensureDefault(user.id);
    const other = await sets.create(user.id, { name: 'Other' });
    await expect(sets.archive(user.id, def, def)).rejects.toThrow(/another set/);
    await sets.archive(user.id, other.id, def);
    await expect(sets.archive(user.id, def, other.id)).rejects.toThrow(/archived/);
    const p = await rawPost(prisma, 'chan_a');
    await expect(sets.assignSource(user.id, p.sourceId, other.id)).rejects.toThrow(/archived/);
  });

  it('overlapping runs during a reorder make one AI call per job', async () => {
    const user = await setup();
    const { remote } = await remoteSet(user.id);
    const def = (await sets.list(user.id))[0]!.id;
    const { ai, calls } = fakeAi(async () => { await new Promise((r) => setTimeout(r, 20)); return { score: 70, fits: [], concerns: [], unknown: [] }; });
    const m = matcher(ai);
    await m.matchPending(user.id);
    await sets.reorder(user.id, [remote.id, def]);
    await Promise.all([m.matchPending(user.id), m.matchPending(user.id), m.matchPending(user.id)]);
    // The job's only source is in Default, so reordering does not move it: one call in total.
    expect(calls).toHaveLength(1);
  });
});

describe('CriteriaSetService', () => {
  beforeEach(() => wipe(prisma));

  it('versions are per set, and a rename does not create a version', async () => {
    const user = await prisma.user.create({ data: { name: 'U' } });
    const def = await sets.ensureDefault(user.id);
    const remote = await sets.create(user.id, { name: 'Remote', description: 'r' });
    await sets.update(user.id, def, { description: 'd2' });
    await sets.update(user.id, def, { description: 'd3' });
    await sets.update(user.id, remote.id, { name: 'Remote only' });
    const list = await sets.list(user.id);
    expect(list.map((s) => [s.name, s.version, s.description])).toEqual([['Default', 3, 'd3'], ['Remote only', 1, 'r']]);
  });

  it('keeps the rules when only the description is saved, and the reverse', async () => {
    const user = await prisma.user.create({ data: { name: 'U' } });
    const def = await sets.ensureDefault(user.id);
    await sets.update(user.id, def, { description: 'a', rules: { salaryNotStated: 'hide' } });
    await sets.update(user.id, def, { description: 'b' });
    expect(await sets.get(user.id, def)).toMatchObject({ description: 'b', rules: { salaryNotStated: 'hide' } });
    await sets.update(user.id, def, { rules: { salaryNotStated: 'keep' } });
    expect(await sets.get(user.id, def)).toMatchObject({ description: 'b', rules: { salaryNotStated: 'keep' } });
  });

  it('refuses invalid rules and duplicate names', async () => {
    const user = await prisma.user.create({ data: { name: 'U' } });
    const def = await sets.ensureDefault(user.id);
    await expect(sets.update(user.id, def, { rules: { salaryNotStated: 'maybe' } })).rejects.toThrow(/salaryNotStated/);
    await expect(sets.update(user.id, def, { rules: { salaryNotStated: 'keep', salaryFloor: { amount: -5, currency: 'ETB', period: 'month' } } })).rejects.toThrow(/salaryFloor/);
    await expect(sets.create(user.id, { name: 'default' })).rejects.toThrow(/already exists/);
  });

  it('counts sources per set; a source without a set counts for the first set', async () => {
    const user = await prisma.user.create({ data: { name: 'U' } });
    await sets.ensureDefault(user.id);
    const remote = await sets.create(user.id, { name: 'Remote' });
    await rawPost(prisma, 'chan_a');
    const b = await rawPost(prisma, 'chan_b');
    await sets.assignSource(user.id, b.sourceId, remote.id);
    expect((await sets.list(user.id)).map((s) => [s.name, s.sources])).toEqual([['Default', 1], ['Remote', 1]]);
  });
});

describe('MatcherService: profile-aware batch scoring', () => {
  beforeEach(() => wipe(prisma));

  it('sends the profile and default CV with each batch, and skips the AI for rule-rejected jobs', async () => {
    const user = await setup([extractedJob({ title: 'Flutter Developer' }), extractedJob({ title: 'Sales Representative', company: 'Other' })]);
    await save(user.id, { description: 'Mobile roles', rules: { salaryNotStated: 'keep', titleKeywords: ['Flutter'] } });
    await prisma.profile.create({ data: { userId: user.id, knowledge: 'Four years of Flutter.' } });
    await prisma.cv.create({ data: { userId: user.id, label: 'CV', fileName: 'cv.txt', mimeType: 'text/plain', size: 1, data: Buffer.from('x'), text: 'Lead developer at AmnoTech', isDefault: true } });
    const { ai, calls } = fakeAi();
    expect(await run(user.id, ai)).toMatchObject({ scored: 1, rejected: 1 });
    expect(calls.map((c) => c.job.title)).toEqual(['Flutter Developer']);
    expect(calls[0]!.applicant).toContain('Lead developer at AmnoTech');
    expect(calls[0]!.applicant).toContain('Four years of Flutter.');
  });

  it('stores eligibility with the reasons', async () => {
    const user = await setup();
    const { ai } = fakeAi(async () => ({ score: 40, eligibility: 'ineligible', fits: [], concerns: ['US residents only'], unknown: [] }));
    await run(user.id, ai);
    expect((await prisma.match.findFirstOrThrow()).reasons).toMatchObject({ eligibility: 'ineligible' });
  });

  it('leaves a job the model skipped due for the next pass', async () => {
    const user = await setup();
    const ai = { scoreBatch: async () => new Map<string, ScoreResult>() } as unknown as AiService;
    expect(await run(user.id, ai)).toMatchObject({ scored: 0, remaining: 1 });
  });
});
