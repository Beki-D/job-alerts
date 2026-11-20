/** A job as read from one post (one position of it). Shared by patterns, AI and merging. */
export interface ExtractedJob {
  positionIndex: number;
  title: string;
  company: string | null;
  location: string | null;
  employmentType: string | null;
  workArrangement: string | null;
  salaryAmount: number | null;
  salaryCurrency: string | null;
  salaryPeriod: 'month' | 'year' | 'hour' | 'day' | null;
  salaryText: string | null;
  deadline: Date | null;
  deadlineText: string | null;
  applyUrl: string | null;
  description: string;
  language: 'en' | 'am' | 'mixed';
  /** The post shows only part of the description and links to the full job page. */
  truncated: boolean;
}

export type PatternResult =
  | { kind: 'jobs'; jobs: ExtractedJob[] }
  | { kind: 'not_a_job' }
  | { kind: 'needs_ai'; reason: 'amharic' | 'deadline' | 'no_title' | 'positions' }
  | { kind: 'closure'; title: string; company?: string };
