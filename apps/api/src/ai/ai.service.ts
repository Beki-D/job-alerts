import { Inject, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import type { ExtractedJob } from '../extract/types';
import { AI_PROVIDERS, AI_SETTINGS, type AiProvider, AiUnavailable, type ExtractInput, ProviderError, type ScoreInput, type ScoreResult } from './ai.port';

export interface AiSettings {
  /** Gemini free-tier calls per day before switching to the local model. */
  aiDailyCap: number;
}

const today = () => new Date(new Date().toISOString().slice(0, 10));

/** Tries providers in order: Gemini (until the daily cap), then Ollama. Each provider gets one retry on retryable errors. */
@Injectable()
export class AiService {
  private readonly log = new Logger('ai');

  constructor(
    private readonly prisma: PrismaService,
    @Inject(AI_PROVIDERS) private readonly providers: AiProvider[],
    @Inject(AI_SETTINGS) private readonly settings: AiSettings,
  ) {}

  extract(input: ExtractInput): Promise<ExtractedJob[] | 'not_a_job'> {
    return this.run((p) => p.extract(input));
  }

  score(input: ScoreInput): Promise<ScoreResult> {
    return this.run((p) => p.score(input));
  }

  private async run<T>(call: (p: AiProvider) => Promise<T>): Promise<T> {
    const causes: string[] = [];
    for (const provider of this.providers) {
      if (provider.configured === false) {
        causes.push(`${provider.name}: not configured`);
        continue;
      }
      if (provider.name === 'gemini' && (await this.usedToday('gemini')) >= this.settings.aiDailyCap) {
        causes.push('gemini: daily cap reached');
        continue;
      }
      for (let attempt = 1; attempt <= 2; attempt++) {
        await this.count(provider.name);
        try {
          return await call(provider);
        } catch (err) {
          const retryable = err instanceof ProviderError ? err.retryable : true;
          const message = err instanceof Error ? err.message : String(err);
          this.log.warn(`${provider.name} failed (attempt ${attempt}): ${message}`);
          if (!retryable || attempt === 2) {
            causes.push(`${provider.name}: ${message}`);
            break;
          }
        }
      }
    }
    throw new AiUnavailable(causes);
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
