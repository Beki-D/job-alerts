import type { ExtractedJob } from '../extract/types';

export interface ExtractInput {
  channel: string;
  postedAt: Date;
  text: string;
  /** Main text of the post's own job page, when it was fetched. */
  detailText: string | null;
}

export interface JobSummary {
  title: string;
  company: string | null;
  location: string | null;
  employmentType: string | null;
  workArrangement: string | null;
  salaryText: string | null;
  deadline: string | null;
  description: string;
}

export interface ScoreInput {
  /** The person's own words; the only person-specific text that reaches a prompt. */
  criteria: string;
  job: JobSummary;
}

export interface ScoreResult {
  score: number;
  fits: string[];
  concerns: string[];
  unknown: string[];
}

export interface AiProvider {
  readonly name: 'gemini' | 'ollama';
  /** False when the provider has no key or address configured; it is then skipped. */
  readonly configured?: boolean;
  extract(input: ExtractInput): Promise<ExtractedJob[] | 'not_a_job'>;
  score(input: ScoreInput): Promise<ScoreResult>;
}

/** A provider call failed. `retryable`: worth one more try (rate limit, server error, timeout, bad output). */
export class ProviderError extends Error {
  constructor(message: string, readonly retryable: boolean, readonly status?: number) {
    super(message);
    this.name = 'ProviderError';
  }
}

/** Every provider failed or is unavailable; the work waits for the next run. */
export class AiUnavailable extends Error {
  constructor(readonly causes: string[]) {
    super(`No AI provider could answer: ${causes.join('; ')}`);
    this.name = 'AiUnavailable';
  }
}

export const AI_PROVIDERS = Symbol('AI_PROVIDERS');
export const AI_SETTINGS = Symbol('AI_SETTINGS');
