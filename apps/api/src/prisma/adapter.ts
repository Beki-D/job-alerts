import { PrismaPg } from '@prisma/adapter-pg';

/**
 * Honour `?schema=` for Prisma queries and raw SQL alike: pg ignores the parameter, and the
 * adapter's schema option only qualifies Prisma's own queries, so search_path is set too.
 */
export function buildAdapter(connectionString: string): PrismaPg {
  const schema = new URL(connectionString).searchParams.get('schema') ?? undefined;
  const pool = schema ? { connectionString, options: `-c search_path="${schema}"` } : { connectionString };
  return new PrismaPg(pool, schema ? { schema } : undefined);
}
