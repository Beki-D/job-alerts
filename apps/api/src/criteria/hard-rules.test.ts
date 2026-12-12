import { describe, expect, it } from 'vitest';
import { applyHardRules, type JobFacts, type Rules } from './hard-rules';

const job = (over: Partial<JobFacts> = {}): JobFacts => ({
  title: 'Backend Developer', description: 'Node.js APIs', location: 'Addis Ababa, Ethiopia', employmentType: 'Full-time',
  workArrangement: 'Remote', salaryAmount: 60000, salaryCurrency: 'ETB', salaryPeriod: 'month', ...over,
});
const keep: Rules = { salaryNotStated: 'keep' };

describe('applyHardRules', () => {
  it('passes everything with no rules', () => {
    expect(applyHardRules(job(), keep)).toEqual({ pass: true });
  });

  it('rejects a stated salary below the floor', () => {
    expect(applyHardRules(job(), { ...keep, salaryFloor: { amount: 80000, currency: 'ETB', period: 'month' } })).toEqual({ pass: false, rule: 'salary_floor' });
  });

  it('compares yearly and monthly salaries', () => {
    const floor = { amount: 80000, currency: 'ETB', period: 'month' as const };
    expect(applyHardRules(job({ salaryAmount: 1_200_000, salaryPeriod: 'year' }), { ...keep, salaryFloor: floor }).pass).toBe(true);
  });

  it('rules.missing-salary-passes the floor', () => {
    expect(applyHardRules(job({ salaryAmount: null }), { ...keep, salaryFloor: { amount: 80000, currency: 'ETB', period: 'month' } }).pass).toBe(true);
  });

  it('rules.salary-not-stated-hide rejects jobs without a salary when asked', () => {
    expect(applyHardRules(job({ salaryAmount: null }), { salaryNotStated: 'hide' })).toEqual({ pass: false, rule: 'salary_not_stated' });
  });

  it('rules.different-currency-passes (cannot compare without a rate)', () => {
    expect(applyHardRules(job({ salaryCurrency: 'USD', salaryAmount: 500 }), { ...keep, salaryFloor: { amount: 80000, currency: 'ETB', period: 'month' } }).pass).toBe(true);
  });

  it('filters employment types and work arrangements, case-insensitively, passing unknowns', () => {
    expect(applyHardRules(job(), { ...keep, employmentTypes: ['part-time'] })).toEqual({ pass: false, rule: 'employment_type' });
    expect(applyHardRules(job({ employmentType: null }), { ...keep, employmentTypes: ['part-time'] }).pass).toBe(true);
    expect(applyHardRules(job({ workArrangement: 'On-site' }), { ...keep, workArrangements: ['remote', 'hybrid'] })).toEqual({ pass: false, rule: 'work_arrangement' });
  });

  it('filters locations by substring, passing remote jobs and unknown locations', () => {
    const rules = { ...keep, locations: ['Addis'] };
    expect(applyHardRules(job({ location: 'Hawassa', workArrangement: 'On-site' }), rules)).toEqual({ pass: false, rule: 'location' });
    expect(applyHardRules(job({ location: 'Hawassa', workArrangement: 'Remote' }), rules).pass).toBe(true);
    expect(applyHardRules(job({ location: null, workArrangement: null }), rules).pass).toBe(true);
  });

  it('rejects exclude words found in the title or description as whole words', () => {
    expect(applyHardRules(job(), { ...keep, excludeWords: ['node.js'] })).toEqual({ pass: false, rule: 'exclude_word' });
    expect(applyHardRules(job(), { ...keep, excludeWords: ['end'] }).pass).toBe(true);
  });
});

describe('applyHardRules: rules ported from job-hunt-claude', () => {
  const titles = { ...keep, titleKeywords: ['Flutter', 'full stack', 'mobile'] };

  it('titleKeywords: the title must hold one of the phrases, on word boundaries, any case', () => {
    expect(applyHardRules(job({ title: 'Senior FLUTTER Developer' }), titles).pass).toBe(true);
    expect(applyHardRules(job({ title: 'Full Stack Engineer' }), titles).pass).toBe(true);
    expect(applyHardRules(job({ title: 'Sales Representative', description: 'Flutter knowledge is a plus' }), titles)).toEqual({ pass: false, rule: 'title_keyword' });
    expect(applyHardRules(job({ title: 'Automobile mechanic' }), titles).pass).toBe(false); // "mobile" inside a word does not count
  });

  it('remoteOutsideCountry: on-site at home is fine, on-site abroad is not, unknown places pass', () => {
    const rules = { ...keep, remoteOutsideCountry: { countryCode: 'ET', localLocations: ['Addis Ababa'] } };
    expect(applyHardRules(job({ location: 'Addis Ababa', workArrangement: 'On-site' }), rules).pass).toBe(true);
    expect(applyHardRules(job({ location: 'Nairobi, Kenya', workArrangement: 'Hybrid' }), rules)).toEqual({ pass: false, rule: 'work_arrangement_abroad' });
    expect(applyHardRules(job({ location: 'Berlin, Germany', workArrangement: 'Remote' }), rules).pass).toBe(true);
    expect(applyHardRules(job({ location: 'Bole', workArrangement: 'On-site' }), rules).pass).toBe(true);
  });

  it('ignoreSalary: neither the floor nor "salary not stated" hides a job', () => {
    const rules: Rules = { salaryNotStated: 'hide', ignoreSalary: true, salaryFloor: { amount: 999999, currency: 'ETB', period: 'month' } };
    expect(applyHardRules(job(), rules).pass).toBe(true);
    expect(applyHardRules(job({ salaryAmount: null }), rules).pass).toBe(true);
  });
});
