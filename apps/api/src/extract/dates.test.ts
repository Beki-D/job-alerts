import { describe, expect, it } from 'vitest';
import { parseDeadline } from './dates';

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

  it('dates.ethiopian: recognises an Ethiopian-calendar date and leaves it to AI', () => {
    expect(parseDeadline('ህዳር 17 2019 ዓ.ም', POSTED)).toMatchObject({ date: null, calendar: 'ethiopian' });
  });

  it('rejects an implausible year', () => {
    expect(parseDeadline('November 30, 2031', POSTED).date).toBeNull();
  });

  it('returns nothing for text without a date', () => {
    expect(parseDeadline('Open until filled', POSTED)).toMatchObject({ date: null, ambiguous: false, calendar: null });
  });
});
