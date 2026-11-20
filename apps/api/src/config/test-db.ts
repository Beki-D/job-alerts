/** vitest setupFiles: point DATABASE_URL at the test schema before anything reads it. */
import './env';
import { toTestSchemaUrl } from './test-schema';

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set; copy .env.example to .env and run `pnpm db:up`.');
process.env.DATABASE_URL = toTestSchemaUrl(process.env.DATABASE_URL);
process.env.SCHEDULE_ENABLED = 'false';
process.env.TELEGRAM_BOT_TOKEN = '';
