/** Deadlines as written in Ethiopian job posts. Never guesses: ambiguous or Ethiopian-calendar dates are left to AI. */
export interface DeadlineResult {
  date: Date | null;
  ambiguous: boolean;
  calendar: 'gregorian' | 'ethiopian' | null;
  raw: string;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** Ethiopian months (1–13) with common spellings. */
const ETHIOPIAN_MONTHS: [number, string[]][] = [
  [1, ['መስከረም']], [2, ['ጥቅምት']], [3, ['ኅዳር', 'ህዳር', 'ሕዳር']], [4, ['ታኅሣሥ', 'ታህሳስ', 'ታኅሳስ']], [5, ['ጥር']],
  [6, ['የካቲት']], [7, ['መጋቢት']], [8, ['ሚያዝያ', 'ሚያዚያ']], [9, ['ግንቦት']], [10, ['ሰኔ']],
  [11, ['ሐምሌ', 'ሃምሌ', 'ሀምሌ']], [12, ['ነሐሴ', 'ነሃሴ']], [13, ['ጳጉሜ', 'ጳጉሜን']],
];

/** Exact Ethiopian (Amete Mihret) → Gregorian conversion through the Julian Day Number. */
export function ethiopianToGregorian(year: number, month: number, day: number): Date {
  const jdn = 1723856 + 365 * (year - 1) + Math.floor(year / 4) + 30 * month + day - 31 + 365;
  // Julian Day Number → Gregorian (Fliegel–Van Flandern).
  let l = jdn + 68569;
  const n = Math.floor((4 * l) / 146097);
  l -= Math.floor((146097 * n + 3) / 4);
  const i = Math.floor((4000 * (l + 1)) / 1461001);
  l = l - Math.floor((1461 * i) / 4) + 31;
  const j = Math.floor((80 * l) / 2447);
  const d = l - Math.floor((2447 * j) / 80);
  l = Math.floor(j / 11);
  const m = j + 2 - 12 * l;
  const y = 100 * (n - 49) + i + l;
  return new Date(Date.UTC(y, m - 1, d));
}

function parseEthiopian(raw: string, postedAt: Date): Date | null {
  for (const [month, names] of ETHIOPIAN_MONTHS) {
    for (const name of names) {
      const m = raw.match(new RegExp(`${name}\\s*(\\d{1,2})(?:\\s*(?:ቀን)?\\s*,?\\s*(\\d{4}))?`, 'u'));
      if (!m) continue;
      const day = Number(m[1]);
      const year = m[2] ? Number(m[2]) : null;
      if (!year || day < 1 || day > (month === 13 ? 6 : 30)) return null;
      const date = ethiopianToGregorian(year, month, day);
      const y = postedAt.getUTCFullYear();
      return date.getUTCFullYear() >= y - 1 && date.getUTCFullYear() <= y + 2 ? date : null;
    }
  }
  return null;
}

const monthIndex = (word: string) => MONTHS.indexOf(word.slice(0, 3).toLowerCase());

function make(year: number, month: number, day: number, postedAt: Date): Date | null {
  const y = postedAt.getUTCFullYear();
  if (year < y - 1 || year > y + 2 || month < 0 || month > 11 || day < 1 || day > 31) return null;
  const d = new Date(Date.UTC(year, month, day));
  return d.getUTCMonth() === month ? d : null;
}

export function parseDeadline(text: string, postedAt: Date): DeadlineResult {
  const raw = text.trim();
  const none = (over: Partial<DeadlineResult> = {}): DeadlineResult => ({ date: null, ambiguous: false, calendar: null, raw, ...over });
  if (ETHIOPIAN_MONTHS.some(([, names]) => names.some((n) => raw.includes(n))) || /ዓ\.?\s?ም/.test(raw)) {
    const date = parseEthiopian(raw, postedAt);
    return date ? { date, ambiguous: false, calendar: 'ethiopian', raw } : none({ calendar: 'ethiopian' });
  }
  const ok = (date: Date | null): DeadlineResult => (date ? { date, ambiguous: false, calendar: 'gregorian', raw } : none());

  let m = raw.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return ok(make(+m[1]!, +m[2]! - 1, +m[3]!, postedAt));

  // "November 30th, 2026", "Nov 3, 2026", "November, 28/2026"
  m = raw.match(/([A-Za-z]{3,9})\.?,?\s*(\d{1,2})(?:st|nd|rd|th)?\s*[,/]?\s*(\d{4})/);
  if (m && monthIndex(m[1]!) >= 0) return ok(make(+m[3]!, monthIndex(m[1]!), +m[2]!, postedAt));

  // "30 November 2026"
  m = raw.match(/(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9}),?\s+(\d{4})/);
  if (m && monthIndex(m[2]!) >= 0) return ok(make(+m[3]!, monthIndex(m[2]!), +m[1]!, postedAt));

  // "28/11/2026", "08-25-2026", "13-08-2026": only when the numbers decide which is the day.
  m = raw.match(/(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/);
  if (m) {
    const [a, b, y] = [+m[1]!, +m[2]!, +m[3]!];
    if (a > 12 && b <= 12) return ok(make(y, b - 1, a, postedAt));
    if (b > 12 && a <= 12) return ok(make(y, a - 1, b, postedAt));
    if (a === b) return ok(make(y, a - 1, b, postedAt));
    return none({ ambiguous: true, calendar: 'gregorian' });
  }
  return none();
}
