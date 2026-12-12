import { ProviderError } from '../ai.port';
import type { LlmClient, LlmRequest, LlmResponse } from '../llm';

/** The part of the @google/genai client this adapter uses (injectable for tests). */
export interface GeminiSdk {
  models: { generateContent(req: { model: string; contents: string; config: Record<string, unknown> }): Promise<{ text?: string }> };
}

export interface GeminiPacing {
  /** Requests per minute allowed per model (the free tier allows 15). 0 turns pacing off. */
  rpm: number;
  /** Longest a call waits for a free slot before giving up with a retryable error. */
  maxWaitMs: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const MINUTE = 60_000;

/**
 * Google Gemini through @google/genai. Accepts the OpenAPI-style schemas as they are.
 * - `models` may list several models ("gemini-3.8-flash,gemini-2.5-flash"); each has its own quota.
 * - Pacing: each model gets at most `rpm` calls per rolling minute. A call goes to the first listed
 *   model with room; when all are full it waits for the next free slot (up to `maxWaitMs`).
 * - A 429 rests that model for the delay Google asks for (or a minute); a 503 (overloaded) for 20 s.
 *   Either way the next model is tried within the same call. Other errors stop at once.
 */
export class GeminiClient implements LlmClient {
  readonly name = 'gemini';
  readonly configured: boolean;
  /** The first model; the one that answered is reported per response. */
  readonly model: string;
  private readonly models: string[];
  private readonly calls = new Map<string, number[]>();
  private readonly restUntil = new Map<string, number>();
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(
    private readonly sdk: GeminiSdk | null,
    models: string,
    private readonly pacing: GeminiPacing = { rpm: 0, maxWaitMs: 0 },
  ) {
    this.models = models.split(',').map((m) => m.trim()).filter(Boolean);
    this.model = this.models[0] ?? '';
    this.configured = sdk !== null && this.models.length > 0;
    this.now = pacing.now ?? Date.now;
    this.sleep = pacing.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  async generate(req: LlmRequest): Promise<LlmResponse> {
    if (!this.sdk) throw new ProviderError('Gemini has no API key.', false);
    const tried = new Set<string>();
    let last: ProviderError | null = null;
    const deadline = this.now() + this.pacing.maxWaitMs;
    for (;;) {
      const pick = this.nextModel(tried);
      if (!pick) break; // every model was tried in this call
      if (pick.waitMs > 0) {
        if (this.now() + pick.waitMs > deadline) break;
        await this.sleep(pick.waitMs);
        continue; // re-check: the slot may have gone to a parallel call
      }
      tried.add(pick.model);
      this.record(pick.model);
      try {
        return { text: await this.ask(pick.model, req), model: pick.model };
      } catch (err) {
        if (!(err instanceof ProviderError) || !err.retryable || err.status === undefined) throw err;
        last = err;
        this.restUntil.set(pick.model, this.now() + (err.status === 429 ? retryDelayMs(err.message) ?? MINUTE : 20_000));
      }
    }
    throw last ?? new ProviderError('Gemini: every model is at its rate limit; try again in a minute.', true, 429);
  }

  /** The first untried model that can be called now, else the one that frees up soonest (with the wait). */
  private nextModel(tried: Set<string>): { model: string; waitMs: number } | null {
    const now = this.now();
    let soonest: { model: string; waitMs: number } | null = null;
    for (const model of this.models) {
      if (tried.has(model)) continue;
      const waitMs = Math.max(this.restUntil.get(model) ?? 0, this.slotFreeAt(model, now)) - now;
      if (waitMs <= 0) return { model, waitMs: 0 };
      if (!soonest || waitMs < soonest.waitMs) soonest = { model, waitMs };
    }
    return soonest;
  }

  private slotFreeAt(model: string, now: number): number {
    if (!this.pacing.rpm) return 0;
    const recent = (this.calls.get(model) ?? []).filter((t) => t > now - MINUTE);
    this.calls.set(model, recent);
    return recent.length < this.pacing.rpm ? 0 : recent[recent.length - this.pacing.rpm]! + MINUTE;
  }

  private record(model: string) {
    if (!this.pacing.rpm) return;
    this.calls.set(model, [...(this.calls.get(model) ?? []), this.now()]);
  }

  private async ask(model: string, req: LlmRequest): Promise<string> {
    try {
      const res = await this.sdk!.models.generateContent({
        model,
        contents: req.prompt,
        config: {
          systemInstruction: req.system,
          temperature: 0.1,
          ...(req.maxTokens ? { maxOutputTokens: req.maxTokens } : {}),
          ...(req.jsonSchema ? { responseMimeType: 'application/json', responseSchema: req.jsonSchema } : {}),
        },
      });
      if (!res.text) throw new ProviderError(`Gemini (${model}) returned no text.`, true);
      return res.text;
    } catch (err) {
      if (err instanceof ProviderError) throw err;
      const status = (err as { status?: number }).status;
      const retryable = status === undefined || status === 429 || status >= 500;
      throw new ProviderError(`Gemini (${model}): ${(err as Error).message}`, retryable, status);
    }
  }
}

/** Google's 429 body says how long to wait: "retryDelay":"37s". */
function retryDelayMs(message: string): number | null {
  const m = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/.exec(message);
  return m ? Math.ceil(Number(m[1]) * 1000) : null;
}
