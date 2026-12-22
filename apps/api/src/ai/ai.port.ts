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
  /** The criteria set's description, in the person's own words. */
  criteria: string;
  job: JobSummary;
  /** The person's profile and CV, condensed (optional: previews and older callers leave it out). */
  applicant?: string;
}

/** Several jobs scored in one call, against one set's criteria. `ref` ties each answer to its job. */
export interface ScoreBatchInput {
  criteria: string;
  applicant: string;
  jobs: (JobSummary & { ref: string })[];
}

export type Eligibility = 'eligible' | 'ineligible' | 'unknown';

export interface ScoreResult {
  score: number;
  /** ineligible: a confirmed unmet mandatory requirement or a stated restriction that excludes the person. */
  eligibility?: Eligibility;
  fits: string[];
  concerns: string[];
  unknown: string[];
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

export const AI_SETTINGS = Symbol('AI_SETTINGS');
