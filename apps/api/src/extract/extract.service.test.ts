import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { AiService } from '../ai/ai.service';
import { AiUnavailable, type ExtractInput } from '../ai/ai.port';
import { testPrisma, wipe } from '../testing/db';
import { extractedJob, rawPost, websitePage } from '../testing/factories';
import type { DetailFetcher } from './detail-page';
import { ExtractService } from './extract.service';
import type { ExtractedJob } from './types';

const prisma = testPrisma();

function fakeAi(answer: (input: ExtractInput) => Promise<ExtractedJob[] | 'not_a_job'>) {
  const calls: ExtractInput[] = [];
  const ai = { extract: async (input: ExtractInput) => { calls.push(input); return answer(input); } } as unknown as AiService;
  return { ai, calls };
}

function fakeDetail(pages: Record<string, string | null>) {
  const asked: string[] = [];
  const fetcher: DetailFetcher = { fetchText: async (url) => { asked.push(url); return pages[url] ?? null; } };
  return { fetcher, asked };
}

async function post(handle: string, text: string, links: string[] = []) {
  const p = await rawPost(prisma, handle, { text });
  return prisma.rawPost.update({ where: { id: p.id }, data: { links } });
}

const AFRIWORK = 'Job Title: Backend Developer\nJob Type: Remote - Permanent (Full-time)\nWork Location: Addis Ababa\nSalary/Compensation: 60,000 ETB Monthly\nDeadline: November 30th, 2026\nDescription:\nBuild APIs ... [view details below]';
const AMHARIC = '★ ፔስትሪ ሼፍ — ፒዛ ቤት፣ አዲስ አበባ\nብቃት እና የሥራ ልምድ ያለው 1 ፔስትሪ ሼፍ ይፈልጋል።';

describe('ExtractService', () => {
  beforeEach(() => wipe(prisma));
  afterAll(() => prisma.$disconnect());

  it('extract.pattern-only-no-ai: a labelled post becomes a job without AI', async () => {
    const p = await post('freelance_ethio', AFRIWORK.replace(' ... [view details below]', ''));
    const { ai, calls } = fakeAi(async () => 'not_a_job');
    await new ExtractService(prisma, ai, fakeDetail({}).fetcher).extractPending();
    expect(calls).toHaveLength(0);
    expect((await prisma.rawPost.findUniqueOrThrow({ where: { id: p.id } })).extractState).toBe('EXTRACTED');
    expect((await prisma.job.findFirstOrThrow()).title).toBe('Backend Developer');
  });

  it('extract.detail-page-followed: a truncated post gets the full description from its job page', async () => {
    await post('freelance_ethio', AFRIWORK, ['https://afriworket.com/job/42']);
    const { fetcher, asked } = fakeDetail({ 'https://afriworket.com/job/42': 'Full description: Node.js, PostgreSQL, 5 years.' });
    await new ExtractService(prisma, fakeAi(async () => 'not_a_job').ai, fetcher).extractPending();
    expect(asked).toEqual(['https://afriworket.com/job/42']);
    expect((await prisma.job.findFirstOrThrow()).description).toContain('Node.js, PostgreSQL');
  });

  it('extract.robots-disallow-skips-page: an unavailable page leaves the post text as is', async () => {
    await post('freelance_ethio', AFRIWORK, ['https://afriworket.com/job/42']);
    await new ExtractService(prisma, fakeAi(async () => 'not_a_job').ai, fakeDetail({ 'https://afriworket.com/job/42': null }).fetcher).extractPending();
    expect((await prisma.job.findFirstOrThrow()).description).toContain('Build APIs');
  });

  it('extract.amharic-goes-to-ai and the answer becomes jobs', async () => {
    const p = await post('effoyjobs', AMHARIC);
    const { ai, calls } = fakeAi(async () => [extractedJob({ title: 'Pastry Chef', company: 'Pizza House' })]);
    await new ExtractService(prisma, ai, fakeDetail({}).fetcher).extractPending();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.channel).toBe('effoyjobs');
    expect((await prisma.rawPost.findUniqueOrThrow({ where: { id: p.id } })).extractState).toBe('EXTRACTED');
    expect((await prisma.job.findFirstOrThrow()).title).toBe('Pastry Chef');
  });

  it('extract.ai-unavailable-pending: the post waits for the next run', async () => {
    const p = await post('effoyjobs', AMHARIC);
    await new ExtractService(prisma, fakeAi(async () => { throw new AiUnavailable(['down']); }).ai, fakeDetail({}).fetcher).extractPending();
    expect((await prisma.rawPost.findUniqueOrThrow({ where: { id: p.id } })).extractState).toBe('PENDING_AI');
    expect(await prisma.job.count()).toBe(0);
  });

  it('extract.unusable-unparsed: an AI error other than unavailability marks the post unparsed with a note', async () => {
    const p = await post('effoyjobs', AMHARIC);
    await new ExtractService(prisma, fakeAi(async () => { throw new Error('bad shape'); }).ai, fakeDetail({}).fetcher).extractPending();
    const after = await prisma.rawPost.findUniqueOrThrow({ where: { id: p.id } });
    expect(after.extractState).toBe('UNPARSED');
    expect(after.extractNote).toContain('bad shape');
  });

  it('extract.multi-position-two-jobs', async () => {
    await post('effoyjobs', '★ Sample Cement Job Vacancy\n🔻Deadline: November 29, 2026\n✅ Position 1: Electrician (Sebeta)\n✅ Position 2: Driver (Adama)');
    await new ExtractService(prisma, fakeAi(async () => 'not_a_job').ai, fakeDetail({}).fetcher).extractPending();
    expect((await prisma.job.findMany({ orderBy: { title: 'asc' } })).map((j) => j.title)).toEqual(['Driver', 'Electrician']);
  });

  it('drops an AI apply link that is not in the post or its page', async () => {
    await post('effoyjobs', AMHARIC, ['https://effoysira.com/real-job/']);
    const answer = [extractedJob({ title: 'Pastry Chef', applyUrl: 'https://invented.example/apply' })];
    await new ExtractService(prisma, fakeAi(async () => answer).ai, fakeDetail({}).fetcher).extractPending();
    expect((await prisma.job.findFirstOrThrow()).applyUrl).toBe('https://effoysira.com/real-job/');
  });

  it('drops an implausible AI deadline', async () => {
    await post('effoyjobs', AMHARIC);
    const answer = [extractedJob({ title: 'Pastry Chef', deadline: new Date('2019-01-26T00:00:00Z') })];
    await new ExtractService(prisma, fakeAi(async () => answer).ai, fakeDetail({}).fetcher).extractPending();
    expect((await prisma.job.findFirstOrThrow()).deadline).toBeNull();
  });

  it('a closure post closes the job in the same channel', async () => {
    await post('Maroset', 'Job Title: Video Editor\nCompany: Sample Media\nDeadline: 08-25-2026\nDescription:\nEdit.');
    await post('Maroset', '-----Closed/Hired-----\nJob Title: Video Editor\nCompany: Sample Media');
    await new ExtractService(prisma, fakeAi(async () => 'not_a_job').ai, fakeDetail({}).fetcher).extractPending();
    expect((await prisma.job.findFirstOrThrow()).status).toBe('CLOSED');
  });

  it('an ad becomes NOT_A_JOB', async () => {
    const p = await post('effoyjobs', 'Lottery results are out! 👇');
    await new ExtractService(prisma, fakeAi(async () => 'not_a_job').ai, fakeDetail({}).fetcher).extractPending();
    expect((await prisma.rawPost.findUniqueOrThrow({ where: { id: p.id } })).extractState).toBe('NOT_A_JOB');
  });

  it('website: a job page with structured data becomes a job without AI, applying on the page itself', async () => {
    const ld = { '@type': 'JobPosting', title: 'Data Analyst', hiringOrganization: { name: 'Sample Bank' }, validThrough: '2026-12-20', description: '<p>SQL and reports.</p>' };
    await websitePage(prisma, 'https://jobs.example/job/7', { text: 'Data Analyst at Sample Bank', html: `<script type="application/ld+json">${JSON.stringify(ld)}</script>` });
    const { ai, calls } = fakeAi(async () => 'not_a_job');
    const { fetcher, asked } = fakeDetail({});
    await new ExtractService(prisma, ai, fetcher).extractPending();
    expect(calls).toHaveLength(0);
    expect(asked).toHaveLength(0);
    expect(await prisma.job.findFirstOrThrow()).toMatchObject({ title: 'Data Analyst', company: 'Sample Bank', applyUrl: 'https://jobs.example/job/7' });
  });

  it('website: a page the rules cannot read goes to AI with the page as the apply link', async () => {
    await websitePage(prisma, 'https://jobs.example/job/8', { text: AMHARIC });
    const { ai, calls } = fakeAi(async () => [extractedJob({ title: 'Pastry Chef', applyUrl: null })]);
    await new ExtractService(prisma, ai, fakeDetail({}).fetcher).extractPending();
    expect(calls[0]!.channel).toBe('Example Jobs');
    expect((await prisma.job.findFirstOrThrow()).applyUrl).toBe('https://jobs.example/job/8');
  });

  it('final.I4 new posts the rules can read are not stuck behind posts waiting for AI', async () => {
    for (let i = 0; i < 3; i++) {
      const p = await post('effoyjobs', AMHARIC);
      await prisma.rawPost.update({ where: { id: p.id }, data: { extractState: 'PENDING_AI' } });
    }
    const fresh = await post('freelance_ethio', AFRIWORK.replace(' ... [view details below]', ''));
    const { ai } = fakeAi(async () => { throw new AiUnavailable(['down']); });
    await new ExtractService(prisma, ai, fakeDetail({}).fetcher).extractPending(2);
    expect((await prisma.rawPost.findUniqueOrThrow({ where: { id: fresh.id } })).extractState).toBe('EXTRACTED');
  });

  it('final.I4 after AI is unavailable once, the rest of the batch does not call it again', async () => {
    await post('effoyjobs', AMHARIC);
    await post('effoyjobs', AMHARIC);
    const { ai, calls } = fakeAi(async () => { throw new AiUnavailable(['down']); });
    await new ExtractService(prisma, ai, fakeDetail({}).fetcher).extractPending();
    expect(calls).toHaveLength(1);
    expect(await prisma.rawPost.count({ where: { extractState: 'PENDING_AI' } })).toBe(2);
  });
});
