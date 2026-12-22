import { describe, expect, it } from 'vitest';
import { ProviderError } from './ai.port';
import { INELIGIBLE_CAP, parseScoreBatch, scoreBatchTask } from './score-batch';

const job = (ref: string) => ({ ref, title: `Job ${ref}`, company: null, location: null, employmentType: null, workArrangement: null, salaryText: null, deadline: null, description: 'd' });

describe('score batch task', () => {
  it('puts criteria, profile and every job with its ref in one prompt', () => {
    const req = scoreBatchTask(['1', '2']).request({ criteria: 'Flutter roles', applicant: 'CV: AmnoTech', jobs: [job('1'), job('2')] });
    expect(req.prompt).toContain('Flutter roles');
    expect(req.prompt).toContain('CV: AmnoTech');
    expect(req.prompt).toContain('JOB ref=1');
    expect(req.prompt).toContain('JOB ref=2');
    expect(req.jsonSchema).toMatchObject({ required: ['results'] });
  });

  it('parses by ref, caps ineligible scores, and skips unknown or broken items', () => {
    const text = JSON.stringify({ results: [
      { ref: '1', score: 88, eligibility: 'eligible', fits: ['Flutter'], concerns: [], unknown: [] },
      { ref: '2', score: 90, eligibility: 'ineligible', fits: [], concerns: ['US only'], unknown: [] },
      { ref: '9', score: 50, eligibility: 'eligible', fits: [], concerns: [], unknown: [] },
      { ref: '3', score: 'high' },
    ] });
    const out = parseScoreBatch(text, ['1', '2', '3']);
    expect(out.get('1')).toMatchObject({ score: 88, eligibility: 'eligible' });
    expect(out.get('2')).toMatchObject({ score: INELIGIBLE_CAP, eligibility: 'ineligible' });
    expect([...out.keys()]).toEqual(['1', '2']);
  });

  it('a non-JSON answer or one with no usable item is a retryable error', () => {
    expect(() => parseScoreBatch('nope', ['1'])).toThrow(ProviderError);
    expect(() => parseScoreBatch('{"results":[]}', ['1'])).toThrow(/none of the jobs/);
  });
});
