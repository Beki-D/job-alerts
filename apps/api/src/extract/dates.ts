/** Deadlines as written in Ethiopian job posts. Never guesses: ambiguous or Ethiopian-calendar dates are left to AI. */
export interface DeadlineResult {
  date: Date | null;
  ambiguous: boolean;
  calendar: 'gregorian' | 'ethiopian' | null;
  raw: string;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const ETHIOPIAN_MONTHS = ['መስከረም', 'ጥቅምት', 'ኅዳር', 'ህዳር', 'ታኅሣሥ', 'ታህሳስ', 'ጥር', 'የካቲት', 'መጋቢት', 'ሚያዝያ', 'ግንቦት', 'ሰኔ', 'ሐምሌ', 'ሃምሌ', 'ነሐሴ', 'ጳጉሜ'];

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
  if (ETHIOPIAN_MONTHS.some((m) => raw.includes(m)) || /ዓ\.?\s?ም/.test(raw)) return none({ calendar: 'ethiopian' });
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
