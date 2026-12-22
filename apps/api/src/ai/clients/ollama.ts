import { ProviderError } from '../ai.port';
import type { LlmClient, LlmRequest, LlmResponse } from '../llm';

/** A local model through Ollama's HTTP API: free, private, slower. */
export class OllamaClient implements LlmClient {
  readonly name = 'ollama';
  readonly configured: boolean;

  constructor(private readonly baseUrl: string, readonly model: string, private readonly fetchImpl: typeof fetch = fetch) {
    this.configured = Boolean(baseUrl && model);
  }

  async generate(req: LlmRequest): Promise<LlmResponse> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl.replace(/\/$/, '')}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: this.model,
          stream: false,
          ...(req.jsonSchema ? { format: req.jsonSchema } : {}),
          options: { temperature: 0.1, ...(req.maxTokens ? { num_predict: req.maxTokens } : {}) },
          messages: [{ role: 'system', content: req.system }, { role: 'user', content: req.prompt }],
        }),
        signal: AbortSignal.timeout(180_000),
      });
    } catch (err) {
      throw new ProviderError(`Ollama unreachable: ${(err as Error).message}`, true);
    }
    if (!res.ok) throw new ProviderError(`Ollama HTTP ${res.status}`, res.status >= 500, res.status);
    const body = (await res.json()) as { message?: { content?: string } };
    if (!body.message?.content) throw new ProviderError('Ollama returned no content.', true);
    return { text: body.message.content };
  }
}
