import { describe, expect, it } from 'vitest';
import { ethiopianToGregorian, parseDeadline } from './dates';

const POSTED = new Date('2026-11-20T08:00:00Z');
const iso = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;

describe('parseDeadline', () => {
  it.each([
    ['November 30th, 2026', '2026-11-30'],
    ['November 29, 2026', '2026-11-29'],
    ['November, 28/2026 (8 days left!)', '2026-11-28'],
    ['Nov 3, 2026', '2026-11-03'],
    ['30 November 2026', '2026-11-30'],
    ['28/11/2026', '2026-11-28'],
    ['08-25-2026', '2026-08-25'],
    ['13-08-2026', '2026-08-13'],
    ['2026-12-01', '2026-12-01'],
  ])('reads %s', (text, expected) => {
    const r = parseDeadline(text, POSTED);
    expect(iso(r.date)).toBe(expected);
    expect(r).toMatchObject({ ambiguous: false, calendar: 'gregorian' });
  });

  it('dates.ambiguous: never guesses day and month when both could be either', () => {
    expect(parseDeadline('08-05-2026', POSTED)).toMatchObject({ date: null, ambiguous: true });
  });

  it('dates.ethiopian: converts an Ethiopian-calendar date exactly', () => {
    const r = parseDeadline('እስከ ህዳር 17 2019 ዓ.ም', POSTED);
    expect(r).toMatchObject({ calendar: 'ethiopian', ambiguous: false });
    expect(iso(r.date)).toBe('2026-11-26');
  });

  it.each([
    ['መስከረም 1 2019', '2026-09-11'],
    ['ጥር 1 2019', '2027-01-09'],
    ['ጳጉሜ 5 2018', '2026-09-10'],
  ])('converts %s', (text, expected) => {
    expect(iso(parseDeadline(text, POSTED).date)).toBe(expected);
  });

  it('converts across a Gregorian leap year (Meskerem 1, 2016 is 12 September 2023)', () => {
    expect(iso(ethiopianToGregorian(2016, 1, 1))).toBe('2023-09-12');
  });

  it('leaves an Ethiopian date without a year to AI', () => {
    expect(parseDeadline('ህዳር 17', POSTED)).toMatchObject({ date: null, calendar: 'ethiopian' });
  });

  it('rejects an implausible year', () => {
    expect(parseDeadline('November 30, 2031', POSTED).date).toBeNull();
  });

  it('returns nothing for text without a date', () => {
    expect(parseDeadline('Open until filled', POSTED)).toMatchObject({ date: null, ambiguous: false, calendar: null });
  });
});
