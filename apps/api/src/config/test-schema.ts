import { join } from 'node:path';
import { API_ROOT } from './env';

/** Tests use their own SQLite file next to the app's, recreated once per run. */
export const TEST_DB_PATH = join(API_ROOT, 'data', 'test.db').replace(/\\/g, '/');
export const TEST_DATABASE_URL = `file:${TEST_DB_PATH}`;
