import { ProviderError } from '../ai.port';
import { toStrictJsonSchema } from '../json-schema';
import type { LlmClient, LlmRequest, LlmResponse } from '../llm';

/**
 * OpenAI's Chat Completions API over HTTP. Any OpenAI-compatible endpoint works through
 * OPENAI_BASE_URL (for example OpenRouter, Groq or a local LM Studio server).
 */
export class OpenAiClient implements LlmClient {
  readonly name = 'openai';
  readonly configured: boolean;

  constructor(
    private readonly apiKey: string,
    readonly model: string,
    private readonly baseUrl = 'https://api.openai.com/v1',
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    this.configured = Boolean(apiKey && model && baseUrl);
  }

  async generate(req: LlmRequest): Promise<LlmResponse> {
    if (!this.configured) throw new ProviderError('OpenAI has no API key or model.', false);
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.apiKey}` },
        body: JSON.stringify({
          model: this.model,
          messages: [{ role: 'system', content: req.system }, { role: 'user', content: req.prompt }],
          ...(req.maxTokens ? { max_completion_tokens: req.maxTokens } : {}),
          ...(req.jsonSchema
            ? { response_format: { type: 'json_schema', json_schema: { name: 'answer', strict: true, schema: toStrictJsonSchema(req.jsonSchema, { allRequired: true }) } } }
            : {}),
        }),
        signal: AbortSignal.timeout(180_000),
      });
    } catch (err) {
      throw new ProviderError(`OpenAI unreachable: ${(err as Error).message}`, true);
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new ProviderError(`OpenAI HTTP ${res.status}${detail ? `: ${detail.slice(0, 200)}` : ''}`, res.status === 429 || res.status >= 500, res.status);
    }
    const body = (await res.json()) as { choices?: { message?: { content?: string | null; refusal?: string | null } }[] };
    const message = body.choices?.[0]?.message;
    if (message?.refusal) throw new ProviderError(`OpenAI refused: ${message.refusal}`, false);
    if (!message?.content) throw new ProviderError('OpenAI returned no content.', true);
    return { text: message.content };
  }
}
