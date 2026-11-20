import type { ExtractedJob } from '../extract/types';
import { type AiProvider, type ExtractInput, ProviderError, type ScoreInput, type ScoreResult } from './ai.port';
import { EXTRACT_JSON_SCHEMA, parseExtractJson, parseScoreJson, SCORE_JSON_SCHEMA } from './parse';
import { EXTRACT_SYSTEM, extractPrompt, SCORE_SYSTEM, scorePrompt } from './prompts';

/** The part of the @google/genai client this adapter uses (injectable for tests). */
export interface GeminiClient {
  models: { generateContent(req: { model: string; contents: string; config: Record<string, unknown> }): Promise<{ text?: string }> };
}

export class GeminiProvider implements AiProvider {
  readonly name = 'gemini' as const;
  readonly configured: boolean;

  constructor(private readonly client: GeminiClient | null, private readonly model: string) {
    this.configured = client !== null;
  }

  async extract(input: ExtractInput): Promise<ExtractedJob[] | 'not_a_job'> {
    return parseExtractJson(await this.ask(EXTRACT_SYSTEM, extractPrompt(input), EXTRACT_JSON_SCHEMA));
  }

  async score(input: ScoreInput): Promise<ScoreResult> {
    return parseScoreJson(await this.ask(SCORE_SYSTEM, scorePrompt(input), SCORE_JSON_SCHEMA));
  }

  private async ask(system: string, prompt: string, schema: object): Promise<string> {
    if (!this.client) throw new ProviderError('Gemini has no API key.', false);
    try {
      const res = await this.client.models.generateContent({
        model: this.model,
        contents: prompt,
        config: { systemInstruction: system, responseMimeType: 'application/json', responseSchema: schema, temperature: 0.1 },
      });
      if (!res.text) throw new ProviderError('Gemini returned no text.', true);
      return res.text;
    } catch (err) {
      if (err instanceof ProviderError) throw err;
      const status = (err as { status?: number }).status;
      const retryable = status === undefined || status === 429 || status >= 500;
      throw new ProviderError(`Gemini: ${(err as Error).message}`, retryable, status);
    }
  }
}
