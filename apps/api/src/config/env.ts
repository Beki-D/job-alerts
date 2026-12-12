/** Loads .env (the repo root's, then the api's own) before anything reads the environment. */
import { config } from 'dotenv';
import { mkdirSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';

config({ path: join(__dirname, '..', '..', '.env'), quiet: true });
config({ path: join(__dirname, '..', '..', '..', '..', '.env'), quiet: true });

/** The api package folder (apps/api), from both src/config and dist/config. */
export const API_ROOT = join(__dirname, '..', '..');

/**
 * SQLite: default to apps/api/data/job-alerts.db, make relative `file:` paths absolute (relative to
 * apps/api, so the app, the Prisma CLI and tests agree on one file), and create the folder.
 */
export function normalizeDatabaseUrl(url: string | undefined): string {
  const value = url || 'file:./data/job-alerts.db';
  if (!value.startsWith('file:')) return value;
  const path = value.slice('file:'.length);
  const absolute = isAbsolute(path) ? path : join(API_ROOT, path);
  mkdirSync(dirname(absolute), { recursive: true });
  return `file:${absolute.replace(/\\/g, '/')}`;
}

process.env.DATABASE_URL = normalizeDatabaseUrl(process.env.DATABASE_URL);
