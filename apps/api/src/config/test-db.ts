/** vitest setupFiles: point DATABASE_URL at the test database before anything reads it. */
import './env';
import { TEST_DATABASE_URL } from './test-schema';

process.env.DATABASE_URL = TEST_DATABASE_URL;
process.env.SCHEDULE_ENABLED = 'false';
process.env.TELEGRAM_BOT_TOKEN = '';
