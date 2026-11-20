/** Loads .env (the repo root's, then the api's own) before anything reads the environment. */
import { config } from 'dotenv';
import { join } from 'node:path';

config({ path: join(__dirname, '..', '..', '.env'), quiet: true });
config({ path: join(__dirname, '..', '..', '..', '..', '.env'), quiet: true });
