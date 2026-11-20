/** Label-based reading shared by every channel: "Label: value" lines, salary and employment wording. */
const LABELS: Record<string, string[]> = {
  title: ['job title', 'position', 'title'],
  company: ['company', 'organization', 'employer'],
  employment: ['job type', 'employment type', 'employment'],
  location: ['work location', 'place of work', 'place work', 'location'],
  salary: ['salary/compensation', 'salary', 'compensation'],
  deadline: ['deadline date', 'closing date', 'deadline', 'application deadline'],
};

/** Value of the first line that starts with one of the field's labels (emoji and bullets ignored). */
export function labelValue(text: string, field: keyof typeof LABELS): string | null {
  for (const line of text.split('\n')) {
    const clean = line.replace(/^[^\p{L}\d]+/u, '').trim();
    for (const label of LABELS[field]!) {
      const re = new RegExp(`^${label.replace(/[/]/g, '\\/')}\\s*:\\s*(.+)$`, 'i');
      const m = clean.match(re);
      if (m && m[1]!.trim()) return m[1]!.trim();
    }
  }
  return null;
}

export function hasAnyLabel(text: string): boolean {
  return (Object.keys(LABELS) as (keyof typeof LABELS)[]).some((f) => labelValue(text, f) !== null);
}

export function parseEmployment(value: string | null): { employmentType: string | null; workArrangement: string | null } {
  if (!value) return { employmentType: null, workArrangement: null };
  const v = value.toLowerCase();
  const employmentType = /full[\s-]?time|fulltime/.test(v) ? 'Full-time'
    : /part[\s-]?time|parttime/.test(v) ? 'Part-time'
    : /contract/.test(v) ? 'Contract'
    : /intern/.test(v) ? 'Internship'
    : /freelance/.test(v) ? 'Freelance'
    : null;
  const workArrangement = /remote/.test(v) ? 'Remote' : /hybrid/.test(v) ? 'Hybrid' : /on[\s-]?site/.test(v) ? 'On-site' : null;
  return { employmentType, workArrangement };
}

export function parseSalary(value: string | null): {
  salaryAmount: number | null; salaryCurrency: string | null; salaryPeriod: 'month' | 'year' | 'hour' | 'day' | null; salaryText: string | null;
} {
  if (!value) return { salaryAmount: null, salaryCurrency: null, salaryPeriod: null, salaryText: null };
  const v = value.toLowerCase();
  const amount = value.match(/(\d{1,3}(?:,\d{3})+|\d{4,})(?:\.\d+)?/);
  const currency = /usd|\$/.test(v) ? 'USD' : /etb|birr|ብር/.test(v) ? 'ETB' : amount ? 'ETB' : null;
  const period = /month/.test(v) ? 'month' : /annum|year|annual/.test(v) ? 'year' : /hour/.test(v) ? 'hour' : /day|daily/.test(v) ? 'day' : null;
  return {
    salaryAmount: amount ? Number(amount[1]!.replace(/,/g, '')) : null,
    salaryCurrency: amount ? currency : null,
    salaryPeriod: period,
    salaryText: value,
  };
}

/** Share of letters that are Ethiopic script. */
export function amharicShare(text: string): number {
  const letters = text.match(/\p{L}/gu) ?? [];
  if (!letters.length) return 0;
  return letters.filter((c) => /[ሀ-፿]/.test(c)).length / letters.length;
}

const JOB_WORDS = /\b(vacanc|hiring|job|position|apply|recruit|deadline|salary|candidate|internship)/i;
/** Amharic: work, employment, vacancy announcement, wanted/seeks, salary, application, position, experience. */
const AMHARIC_JOB_WORDS = /(ስራ|ሥራ|ቅጥር|ማስታወቂያ|ይፈልጋል|እንቀጥራለን|ደመወዝ|ማመልከቻ|የስራ መደብ|ልምድ)/u;
export const looksLikeJob = (text: string) => JOB_WORDS.test(text) || AMHARIC_JOB_WORDS.test(text) || hasAnyLabel(text);
