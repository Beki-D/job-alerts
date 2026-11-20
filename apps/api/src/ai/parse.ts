import { z } from 'zod';
import type { ExtractedJob } from '../extract/types';
import { ProviderError, type ScoreResult } from './ai.port';

const nullableString = z.string().nullable().optional().transform((v) => (v ? v : null));

const extractedJob = z.object({
  title: z.string().min(1),
  company: nullableString,
  location: nullableString,
  employmentType: nullableString,
  workArrangement: nullableString,
  salaryAmount: z.number().nullable().optional().transform((v) => v ?? null),
  salaryCurrency: nullableString,
  salaryPeriod: z.enum(['month', 'year', 'hour', 'day']).nullable().optional().transform((v) => v ?? null),
  salaryText: nullableString,
  deadline: nullableString,
  deadlineText: nullableString,
  applyUrl: nullableString,
  description: z.string().default(''),
  language: z.enum(['en', 'am', 'mixed']).default('en'),
});

const extractOutput = z.object({ notAJob: z.boolean().default(false), jobs: z.array(extractedJob).default([]) });

const scoreOutput = z.object({
  score: z.number(),
  fits: z.array(z.string()).default([]),
  concerns: z.array(z.string()).default([]),
  unknown: z.array(z.string()).default([]),
});

/** JSON Schemas handed to the models (structured output), mirroring the zod shapes. */
export const EXTRACT_JSON_SCHEMA = {
  type: 'object',
  properties: {
    notAJob: { type: 'boolean' },
    jobs: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' }, company: { type: 'string', nullable: true }, location: { type: 'string', nullable: true },
          employmentType: { type: 'string', nullable: true }, workArrangement: { type: 'string', nullable: true },
          salaryAmount: { type: 'number', nullable: true }, salaryCurrency: { type: 'string', nullable: true },
          salaryPeriod: { type: 'string', enum: ['month', 'year', 'hour', 'day'], nullable: true },
          salaryText: { type: 'string', nullable: true }, deadline: { type: 'string', nullable: true, description: 'YYYY-MM-DD, Gregorian' },
          deadlineText: { type: 'string', nullable: true }, applyUrl: { type: 'string', nullable: true },
          description: { type: 'string' }, language: { type: 'string', enum: ['en', 'am', 'mixed'] },
        },
        required: ['title', 'description', 'language'],
      },
    },
  },
  required: ['notAJob', 'jobs'],
} as const;

export const SCORE_JSON_SCHEMA = {
  type: 'object',
  properties: {
    score: { type: 'integer', description: '0-100' },
    fits: { type: 'array', items: { type: 'string' } },
    concerns: { type: 'array', items: { type: 'string' } },
    unknown: { type: 'array', items: { type: 'string' } },
  },
  required: ['score', 'fits', 'concerns', 'unknown'],
} as const;

function json(text: string): unknown {
  try {
    return JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''));
  } catch {
    throw new ProviderError('The model did not return JSON.', true);
  }
}

function toDate(iso: string | null): Date | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function parseExtractJson(text: string): ExtractedJob[] | 'not_a_job' {
  const parsed = extractOutput.safeParse(json(text));
  if (!parsed.success) throw new ProviderError(`Extraction output did not match the schema: ${parsed.error.message}`, true);
  if (parsed.data.notAJob || parsed.data.jobs.length === 0) return 'not_a_job';
  return parsed.data.jobs.map((j, i) => ({ ...j, positionIndex: i, deadline: toDate(j.deadline), truncated: false }));
}

export function parseScoreJson(text: string): ScoreResult {
  const parsed = scoreOutput.safeParse(json(text));
  if (!parsed.success) throw new ProviderError(`Score output did not match the schema: ${parsed.error.message}`, true);
  return { ...parsed.data, score: Math.max(0, Math.min(100, Math.round(parsed.data.score))) };
}
