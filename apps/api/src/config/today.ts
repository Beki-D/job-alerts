import { loadSettings } from './settings';

/**
 * Today's date in the configured TIMEZONE, as UTC midnight (the way job deadlines and follow-ups are stored).
 * Use this for every "is this job still open / is this follow-up due" check so all features agree on the day.
 */
export function localToday(timezone = loadSettings().timezone, now = new Date()): Date {
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  return new Date(`${date}T00:00:00Z`);
}
