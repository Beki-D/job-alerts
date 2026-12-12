import { z } from 'zod';
import { countryScope, isNonRemote } from './geography';

/** Hard rules a person sets beside their free-text description. Applied before any AI call. */
export const rulesSchema = z.object({
  salaryFloor: z.object({
    amount: z.number().positive(),
    currency: z.string().min(3).max(3).transform((c) => c.toUpperCase()),
    period: z.enum(['month', 'year', 'hour', 'day']),
  }).optional(),
  employmentTypes: z.array(z.string().min(1)).optional(),
  workArrangements: z.array(z.string().min(1)).optional(),
  /** Allow domestic on-site/hybrid work; require remote for explicitly foreign locations. */
  remoteOutsideCountry: z.object({
    countryCode: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/),
    localLocations: z.array(z.string().trim().min(1).max(120)).max(100).optional(),
  }).optional(),
  /** Salary stays visible but never hides or lowers a match. */
  ignoreSalary: z.boolean().optional(),
  locations: z.array(z.string().min(1)).optional(),
  excludeWords: z.array(z.string().min(1)).optional(),
  /** Explicit role/title scope: the title must contain one of these words or phrases. Occupation-neutral. */
  titleKeywords: z.array(z.string().trim().min(1).max(120)).max(100).optional(),
  /** Accepted for compatibility with job-hunt-claude criteria; rejected jobs are hidden here either way. */
  filterBeforeSave: z.boolean().optional(),
  salaryNotStated: z.enum(['keep', 'hide']).default('keep'),
});

export type Rules = z.input<typeof rulesSchema>;

export interface JobFacts {
  title: string;
  description: string;
  location: string | null;
  employmentType: string | null;
  workArrangement: string | null;
  salaryAmount: number | null;
  salaryCurrency: string | null;
  salaryPeriod: string | null;
}

export type RuleOutcome = { pass: true } | { pass: false; rule: string };

/** Monthly equivalent, for comparing salaries stated per year, day or hour. */
const PER_MONTH: Record<string, number> = { month: 1, year: 1 / 12, day: 22, hour: 176 };

const has = (list: string[] | undefined, value: string | null) =>
  !list?.length || value === null || list.some((x) => value.toLowerCase().includes(x.toLowerCase()));

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Matches a word or phrase on Unicode word boundaries, case-insensitively ("Flutter" in "Senior Flutter Developer"). */
const wholeWord = (w: string) => new RegExp(`(^|[^\\p{L}\\p{N}])${escape(w)}($|[^\\p{L}\\p{N}])`, 'iu');

/** Unknown facts always pass: a missing field never hides a job, except "salary not stated" when asked. */
export function applyHardRules(job: JobFacts, rules: Rules): RuleOutcome {
  if (rules.titleKeywords?.length && !rules.titleKeywords.some((word) => wholeWord(word).test(job.title))) {
    return { pass: false, rule: 'title_keyword' };
  }
  const floor = rules.ignoreSalary ? undefined : rules.salaryFloor;
  if (job.salaryAmount === null) {
    if (!rules.ignoreSalary && rules.salaryNotStated === 'hide') return { pass: false, rule: 'salary_not_stated' };
  } else if (floor && job.salaryCurrency?.toUpperCase() === floor.currency.toUpperCase() && job.salaryPeriod && PER_MONTH[job.salaryPeriod]) {
    const monthly = job.salaryAmount * PER_MONTH[job.salaryPeriod]!;
    const floorMonthly = floor.amount * PER_MONTH[floor.period]!;
    if (monthly < floorMonthly) return { pass: false, rule: 'salary_floor' };
  }
  if (!has(rules.employmentTypes, job.employmentType)) return { pass: false, rule: 'employment_type' };
  if (!has(rules.workArrangements, job.workArrangement)) return { pass: false, rule: 'work_arrangement' };
  if (rules.remoteOutsideCountry && isNonRemote(job.workArrangement) && countryScope(job.location, rules.remoteOutsideCountry) === 'foreign') {
    return { pass: false, rule: 'work_arrangement_abroad' };
  }
  if (rules.locations?.length && job.location !== null && !/remote/i.test(job.workArrangement ?? '') && !has(rules.locations, job.location)) {
    return { pass: false, rule: 'location' };
  }
  const haystack = `${job.title}\n${job.description}`;
  if (rules.excludeWords?.some((w) => wholeWord(w).test(haystack))) {
    return { pass: false, rule: 'exclude_word' };
  }
  return { pass: true };
}
