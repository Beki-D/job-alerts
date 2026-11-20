import type { ExtractedJob } from '../extract/types';
import { type AiProvider, type ExtractInput, ProviderError, type ScoreInput, type ScoreResult } from './ai.port';
import { EXTRACT_JSON_SCHEMA, parseExtractJson, parseScoreJson, SCORE_JSON_SCHEMA } from './parse';
import { EXTRACT_SYSTEM, extractPrompt, SCORE_SYSTEM, scorePrompt } from './prompts';

/** A local model through Ollama's HTTP API: free, private, slower. */
export class OllamaProvider implements AiProvider {
  readonly name = 'ollama' as const;
  readonly configured: boolean;

  constructor(private readonly baseUrl: string, private readonly model: string, private readonly fetchImpl: typeof fetch = fetch) {
    this.configured = Boolean(baseUrl && model);
  }

  async extract(input: ExtractInput): Promise<ExtractedJob[] | 'not_a_job'> {
    return parseExtractJson(await this.ask(EXTRACT_SYSTEM, extractPrompt(input), EXTRACT_JSON_SCHEMA));
  }

  async score(input: ScoreInput): Promise<ScoreResult> {
    return parseScoreJson(await this.ask(SCORE_SYSTEM, scorePrompt(input), SCORE_JSON_SCHEMA));
  }

  private async ask(system: string, prompt: string, schema: object): Promise<string> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl.replace(/\/$/, '')}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: this.model,
          stream: false,
          format: schema,
          options: { temperature: 0.1 },
          messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }],
        }),
        signal: AbortSignal.timeout(180_000),
      });
    } catch (err) {
      throw new ProviderError(`Ollama unreachable: ${(err as Error).message}`, true);
    }
    if (!res.ok) throw new ProviderError(`Ollama HTTP ${res.status}`, res.status >= 500, res.status);
    const body = (await res.json()) as { message?: { content?: string } };
    if (!body.message?.content) throw new ProviderError('Ollama returned no content.', true);
    return body.message.content;
  }
}
