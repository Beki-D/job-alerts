import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { testPrisma, wipe } from '../testing/db';
import type { ExtractInput, ScoreInput, ScoreResult } from './ai.port';
import { AiUnavailable, ProviderError } from './ai.port';
import { AiService, type AiSettings } from './ai.service';
import type { LlmClient } from './llm';

const prisma = testPrisma();
const SCORE: ScoreResult = { score: 80, fits: ['remote'], concerns: [], unknown: ['salary'] };
const scoreInput: ScoreInput = { criteria: 'backend roles', job: { title: 'Backend Developer', company: null, location: null, employmentType: null, workArrangement: null, salaryText: null, deadline: null, description: '' } };
const extractInput: ExtractInput = { channel: 'demo', postedAt: new Date('2026-11-20'), text: 'Job Title: X', detailText: null };

const NOT_A_JOB = '{"notAJob": true, "jobs": []}';

/** A fake client: answers score requests through `behaviour`, extract requests with "not a job". */
function provider(name: string, behaviour: () => Promise<ScoreResult>): LlmClient & { calls: number } {
  const p = {
    name,
    model: `${name}-test`,
    configured: true,
    calls: 0,
    async generate(req: { system: string }) {
      p.calls++;
      if (req.system.includes('structured JSON')) return { text: NOT_A_JOB };
      return { text: JSON.stringify(await behaviour()) };
    },
  };
  return p;
}

const settings = (over: Partial<AiSettings> = {}): AiSettings => ({ chain: ['gemini', 'ollama'], taskChains: {}, caps: { gemini: 10 }, retryDelayMs: 0, ...over });

const ok = () => Promise.resolve(SCORE);
const fail = (status: number, retryable = true) => () => Promise.reject(new ProviderError(`HTTP ${status}`, retryable, status));

describe('AiService', () => {
  beforeEach(() => wipe(prisma));
  afterAll(() => prisma.$disconnect());

  it('ai.uses-gemini first', async () => {
    const [g, o] = [provider('gemini', ok), provider('ollama', ok)];
    await expect(new AiService(prisma, [g, o], settings()).score(scoreInput)).resolves.toEqual(SCORE);
    expect([g.calls, o.calls]).toEqual([1, 0]);
  });

  it('ai.fallback-chain: a 429 from Gemini falls back to Ollama for the same call', async () => {
    const [g, o] = [provider('gemini', fail(429)), provider('ollama', ok)];
    await expect(new AiService(prisma, [g, o], settings()).score(scoreInput)).resolves.toEqual(SCORE);
    expect(g.calls).toBe(2); // one retry
    expect(o.calls).toBe(1);
  });

  it('does not retry a non-retryable error before falling back', async () => {
    const [g, o] = [provider('gemini', fail(400, false)), provider('ollama', ok)];
    await new AiService(prisma, [g, o], settings()).score(scoreInput);
    expect([g.calls, o.calls]).toEqual([1, 1]);
  });

  it('ai.cap-reached-uses-ollama without calling Gemini', async () => {
    const day = new Date(new Date().toISOString().slice(0, 10));
    await prisma.aiUsage.create({ data: { day, provider: 'gemini', calls: 10 } });
    const [g, o] = [provider('gemini', ok), provider('ollama', ok)];
    await new AiService(prisma, [g, o], settings()).score(scoreInput);
    expect([g.calls, o.calls]).toEqual([0, 1]);
  });

  it('ai.both-down-throws AiUnavailable', async () => {
    const [g, o] = [provider('gemini', fail(503)), provider('ollama', fail(500))];
    await expect(new AiService(prisma, [g, o], settings()).score(scoreInput)).rejects.toBeInstanceOf(AiUnavailable);
  });

  it('ai.usage-counted per provider and attempt', async () => {
    const [g, o] = [provider('gemini', fail(429)), provider('ollama', ok)];
    await new AiService(prisma, [g, o], settings()).score(scoreInput);
    const usage = Object.fromEntries((await prisma.aiUsage.findMany()).map((u) => [u.provider, u.calls]));
    expect(usage).toEqual({ gemini: 2, ollama: 1 });
  });

  it('extract goes through the same chain', async () => {
    const [g, o] = [provider('gemini', ok), provider('ollama', ok)];
    await expect(new AiService(prisma, [g, o], settings()).extract(extractInput)).resolves.toBe('not_a_job');
  });

  it('skips a provider that is not configured', async () => {
    const g = { ...provider('gemini', ok), configured: false };
    const o = provider('ollama', ok);
    await new AiService(prisma, [g, o], settings()).score(scoreInput);
    expect([g.calls, o.calls]).toEqual([0, 1]);
  });

  it('uses the configured order, not a fixed one', async () => {
    const [g, o] = [provider('gemini', ok), provider('ollama', ok)];
    await new AiService(prisma, [g, o], settings({ chain: ['ollama', 'gemini'] })).score(scoreInput);
    expect([g.calls, o.calls]).toEqual([0, 1]);
  });

  it('a task chain overrides the default chain for that task only', async () => {
    const [g, o] = [provider('gemini', ok), provider('ollama', ok)];
    const ai = new AiService(prisma, [g, o], settings({ taskChains: { score: ['ollama'] } }));
    await ai.score(scoreInput);
    expect([g.calls, o.calls]).toEqual([0, 1]);
    await ai.extract(extractInput);
    expect([g.calls, o.calls]).toEqual([1, 1]);
  });

  it('caps any provider, not just Gemini', async () => {
    const day = new Date(new Date().toISOString().slice(0, 10));
    await prisma.aiUsage.create({ data: { day, provider: 'openai', calls: 3 } });
    const [a, o] = [provider('openai', ok), provider('ollama', ok)];
    await new AiService(prisma, [a, o], settings({ chain: ['openai', 'ollama'], caps: { openai: 3 } })).score(scoreInput);
    expect([a.calls, o.calls]).toEqual([0, 1]);
  });

  it('a bad answer counts as retryable and falls through', async () => {
    const bad = { ...provider('gemini', ok), async generate() { bad.calls++; return { text: 'not json' }; } };
    const o = provider('ollama', ok);
    await expect(new AiService(prisma, [bad, o], settings()).score(scoreInput)).resolves.toEqual(SCORE);
    expect([bad.calls, o.calls]).toEqual([2, 1]);
  });

  it('names an unknown provider in the chain as a cause', async () => {
    await expect(new AiService(prisma, [], settings({ chain: ['mystery'] })).score(scoreInput)).rejects.toThrow(/mystery: unknown provider/);
  });

  it('describe lists the chain with models', () => {
    const ai = new AiService(prisma, [provider('gemini', ok)], settings({ chain: ['gemini', 'openai'] }));
    expect(ai.describe('score')).toEqual([
      { name: 'gemini', model: 'gemini-test', configured: true, cap: 10 },
      { name: 'openai', model: null, configured: false, cap: null },
    ]);
  });
});
