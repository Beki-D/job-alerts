import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { testPrisma, wipe } from '../testing/db';
import type { AiProvider, ExtractInput, ScoreInput, ScoreResult } from './ai.port';
import { AiUnavailable, ProviderError } from './ai.port';
import { AiService } from './ai.service';

const prisma = testPrisma();
const SCORE: ScoreResult = { score: 80, fits: ['remote'], concerns: [], unknown: ['salary'] };
const scoreInput: ScoreInput = { criteria: 'backend roles', job: { title: 'Backend Developer', company: null, location: null, employmentType: null, workArrangement: null, salaryText: null, deadline: null, description: '' } };
const extractInput: ExtractInput = { channel: 'demo', postedAt: new Date('2026-11-20'), text: 'Job Title: X', detailText: null };

function provider(name: 'gemini' | 'ollama', behaviour: () => Promise<ScoreResult>): AiProvider & { calls: number } {
  const p = {
    name,
    calls: 0,
    async extract() {
      p.calls++;
      return 'not_a_job' as const;
    },
    async score() {
      p.calls++;
      return behaviour();
    },
  };
  return p;
}

const ok = () => Promise.resolve(SCORE);
const fail = (status: number, retryable = true) => () => Promise.reject(new ProviderError(`HTTP ${status}`, retryable, status));

describe('AiService', () => {
  beforeEach(() => wipe(prisma));
  afterAll(() => prisma.$disconnect());

  it('ai.uses-gemini first', async () => {
    const [g, o] = [provider('gemini', ok), provider('ollama', ok)];
    await expect(new AiService(prisma, [g, o], { aiDailyCap: 10 }).score(scoreInput)).resolves.toEqual(SCORE);
    expect([g.calls, o.calls]).toEqual([1, 0]);
  });

  it('ai.fallback-chain: a 429 from Gemini falls back to Ollama for the same call', async () => {
    const [g, o] = [provider('gemini', fail(429)), provider('ollama', ok)];
    await expect(new AiService(prisma, [g, o], { aiDailyCap: 10 }).score(scoreInput)).resolves.toEqual(SCORE);
    expect(g.calls).toBe(2); // one retry
    expect(o.calls).toBe(1);
  });

  it('does not retry a non-retryable error before falling back', async () => {
    const [g, o] = [provider('gemini', fail(400, false)), provider('ollama', ok)];
    await new AiService(prisma, [g, o], { aiDailyCap: 10 }).score(scoreInput);
    expect([g.calls, o.calls]).toEqual([1, 1]);
  });

  it('ai.cap-reached-uses-ollama without calling Gemini', async () => {
    const day = new Date(new Date().toISOString().slice(0, 10));
    await prisma.aiUsage.create({ data: { day, provider: 'gemini', calls: 10 } });
    const [g, o] = [provider('gemini', ok), provider('ollama', ok)];
    await new AiService(prisma, [g, o], { aiDailyCap: 10 }).score(scoreInput);
    expect([g.calls, o.calls]).toEqual([0, 1]);
  });

  it('ai.both-down-throws AiUnavailable', async () => {
    const [g, o] = [provider('gemini', fail(503)), provider('ollama', fail(500))];
    await expect(new AiService(prisma, [g, o], { aiDailyCap: 10 }).score(scoreInput)).rejects.toBeInstanceOf(AiUnavailable);
  });

  it('ai.usage-counted per provider and attempt', async () => {
    const [g, o] = [provider('gemini', fail(429)), provider('ollama', ok)];
    await new AiService(prisma, [g, o], { aiDailyCap: 10 }).score(scoreInput);
    const usage = Object.fromEntries((await prisma.aiUsage.findMany()).map((u) => [u.provider, u.calls]));
    expect(usage).toEqual({ gemini: 2, ollama: 1 });
  });

  it('extract goes through the same chain', async () => {
    const [g, o] = [provider('gemini', ok), provider('ollama', ok)];
    await expect(new AiService(prisma, [g, o], { aiDailyCap: 10 }).extract(extractInput)).resolves.toBe('not_a_job');
  });

  it('skips a provider that is not configured', async () => {
    const g = { ...provider('gemini', ok), configured: false };
    const o = provider('ollama', ok);
    await new AiService(prisma, [g, o], { aiDailyCap: 10 }).score(scoreInput);
    expect([g.calls, o.calls]).toEqual([0, 1]);
  });
});
