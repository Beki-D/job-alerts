import { Inject, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import type { ExtractedJob } from '../extract/types';
import { AI_SETTINGS, AiUnavailable, type ExtractInput, ProviderError, type ScoreBatchInput, type ScoreInput, type ScoreResult } from './ai.port';
import { scoreBatchTask } from './score-batch';
import { LLM_CLIENTS, type LlmClient } from './llm';
import { type AiTask, EXTRACT_TASK, SCORE_TASK } from './tasks';

export interface AiSettings {
  /** Provider names in the order they are tried, e.g. ['gemini', 'ollama']. */
  chain: string[];
  /** Per-task overrides of `chain`, keyed by task name ('extract', 'score'). */
  taskChains: Record<string, string[]>;
  /** Calls per day per provider before it is skipped. Missing or 0 means no cap. */
  caps: Record<string, number>;
  /** Wait before retrying a provider (overload and rate limits often clear within seconds). Default 3000. */
  retryDelayMs?: number;
}

const today = () => new Date(new Date().toISOString().slice(0, 10));

/**
 * Runs AI tasks on a configured chain of providers. Each provider is tried in order
 * (skipped when unconfigured or over its daily cap) and gets one retry on retryable errors.
 */
@Injectable()
export class AiService {
  private readonly log = new Logger('ai');
  private readonly byName: Map<string, LlmClient>;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(LLM_CLIENTS) clients: LlmClient[],
    @Inject(AI_SETTINGS) private readonly settings: AiSettings,
  ) {
    this.byName = new Map(clients.map((c) => [c.name, c]));
  }

  extract(input: ExtractInput): Promise<ExtractedJob[] | 'not_a_job'> {
    return this.run(EXTRACT_TASK, input);
  }

  score(input: ScoreInput): Promise<ScoreResult> {
    return this.run(SCORE_TASK, input);
  }

  /** Scores several jobs of one set in one call; jobs missing from the answer are left out of the map. */
  scoreBatch(input: ScoreBatchInput): Promise<Map<string, ScoreResult>> {
    return this.run(scoreBatchTask(input.jobs.map((j) => j.ref)), input);
  }

  /** The chain a task uses, with each provider's model and whether it is configured (for status pages). */
  describe(task: string): { name: string; model: string | null; configured: boolean; cap: number | null }[] {
    return this.chainFor(task).map((name) => {
      const c = this.byName.get(name);
      return { name, model: c?.model ?? null, configured: c?.configured ?? false, cap: this.settings.caps[name] || null };
    });
  }

  async run<I, O>(task: AiTask<I, O>, input: I): Promise<O> {
    return (await this.runWithMeta(task, input)).result;
  }

  /** Like run, and says which provider and model answered ("provider:model" in `by`). */
  async runWithMeta<I, O>(task: AiTask<I, O>, input: I): Promise<{ result: O; provider: string; model: string; by: string }> {
    const causes: string[] = [];
    const request = task.request(input);
    for (const name of this.chainFor(task.name)) {
      const client = this.byName.get(name);
      if (!client) {
        causes.push(`${name}: unknown provider`);
        continue;
      }
      if (!client.configured) {
        causes.push(`${name}: not configured`);
        continue;
      }
      const cap = this.settings.caps[name];
      if (cap && (await this.usedToday(name)) >= cap) {
        causes.push(`${name}: daily cap reached`);
        continue;
      }
      for (let attempt = 1; attempt <= 2; attempt++) {
        if (attempt > 1) await new Promise((r) => setTimeout(r, this.settings.retryDelayMs ?? 3000));
        await this.count(name);
        try {
          const response = await client.generate(request);
          const result = task.parse(response.text);
          const model = response.model ?? client.model;
          return { result, provider: name, model, by: `${name}:${model}` };
        } catch (err) {
          const retryable = err instanceof ProviderError ? err.retryable : true;
          const message = err instanceof Error ? err.message : String(err);
          this.log.warn(`${name} failed ${task.name} (attempt ${attempt}): ${message}`);
          if (!retryable || attempt === 2) {
            causes.push(`${name}: ${message}`);
            break;
          }
        }
      }
    }
    throw new AiUnavailable(causes);
  }

  private chainFor(task: string): string[] {
    const override = this.settings.taskChains[task];
    return override && override.length ? override : this.settings.chain;
  }

  private async usedToday(provider: string): Promise<number> {
    const row = await this.prisma.aiUsage.findUnique({ where: { day_provider: { day: today(), provider } } });
    return row?.calls ?? 0;
  }

  private async count(provider: string): Promise<void> {
    await this.prisma.aiUsage.upsert({
      where: { day_provider: { day: today(), provider } },
      create: { day: today(), provider, calls: 1 },
      update: { calls: { increment: 1 } },
    });
  }
}
