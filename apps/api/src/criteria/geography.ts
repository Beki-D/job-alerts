// Ported from job-hunt-claude (src/discovery/criteria/geography.ts).
/** Conservative country evidence from the location field, without network geocoding. */
const countries = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const phrase = (value: string, text: string) => new RegExp(`(^|[^\\p{L}\\p{N}])${escape(value)}($|[^\\p{L}\\p{N}])`, 'iu').test(text);
const names = new Map<string, string>();
for (let a = 65; a <= 90; a++) for (let b = 65; b <= 90; b++) {
  const code = String.fromCharCode(a, b), name = countries.of(code);
  if (name) names.set(code, name);
}

export interface CountryRemotePolicy { countryCode: string; localLocations?: string[] }

/** An unfamiliar city is unknown, never assumed foreign merely because it is not allowlisted. */
export function countryScope(location: string | null, policy: CountryRemotePolicy): 'local' | 'foreign' | 'unknown' {
  if (!location?.trim()) return 'unknown';
  const home = countries.of(policy.countryCode);
  if ((home && phrase(home, location)) || policy.localLocations?.some(name => phrase(name, location))) return 'local';
  const aliases: Record<string, string> = { UK: 'GB', USA: 'US', UAE: 'AE' };
  // Country codes need their own location segment, avoiding English words such as "in" or "us".
  const segments = location.split(/[,/()]/).map(value => value.trim());
  for (const segment of segments) {
    if (!/^[A-Z]{2,3}$/.test(segment)) continue;
    const code = aliases[segment] ?? segment;
    if (code === policy.countryCode) return 'local';
  }
  for (const [code, name] of names) if (code !== policy.countryCode && phrase(name, location)) return 'foreign';
  for (const segment of segments) {
    const code = aliases[segment] ?? segment;
    if (/^[A-Z]{2,3}$/.test(segment) && names.has(code) && code !== policy.countryCode) return 'foreign';
  }
  return 'unknown';
}

export function isNonRemote(arrangement: string | null) {
  return !!arrangement && /\bhybrid\b|\bon[\s-]?site\b|\boffice[\s-]?based\b|\bin[\s-]?person\b|\b(?:not|non|no)[\s-]+remote\b/i.test(arrangement);
}
