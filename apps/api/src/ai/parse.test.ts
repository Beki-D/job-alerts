import { describe, expect, it } from 'vitest';
import { ProviderError } from './ai.port';
import { parseExtractJson, parseScoreJson } from './parse';

describe('AI output parsing', () => {
  it('turns extract JSON into jobs with dates', () => {
    const jobs = parseExtractJson(JSON.stringify({
      notAJob: false,
      jobs: [{ title: 'Nurse', company: 'Sample Clinic', location: null, employmentType: 'Full-time', workArrangement: null, salaryAmount: 15000, salaryCurrency: 'ETB', salaryPeriod: 'month', salaryText: '15,000 ETB', deadline: '2026-11-26', deadlineText: 'ህዳር 17 2019', applyUrl: null, description: 'Care', language: 'am' }],
    }));
    expect(jobs).not.toBe('not_a_job');
    if (jobs === 'not_a_job') return;
    expect(jobs[0]).toMatchObject({ title: 'Nurse', positionIndex: 0, truncated: false, salaryAmount: 15000 });
    expect(jobs[0]!.deadline?.toISOString().slice(0, 10)).toBe('2026-11-26');
  });

  it('reads not-a-job', () => {
    expect(parseExtractJson('{"notAJob": true, "jobs": []}')).toBe('not_a_job');
  });

  it('ai.invalid-json-counts-as-failure: bad output is a retryable provider error', () => {
    expect(() => parseScoreJson('{"score": "high"}')).toThrow(ProviderError);
    expect(() => parseScoreJson('not json')).toThrow(ProviderError);
  });

  it('clamps scores into 0..100', () => {
    expect(parseScoreJson('{"score": 140, "fits": [], "concerns": [], "unknown": []}').score).toBe(100);
  });
});
