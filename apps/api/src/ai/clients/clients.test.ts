import { describe, expect, it } from 'vitest';
import Anthropic from '@anthropic-ai/sdk';
import { ProviderError } from '../ai.port';
import { SCORE_TASK } from '../tasks';
import { AnthropicClient, type AnthropicSdk } from './anthropic';
import { GeminiClient } from './gemini';
import { OllamaClient } from './ollama';
import { OpenAiClient } from './openai';

const req = SCORE_TASK.request({ criteria: 'backend', job: { title: 'Dev', company: null, location: null, employmentType: null, workArrangement: null, salaryText: null, deadline: null, description: '' } });
const SCORE_JSON = '{"score": 70, "fits": ["a"], "concerns": [], "unknown": []}';

const fakeFetch = (seen: { url: string; init: RequestInit }[], status: number, body: unknown) =>
  (async (url: string, init: RequestInit) => {
    seen.push({ url, init });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  }) as unknown as typeof fetch;

describe('GeminiClient', () => {
  it('asks for JSON with the schema', async () => {
    const calls: unknown[] = [];
    const sdk = { models: { generateContent: async (r: unknown) => { calls.push(r); return { text: SCORE_JSON }; } } };
    expect((await new GeminiClient(sdk, 'gemini-test').generate(req)).text).toBe(SCORE_JSON);
    expect(calls[0]).toMatchObject({ model: 'gemini-test', config: { responseMimeType: 'application/json', systemInstruction: req.system } });
  });

  it('maps 429 to a retryable error and 400 to a final one', async () => {
    const err = (status: number) => ({ models: { generateContent: async () => { throw Object.assign(new Error('x'), { status }); } } });
    await expect(new GeminiClient(err(429), 'm').generate(req)).rejects.toMatchObject({ retryable: true, status: 429 });
    await expect(new GeminiClient(err(400), 'm').generate(req)).rejects.toMatchObject({ retryable: false, status: 400 });
  });

  it('is not configured without a key', () => {
    expect(new GeminiClient(null, 'm').configured).toBe(false);
  });

  it('falls back to the next listed model when one is overloaded, and says which answered', async () => {
    const tried: string[] = [];
    const sdk = { models: { generateContent: async (r: { model: string }) => {
      tried.push(r.model);
      if (r.model === 'busy') throw Object.assign(new Error('high demand'), { status: 503 });
      return { text: SCORE_JSON };
    } } };
    const out = await new GeminiClient(sdk, 'busy, spare').generate(req);
    expect(tried).toEqual(['busy', 'spare']);
    expect(out).toEqual({ text: SCORE_JSON, model: 'spare' });
  });

  it('paces calls per model: the next call goes to a model with room, then waits for a free slot', async () => {
    let now = 0;
    const slept: number[] = [];
    const tried: string[] = [];
    const sdk = { models: { generateContent: async (r: { model: string }) => { tried.push(r.model); return { text: SCORE_JSON }; } } };
    const client = new GeminiClient(sdk, 'a,b', { rpm: 1, maxWaitMs: 120_000, now: () => now, sleep: async (ms) => { slept.push(ms); now += ms; } });
    await client.generate(req);
    await client.generate(req);
    await client.generate(req);
    expect(tried).toEqual(['a', 'b', 'a']);
    expect(slept).toEqual([60_000]);
  });

  it('rests a model for the delay a 429 asks for, waiting only when that fits in maxWaitMs', async () => {
    let now = 0;
    let calls = 0;
    const sdk = { models: { generateContent: async () => { calls++; throw Object.assign(new Error('{"retryDelay":"37s"}'), { status: 429 }); } } };
    const make = (maxWaitMs: number) => new GeminiClient(sdk, 'a', { rpm: 15, maxWaitMs, now: () => now, sleep: async (ms) => { now += ms; } });
    const patient = make(10_000);
    await expect(patient.generate(req)).rejects.toMatchObject({ status: 429, retryable: true });
    expect(calls).toBe(1);
    now = 30_000; // 7 s of rest left: fits in 10 s, so it waits and calls again
    await expect(patient.generate(req)).rejects.toMatchObject({ status: 429 });
    expect([calls, now]).toEqual([2, 37_000]);

    now = 0;
    calls = 0;
    const hasty = make(5_000);
    await expect(hasty.generate(req)).rejects.toMatchObject({ status: 429 });
    now = 30_000; // 7 s left does not fit in 5 s: gives up without calling
    await expect(hasty.generate(req)).rejects.toMatchObject({ status: 429, retryable: true });
    expect([calls, now]).toEqual([1, 30_000]);
  });

  it('does not try other models after a final error such as a bad request', async () => {
    const tried: string[] = [];
    const sdk = { models: { generateContent: async (r: { model: string }) => { tried.push(r.model); throw Object.assign(new Error('bad'), { status: 400 }); } } };
    await expect(new GeminiClient(sdk, 'a,b').generate(req)).rejects.toMatchObject({ status: 400 });
    expect(tried).toEqual(['a']);
  });
});

describe('OllamaClient', () => {
  it('posts to /api/chat with the schema as format', async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const out = await new OllamaClient('http://ollama.test', 'qwen-test', fakeFetch(seen, 200, { message: { content: SCORE_JSON } })).generate(req);
    expect(out.text).toBe(SCORE_JSON);
    expect(seen[0]!.url).toBe('http://ollama.test/api/chat');
    expect(JSON.parse(String(seen[0]!.init.body))).toMatchObject({ model: 'qwen-test', stream: false, format: { type: 'object' } });
  });

  it('maps an unreachable server to a retryable error', async () => {
    const down = (async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch;
    await expect(new OllamaClient('http://ollama.test', 'm', down).generate(req)).rejects.toBeInstanceOf(ProviderError);
  });
});

describe('OpenAiClient', () => {
  it('sends a strict json_schema response format with the key', async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const client = new OpenAiClient('sk-test', 'gpt-test', 'https://router.test/v1/', fakeFetch(seen, 200, { choices: [{ message: { content: SCORE_JSON } }] }));
    expect((await client.generate(req)).text).toBe(SCORE_JSON);
    expect(seen[0]!.url).toBe('https://router.test/v1/chat/completions');
    expect((seen[0]!.init.headers as Record<string, string>).Authorization).toBe('Bearer sk-test');
    const body = JSON.parse(String(seen[0]!.init.body));
    expect(body.response_format).toMatchObject({ type: 'json_schema', json_schema: { strict: true, schema: { additionalProperties: false } } });
    expect(body.messages[0]).toEqual({ role: 'system', content: req.system });
  });

  it('is not configured without a key or a model', () => {
    expect(new OpenAiClient('', 'm').configured).toBe(false);
    expect(new OpenAiClient('k', '').configured).toBe(false);
  });

  it('maps 429 to retryable, 401 to final, and a refusal to final', async () => {
    await expect(new OpenAiClient('k', 'm', undefined, fakeFetch([], 429, 'slow down')).generate(req)).rejects.toMatchObject({ retryable: true, status: 429 });
    await expect(new OpenAiClient('k', 'm', undefined, fakeFetch([], 401, 'bad key')).generate(req)).rejects.toMatchObject({ retryable: false, status: 401 });
    await expect(new OpenAiClient('k', 'm', undefined, fakeFetch([], 200, { choices: [{ message: { content: null, refusal: 'no' } }] })).generate(req)).rejects.toMatchObject({ retryable: false });
  });
});

describe('AnthropicClient', () => {
  const message = (over: Partial<Anthropic.Beta.BetaMessage>): Anthropic.Beta.BetaMessage =>
    ({ stop_reason: 'end_turn', stop_details: null, content: [{ type: 'text', text: SCORE_JSON, citations: null }], ...over }) as Anthropic.Beta.BetaMessage;
  const sdk = (fn: (body: Anthropic.Beta.MessageCreateParamsNonStreaming) => Promise<Anthropic.Beta.BetaMessage>, calls: unknown[] = []): AnthropicSdk => ({
    beta: { messages: { create: async (body) => { calls.push(body); return fn(body); } } },
  });

  it('sends structured output, effort and refusal fallbacks', async () => {
    const calls: Record<string, unknown>[] = [];
    const out = await new AnthropicClient(sdk(async () => message({}), calls), 'claude-test', 'low').generate(req);
    expect(out.text).toBe(SCORE_JSON);
    expect(calls[0]).toMatchObject({
      model: 'claude-test',
      system: req.system,
      output_config: { effort: 'low', format: { type: 'json_schema', schema: { type: 'object', additionalProperties: false } } },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    });
    expect(calls[0]).not.toHaveProperty('temperature');
  });

  it('leaves effort out when none is set', async () => {
    const calls: Record<string, unknown>[] = [];
    await new AnthropicClient(sdk(async () => message({}), calls), 'claude-haiku-4-5', null).generate(req);
    expect((calls[0]!.output_config as Record<string, unknown>).effort).toBeUndefined();
  });

  it('treats a refusal as final and a cut-off answer as retryable', async () => {
    await expect(new AnthropicClient(sdk(async () => message({ stop_reason: 'refusal', content: [] })), 'm').generate(req)).rejects.toMatchObject({ retryable: false });
    await expect(new AnthropicClient(sdk(async () => message({ stop_reason: 'max_tokens' })), 'm').generate(req)).rejects.toMatchObject({ retryable: true });
  });

  it('maps SDK errors: 429 retryable, 400 final', async () => {
    const throwing = (err: Error) => sdk(async () => { throw err; });
    const rate = new Anthropic.RateLimitError(429, { type: 'error', error: { type: 'rate_limit_error', message: 'slow' } }, 'slow', new Headers());
    const bad = new Anthropic.BadRequestError(400, { type: 'error', error: { type: 'invalid_request_error', message: 'bad' } }, 'bad', new Headers());
    await expect(new AnthropicClient(throwing(rate), 'm').generate(req)).rejects.toMatchObject({ retryable: true, status: 429 });
    await expect(new AnthropicClient(throwing(bad), 'm').generate(req)).rejects.toMatchObject({ retryable: false, status: 400 });
  });

  it('is not configured without a key', () => {
    expect(new AnthropicClient(null, 'm').configured).toBe(false);
  });
});
