import { describe, expect, it } from 'vitest';
import { extractWebsitePage } from './extract-page';
import { findJobLinks, pageTitle } from './job-links';
import { jobsFromStructuredData, readJobPage } from './job-page';

const BASE = 'https://jobs.example/openings';

describe('findJobLinks', () => {
  it('picks the group of links that each name one job, not navigation or other sites', () => {
    const html = `
      <a href="/">Home</a><a href="/about">About</a><a href="/login">Log in</a><a href="/category/it-jobs">IT</a>
      <a href="/jobs/101-backend-developer">Backend</a><a href="https://www.jobs.example/jobs/102-driver#apply">Driver</a>
      <a href="/jobs/103-nurse">Nurse</a><a href="/jobs/103-nurse">Nurse again</a>
      <a href="/page/2">Next</a><a href="https://other.example/jobs/9">Elsewhere</a><a href="/files/cv-form-2026.pdf">Form</a>`;
    const r = findJobLinks(html, BASE);
    expect(r.how).toBe('auto');
    expect(r.links).toEqual([
      'https://jobs.example/jobs/101-backend-developer',
      'https://www.jobs.example/jobs/102-driver',
      'https://jobs.example/jobs/103-nurse',
    ]);
  });

  it('handles job pages addressed by an id parameter', () => {
    const html = '<a href="job.php?id=11">A</a><a href="job.php?id=12">B</a><a href="news.php">News</a>';
    expect(findJobLinks(html, 'https://jobs.example/list.php').links).toEqual(['https://jobs.example/job.php?id=11', 'https://jobs.example/job.php?id=12']);
  });

  it('prefers job-like paths over a bigger group of blog posts', () => {
    const posts = Array.from({ length: 5 }, (_, i) => `<a href="/2026/11/some-news-story-${i}">n</a>`).join('');
    const jobs = '<a href="/vacancy/accountant-44">a</a><a href="/vacancy/cashier-45">b</a>';
    expect(findJobLinks(posts + jobs, BASE).links).toEqual(['https://jobs.example/vacancy/accountant-44', 'https://jobs.example/vacancy/cashier-45']);
  });

  it('uses the person\'s pattern when given', () => {
    const html = '<a href="/position/a">A</a><a href="/position/b">B</a><a href="/about">x</a>';
    expect(findJobLinks(html, BASE, '/Position/')).toEqual({ links: ['https://jobs.example/position/a', 'https://jobs.example/position/b'], how: 'pattern' });
  });

  it('uses structured data on the listing when present', () => {
    const ld = { '@type': 'ItemList', itemListElement: [{ '@type': 'ListItem', url: '/j/1' }, { '@type': 'ListItem', item: { url: 'https://jobs.example/j/2' } }] };
    const html = `<script type="application/ld+json">${JSON.stringify(ld)}</script><a href="/x/123">x</a>`;
    expect(findJobLinks(html, BASE)).toEqual({ links: ['https://jobs.example/j/1', 'https://jobs.example/j/2'], how: 'structured' });
  });

  it('finds nothing on a page without job links instead of guessing', () => {
    expect(findJobLinks('<a href="/about">About</a><a href="/contact">Contact</a>', BASE)).toEqual({ links: [], how: 'none' });
  });

  it('reads the page title', () => {
    expect(pageTitle('<title>  Example   Jobs </title>')).toBe('Example Jobs');
  });
});

describe('job pages', () => {
  const ld = {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebSite', name: 'Example' },
      {
        '@type': 'JobPosting',
        title: 'Senior Accountant',
        hiringOrganization: { '@type': 'Organization', name: 'Sample Bank S.C.' },
        jobLocation: { '@type': 'Place', address: { addressLocality: 'Addis Ababa', addressCountry: 'ET' } },
        employmentType: ['FULL_TIME'],
        baseSalary: { '@type': 'MonetaryAmount', currency: 'ETB', value: { '@type': 'QuantitativeValue', minValue: 30000, maxValue: 40000, unitText: 'MONTH' } },
        datePosted: '2026-11-28',
        validThrough: '2026-12-15T23:59:00+03:00',
        description: '<p>Prepare reports.</p><ul><li>5 years</li></ul>',
      },
    ],
  };
  const html = `<html><head><title>Senior Accountant</title><script type="application/ld+json">${JSON.stringify(ld)}</script></head>
    <body><nav>Menu</nav><main><h1>Senior Accountant</h1><p>Prepare reports.</p></main></body></html>`;

  it('reads a schema.org JobPosting', () => {
    const [job] = jobsFromStructuredData(html, 'https://jobs.example/jobs/1');
    expect(job).toMatchObject({
      title: 'Senior Accountant', company: 'Sample Bank S.C.', location: 'Addis Ababa, ET', employmentType: 'Full-time',
      salaryAmount: 30000, salaryCurrency: 'ETB', salaryPeriod: 'month', salaryText: 'ETB 30,000–40,000 per month',
      applyUrl: 'https://jobs.example/jobs/1', description: 'Prepare reports.\n5 years', truncated: false,
    });
    expect(job!.deadline!.toISOString().slice(0, 10)).toBe('2026-12-15');
  });

  it('keeps only the useful part of a page, and its posting date', () => {
    const page = readJobPage(html);
    expect(page.text).toContain('Prepare reports.');
    expect(page.text).not.toContain('Menu');
    expect(page.html).toContain('<h1>Senior Accountant</h1>');
    expect(page.html).toContain('JobPosting');
    expect(page.postedAt!.toISOString().slice(0, 10)).toBe('2026-11-28');
    // What is kept still reads as the same job.
    expect(jobsFromStructuredData(page.html, 'https://jobs.example/jobs/1')[0]!.title).toBe('Senior Accountant');
  });

  it('ignores broken structured data', () => {
    expect(jobsFromStructuredData('<script type="application/ld+json">{broken</script>', 'https://x.example/')).toEqual([]);
  });
});

describe('extractWebsitePage', () => {
  const at = new Date('2026-11-20T08:00:00Z');

  it('reads a labelled page with its heading as the title, applying on the page', () => {
    const r = extractWebsitePage({
      url: 'https://jobs.example/jobs/5',
      html: '<h1>Logistics Officer</h1>',
      text: 'Logistics Officer\nCompany: Sample Trading\nLocation: Adama\nDeadline: December 10, 2026\nManage shipments and stock.',
      postedAt: at,
    });
    expect(r).toMatchObject({ kind: 'jobs', jobs: [{ title: 'Logistics Officer', company: 'Sample Trading', location: 'Adama', applyUrl: 'https://jobs.example/jobs/5' }] });
  });

  it('sends a page without labels or structured data to AI', () => {
    const r = extractWebsitePage({ url: 'https://jobs.example/jobs/6', html: '<h1>Open role</h1>', text: `We are hiring. ${'Details about the role. '.repeat(20)}`, postedAt: at });
    expect(r).toMatchObject({ kind: 'needs_ai' });
  });
});
