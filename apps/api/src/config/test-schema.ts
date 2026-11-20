export const TEST_SCHEMA = 'job_alerts_test';

export function toTestSchemaUrl(url: string): string {
  const u = new URL(url);
  u.searchParams.set('schema', TEST_SCHEMA);
  return u.toString();
}
