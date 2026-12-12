import Anthropic from '@anthropic-ai/sdk';
import { ProviderError } from '../ai.port';
import { toStrictJsonSchema } from '../json-schema';
import type { LlmClient, LlmRequest, LlmResponse } from '../llm';

export type AnthropicEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** The part of the Anthropic SDK this adapter uses (injectable for tests). */
export interface AnthropicSdk {
  beta: { messages: { create(body: Anthropic.Beta.MessageCreateParamsNonStreaming): Promise<Anthropic.Beta.BetaMessage> } };
}

/**
 * Claude through the official Anthropic SDK (Messages API).
 * - Structured output via `output_config.format` (strict JSON Schema).
 * - `effort` sets thinking depth; extraction and scoring are simple, so the default is `low`.
 *   Leave it empty for models without effort support (for example Haiku 4.5).
 * - Server-side refusal fallbacks are on (`fallbacks: "default"`); models without fallback
 *   support simply run alone. A refusal that survives them is a final error, and the
 *   chain moves on to the next provider.
 */
export class AnthropicClient implements LlmClient {
  readonly name = 'anthropic';
  readonly configured: boolean;

  constructor(private readonly sdk: AnthropicSdk | null, readonly model: string, private readonly effort: AnthropicEffort | null = 'low') {
    this.configured = sdk !== null && Boolean(model);
  }

  async generate(req: LlmRequest): Promise<LlmResponse> {
    if (!this.sdk) throw new ProviderError('Anthropic has no API key.', false);
    const outputConfig: Anthropic.Beta.BetaOutputConfig = {
      ...(this.effort ? { effort: this.effort } : {}),
      ...(req.jsonSchema ? { format: { type: 'json_schema', schema: toStrictJsonSchema(req.jsonSchema, { allRequired: false }) } } : {}),
    };
    let res: Anthropic.Beta.BetaMessage;
    try {
      res = await this.sdk.beta.messages.create({
        model: this.model,
        max_tokens: req.maxTokens ?? 16000,
        system: req.system,
        messages: [{ role: 'user', content: req.prompt }],
        ...(Object.keys(outputConfig).length ? { output_config: outputConfig } : {}),
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
      });
    } catch (err) {
      if (err instanceof Anthropic.APIConnectionError) throw new ProviderError(`Anthropic unreachable: ${err.message}`, true);
      if (err instanceof Anthropic.RateLimitError) throw new ProviderError(`Anthropic: ${err.message}`, true, 429);
      if (err instanceof Anthropic.APIError) {
        const status = err.status;
        throw new ProviderError(`Anthropic: ${err.message}`, status === undefined || status >= 500, status);
      }
      throw new ProviderError(`Anthropic: ${(err as Error).message}`, true);
    }
    if (res.stop_reason === 'refusal') {
      throw new ProviderError(`Anthropic declined the request${res.stop_details?.category ? ` (${res.stop_details.category})` : ''}.`, false);
    }
    if (res.stop_reason === 'max_tokens') throw new ProviderError('Anthropic answer was cut off at max_tokens.', true);
    const text = res.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
    if (!text) throw new ProviderError('Anthropic returned no text.', true);
    return { text };
  }
}
