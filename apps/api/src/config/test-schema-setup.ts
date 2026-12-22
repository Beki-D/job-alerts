/** Vitest uses a disposable SQLite database with the checked-in migrations. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { API_ROOT } from './env';
import { TEST_DATABASE_URL, TEST_DB_PATH } from './test-schema';

export async function setup(): Promise<void> {
  for (const suffix of ['', '-journal', '-wal', '-shm']) rmSync(`${TEST_DB_PATH}${suffix}`, { force: true });
  mkdirSync(dirname(TEST_DB_PATH), { recursive: true });
  // The Windows Prisma migration engine can fail to initialize a missing SQLite file.
  new DatabaseSync(TEST_DB_PATH).close();
  execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
    cwd: API_ROOT,
    env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
    stdio: 'pipe',
    shell: process.platform === 'win32',
  });
}
