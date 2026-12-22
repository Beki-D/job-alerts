/**
 * One model call, no state. Every vendor sits behind this interface; prompts and
 * answer parsing live in tasks (tasks.ts), so an adapter only knows its vendor's API.
 */
export interface LlmRequest {
  system: string;
  prompt: string;
  /** JSON Schema for the answer (OpenAPI style: `nullable: true` is allowed; adapters convert it). */
  jsonSchema?: Record<string, unknown>;
  maxTokens?: number;
}

export interface LlmResponse {
  text: string;
  /** The model that answered, when a client can fall back between models. */
  model?: string;
}

export interface LlmClient {
  /** Provider name used in AI_CHAIN, caps and usage counts: 'gemini', 'ollama', 'openai', 'anthropic'. */
  readonly name: string;
  readonly model: string;
  /** False when the provider has no key, address or model configured; it is then skipped. */
  readonly configured: boolean;
  generate(req: LlmRequest): Promise<LlmResponse>;
}

export const LLM_CLIENTS = Symbol('LLM_CLIENTS');
