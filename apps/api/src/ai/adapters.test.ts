import { describe, expect, it } from 'vitest';
import { ProviderError } from './ai.port';
import { GeminiProvider } from './gemini.adapter';
import { OllamaProvider } from './ollama.adapter';

const scoreInput = { criteria: 'backend', job: { title: 'Dev', company: null, location: null, employmentType: null, workArrangement: null, salaryText: null, deadline: null, description: '' } };
const SCORE_JSON = '{"score": 70, "fits": ["a"], "concerns": [], "unknown": []}';

describe('GeminiProvider', () => {
  it('asks for JSON with the schema and parses the answer', async () => {
    const calls: unknown[] = [];
    const client = { models: { generateContent: async (req: unknown) => { calls.push(req); return { text: SCORE_JSON }; } } };
    const result = await new GeminiProvider(client, 'gemini-test').score(scoreInput);
    expect(result.score).toBe(70);
    expect(calls[0]).toMatchObject({ model: 'gemini-test', config: { responseMimeType: 'application/json' } });
  });

  it('maps 429 to a retryable error and 400 to a final one', async () => {
    const err = (status: number) => ({ models: { generateContent: async () => { throw Object.assign(new Error('x'), { status }); } } });
    await expect(new GeminiProvider(err(429), 'm').score(scoreInput)).rejects.toMatchObject({ retryable: true, status: 429 });
    await expect(new GeminiProvider(err(400), 'm').score(scoreInput)).rejects.toMatchObject({ retryable: false, status: 400 });
  });

  it('is not configured without a key', () => {
    expect(new GeminiProvider(null, 'm').configured).toBe(false);
  });
});

describe('OllamaProvider', () => {
  it('posts to /api/chat with the schema as format', async () => {
    const seen: { url: string; body: Record<string, unknown> }[] = [];
    const fakeFetch = (async (url: string, init: RequestInit) => {
      seen.push({ url, body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify({ message: { content: SCORE_JSON } }), { status: 200 });
    }) as unknown as typeof fetch;
    const result = await new OllamaProvider('http://ollama.test', 'qwen-test', fakeFetch).score(scoreInput);
    expect(result.score).toBe(70);
    expect(seen[0]!.url).toBe('http://ollama.test/api/chat');
    expect(seen[0]!.body).toMatchObject({ model: 'qwen-test', stream: false });
    expect(seen[0]!.body.format).toMatchObject({ type: 'object' });
  });

  it('maps an unreachable server to a retryable error', async () => {
    const down = (async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch;
    await expect(new OllamaProvider('http://ollama.test', 'm', down).score(scoreInput)).rejects.toBeInstanceOf(ProviderError);
  });
});
