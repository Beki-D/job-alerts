import { describe, expect, it } from 'vitest';
import { localToday } from './today';

describe('localToday', () => {
  it('uses the configured time zone, not UTC', () => {
    const now = new Date('2026-12-21T22:30:00Z'); // 01:30 on the 22nd in Addis Ababa
    expect(localToday('Africa/Addis_Ababa', now).toISOString()).toBe('2026-12-22T00:00:00.000Z');
    expect(localToday('UTC', now).toISOString()).toBe('2026-12-21T00:00:00.000Z');
  });
});
