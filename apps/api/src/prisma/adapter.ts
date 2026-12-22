import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';

/**
 * The database driver. This is the only database-specific code outside the schema: to move to
 * Postgres, return `new PrismaPg({ connectionString })` from @prisma/adapter-pg here instead.
 */
export function buildAdapter(databaseUrl: string): PrismaBetterSqlite3 {
  return new PrismaBetterSqlite3({ url: databaseUrl.replace(/^file:/, '') });
}
