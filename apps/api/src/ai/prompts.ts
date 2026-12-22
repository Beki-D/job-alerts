import type { ExtractInput, ScoreInput } from './ai.port';

/** Prompts carry the criteria the person wrote and, for scoring, their condensed profile and CV. */
export const EXTRACT_SYSTEM = `You read job posts from Ethiopian Telegram job channels and job websites and return structured JSON.
Rules:
- A post may hold several positions: return one job per position.
- If the post is not a job (an ad, lottery, news, promotion), return {"notAJob": true, "jobs": []}.
- Deadlines: return "deadline" as a Gregorian date YYYY-MM-DD. Convert Ethiopian-calendar dates (for example ህዳር 17 2019 ዓ.ም) to Gregorian. Keep the original wording in "deadlineText". If the day and month are ambiguous or missing, set "deadline" to null.
- Salary: "salaryAmount" only when a number is stated; otherwise null and keep any wording ("Negotiable", "As per scale") in "salaryText". Currency ETB unless another is stated.
- Write the title, company and location in English when the post gives an English form; otherwise transliterate.
- "description": a short plain summary (at most 600 characters) of duties and requirements.
- Never invent facts that are not in the post or the job page.`;

export function extractPrompt(input: ExtractInput): string {
  return [
    `Channel: ${input.channel}`,
    `Posted: ${input.postedAt.toISOString().slice(0, 10)}`,
    'Post:',
    input.text,
    input.detailText ? `\nJob page text:\n${input.detailText.slice(0, 6000)}` : '',
  ].join('\n');
}

export const SCORE_SYSTEM = `You judge how well a job fits what a person is looking for, using only the person's own description and the job.
Return:
- "score" 0-100: 90+ excellent fit, 70-89 good, 40-69 partial, below 40 poor.
- "fits": short phrases on what matches.
- "concerns": short phrases on what does not match or is a risk.
- "unknown": what the job does not say that the person cares about (for example "salary not stated").
Keep each phrase under 12 words. Do not repeat the job title as a reason.`;

export function scorePrompt(input: ScoreInput): string {
  const j = input.job;
  return [
    'What the person is looking for:',
    input.criteria.trim() || '(no description given)',
    '',
    ...(input.applicant?.trim() ? ['The person\'s profile and CV:', input.applicant.trim(), ''] : []),
    'Job:',
    `Title: ${j.title}`,
    `Company: ${j.company ?? 'not stated'}`,
    `Location: ${j.location ?? 'not stated'}`,
    `Employment: ${[j.employmentType, j.workArrangement].filter(Boolean).join(', ') || 'not stated'}`,
    `Salary: ${j.salaryText ?? 'not stated'}`,
    `Deadline: ${j.deadline ?? 'not stated'}`,
    `Description: ${j.description.slice(0, 2000)}`,
  ].join('\n');
}
