import { describe, expect, it } from 'vitest';
import { STARTER_SOURCES } from '../../seed/seed-data';
import type { PreviewPost } from '../../sources/telegram/parse-preview';
import { bareHost, extractByPattern as extractWith, guessJobHost, jobPageLink, PLAIN_PROFILE } from './index';

/** The starter channels' own reading settings, as seeded. */
const profileOf = (handle: string) => STARTER_SOURCES.find((s) => s.handle.toLowerCase() === handle.toLowerCase()) ?? PLAIN_PROFILE;
const extractByPattern = (handle: string, p: PreviewPost) => extractWith(profileOf(handle), p);

describe('source profiles', () => {
  it('finds a job page only on the configured domain, never a listing', () => {
    const profile = { ...PLAIN_PROFILE, jobHost: 'geezjobs.com' };
    expect(jobPageLink(profile, ['https://geezjobs.com/search-jobs', 'https://www.geezjobs.com/job-detail/x-1'])).toBe('https://www.geezjobs.com/job-detail/x-1');
    expect(jobPageLink(profile, ['https://other.com/job/1'])).toBeNull();
    expect(jobPageLink(PLAIN_PROFILE, ['https://geezjobs.com/job-detail/x-1'])).toBeNull();
  });

  it('accepts a pasted address as the domain', () => {
    expect(bareHost('https://www.Afriworket.com/jobs')).toBe('afriworket.com');
    expect(bareHost('effoysira.com')).toBe('effoysira.com');
  });

  it('guesses the job site from the links most posts carry', () => {
    const lists = [['https://effoysira.com/a/'], ['https://effoysira.com/b/', 'https://t.me/effoyjobs'], ['https://effoysira.com/c/'], ['https://youtube.com/x'], []];
    expect(guessJobHost(lists)).toBe('effoysira.com');
    expect(guessJobHost([['https://a.com/1'], ['https://b.com/2']])).toBeNull();
  });
});

const POSTED = new Date('2026-11-20T08:00:00Z');
const post = (text: string, links: string[] = []): PreviewPost => ({ postId: 1, postedAt: POSTED, edited: false, text, links, html: '' });
const iso = (d: Date | null | undefined) => d?.toISOString().slice(0, 10) ?? null;

describe('extractByPattern', () => {
  it('reads an Afriwork post', () => {
    const r = extractByPattern('freelance_ethio', post(
      'Job Title: Backend Developer\n\nJob Type: Remote - Permanent (Full-time)\n\nWork Location: Addis Ababa, Ethiopia\n\nSalary/Compensation: 60,000 ETB Monthly\n\nDeadline: November 30th, 2026\n\nDescription:\nBuild and run APIs ... [view details below]\n__________________\n\nSample Software PLC\nVerified Company ✅\n3 Jobs Posted\n_________',
      ['http://afriworket.com/'],
    ));
    expect(r.kind).toBe('jobs');
    if (r.kind !== 'jobs') return;
    expect(r.jobs).toHaveLength(1);
    const j = r.jobs[0]!;
    expect(j).toMatchObject({
      title: 'Backend Developer',
      company: 'Sample Software PLC',
      location: 'Addis Ababa, Ethiopia',
      employmentType: 'Full-time',
      workArrangement: 'Remote',
      salaryAmount: 60000,
      salaryCurrency: 'ETB',
      salaryPeriod: 'month',
      truncated: true,
      language: 'en',
      positionIndex: 0,
    });
    expect(iso(j.deadline)).toBe('2026-11-30');
  });

  it('keeps "Monthly" without an amount as salary text only', () => {
    const r = extractByPattern('freelance_ethio', post('Job Title: Nurse\nSalary/Compensation: Monthly\nDeadline: December 1st, 2026\nDescription:\nCare.'));
    if (r.kind !== 'jobs') throw new Error(r.kind);
    expect(r.jobs[0]).toMatchObject({ salaryAmount: null, salaryText: 'Monthly' });
  });

  it('reads a Geez Jobs post whose title is the first line', () => {
    const r = extractByPattern('geezjobs_ethiopia', post(
      'Programme Lead\nCompany: Sample NGO\nEmployment: #fulltime | #contract\nPlace Work: Addis Ababa\nSalary: ETB 3,516,297 gross per annum\nDeadline Date: November, 27/2026 (7 days left!)\nJob Summary\nLead a consortium programme.',
      ['https://geezjobs.com/job-detail/programme-lead-123', 'https://geezjobs.com/search-jobs'],
    ));
    if (r.kind !== 'jobs') throw new Error(r.kind);
    expect(r.jobs[0]).toMatchObject({
      title: 'Programme Lead', company: 'Sample NGO', location: 'Addis Ababa', employmentType: 'Full-time',
      salaryAmount: 3516297, salaryCurrency: 'ETB', salaryPeriod: 'year',
      applyUrl: 'https://geezjobs.com/job-detail/programme-lead-123',
    });
    expect(iso(r.jobs[0]!.deadline)).toBe('2026-11-27');
  });

  it('splits an Effoy multi-position post into one job per position', () => {
    const r = extractByPattern('effoyjobs', post(
      '★ Sample Cement S.C Job Vacancy\n\n🔻Deadline: November 29, 2026\n\nSample Cement makes cement.\n\n✅ Position 1: Junior Electrician (Sebeta Plant)\n✅ Position 2: HR Business Partner (Batu)\n\nHow to Apply Online?? 👇👇\nhttps://effoysira.com/sample-cement-job-vacancy/',
      ['https://effoysira.com/sample-cement-job-vacancy/', 'https://t.me/effoyjobs'],
    ));
    if (r.kind !== 'jobs') throw new Error(r.kind);
    expect(r.jobs.map((j) => [j.title, j.location, j.positionIndex, j.company])).toEqual([
      ['Junior Electrician', 'Sebeta Plant', 0, 'Sample Cement S.C'],
      ['HR Business Partner', 'Batu', 1, 'Sample Cement S.C'],
    ]);
    expect(iso(r.jobs[1]!.deadline)).toBe('2026-11-29');
    expect(r.jobs[0]!.applyUrl).toBe('https://effoysira.com/sample-cement-job-vacancy/');
  });

  it('sends a mostly Amharic post to AI', () => {
    const r = extractByPattern('effoyjobs', post('★ ፔስትሪ ሼፍ — ፒዛ ቤት፣ አዲስ አበባ\nብቃት እና የሥራ ልምድ ያለው 1 ፔስትሪ ሼፍ ይፈልጋል። ማመልከቻ እስከ ህዳር 17 2019 ዓ.ም'));
    expect(r).toMatchObject({ kind: 'needs_ai', reason: 'amharic' });
  });

  it('reads an Ethiopian-calendar deadline without AI', () => {
    const r = extractByPattern('freelance_ethio', post('Job Title: Cashier\nCompany: Sample Shop\nDeadline: ህዳር 26 2019 ዓ.ም\nDescription:\nCash.'));
    if (r.kind !== 'jobs') throw new Error(r.kind);
    expect(iso(r.jobs[0]!.deadline)).toBe('2026-12-05');
  });

  it('sends an ambiguous deadline to AI', () => {
    const r = extractByPattern('Maroset', post('Job Title: Designer\nCompany: Sample Studio\nSalary: Negotiable\nDeadline: 08-05-2026\nDescription:\nDesign things.'));
    expect(r).toMatchObject({ kind: 'needs_ai', reason: 'deadline' });
  });

  it('reads a Maroset closure banner as a closure', () => {
    const r = extractByPattern('Maroset', post('---------------Closed/Hired---------------\n\nJob Title: Video Editor\n\nCompany: Sample Media\nSalary: Negotiable\nDeadline: 08-25-2026'));
    expect(r).toEqual({ kind: 'closure', title: 'Video Editor', company: 'Sample Media' });
  });

  it('sends a short Amharic job ad to AI', () => {
    expect(extractByPattern('effoyjobs', post('ሼፍ ይፈልጋል — ፒዛ ቤት'))).toMatchObject({ kind: 'needs_ai', reason: 'amharic' });
  });

  it('treats a short Amharic post without a job signal as not a job', () => {
    expect(extractByPattern('effoyjobs', post('የሎተሪ ውጤት ወጥቷል'))).toEqual({ kind: 'not_a_job' });
  });

  it('treats a short post without any job signal as not a job', () => {
    expect(extractByPattern('effoyjobs', post('Lottery results are out! Click the link 👇'))).toEqual({ kind: 'not_a_job' });
  });

  it('sends a long unlabelled post to AI rather than guessing', () => {
    const r = extractByPattern('effoyjobs', post(`We are hiring a sales officer for our growing team. ${'Details follow. '.repeat(20)}`));
    expect(r).toMatchObject({ kind: 'needs_ai', reason: 'no_title' });
  });

  it('reads the company from an Effoy vacancy header with Amharic tags, and Closing Date', () => {
    const r = extractByPattern('effoyjobs', post(
      '★{በ0 አመት እና በልምድ} Sample Trading Job Vacancy\n♦Closing Date: December 2, 2026\nSample Trading invites applicants.\n✅ Position 1: Cashier (Bole)\n✅ Position 2: Driver (Adama)',
    ));
    if (r.kind !== 'jobs') throw new Error(r.kind);
    expect(r.jobs.map((j) => j.company)).toEqual(['Sample Trading', 'Sample Trading']);
    expect(iso(r.jobs[0]!.deadline)).toBe('2026-12-02');
  });

  it('sends a vacancy announcement without listed positions to AI (details are on the linked page)', () => {
    const r = extractByPattern('effoyjobs', post(
      '★ Sample Hospital New Job Vacancy - {በ0 አመት}\n♦Deadline: November 26, 2026\nSample Hospital invites applicants for the following positions.\nHow to Apply??\nhttps://effoysira.com/sample-hospital-vacancy/',
      ['https://effoysira.com/sample-hospital-vacancy/'],
    ));
    expect(r).toMatchObject({ kind: 'needs_ai', reason: 'positions' });
  });
});

