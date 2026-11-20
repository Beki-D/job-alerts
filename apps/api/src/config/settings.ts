/** Every setting the app reads, typed, from the environment. Defaults are documented in .env.example. */
export interface Settings {
  databaseUrl: string;
  apiPort: number;
  webOrigin: string;
  geminiApiKey: string;
  geminiModel: string;
  ollamaUrl: string;
  ollamaModel: string;
  aiDailyCap: number;
  collectCron: string;
  timezone: string;
  digestTime: string;
  digestMinScore: number;
  digestMaxItems: number;
  backfillDays: number;
  catchUpDays: number;
  telegramBotToken: string;
  /** Off in tests and one-off scripts: no cron, no startup run, no bot polling. */
  scheduleEnabled: boolean;
}

const num = (v: string | undefined, d: number) => (v === undefined || v === '' ? d : Number(v));

export function loadSettings(env: NodeJS.ProcessEnv = process.env): Settings {
  return {
    databaseUrl: env.DATABASE_URL ?? '',
    apiPort: num(env.API_PORT, 4900),
    webOrigin: env.WEB_ORIGIN ?? 'http://localhost:4901',
    geminiApiKey: env.GEMINI_API_KEY ?? '',
    geminiModel: env.GEMINI_MODEL || 'gemini-3.8-flash',
    ollamaUrl: env.OLLAMA_URL || 'http://localhost:11434',
    ollamaModel: env.OLLAMA_MODEL || 'qwen2.5-coder:7b',
    aiDailyCap: num(env.AI_DAILY_CAP, 400),
    collectCron: env.COLLECT_CRON || '0 */3 * * *',
    timezone: env.TIMEZONE || 'Africa/Addis_Ababa',
    digestTime: env.DIGEST_TIME || '08:00',
    digestMinScore: num(env.DIGEST_MIN_SCORE, 70),
    digestMaxItems: num(env.DIGEST_MAX_ITEMS, 10),
    backfillDays: num(env.BACKFILL_DAYS, 3),
    catchUpDays: num(env.CATCH_UP_DAYS, 7),
    telegramBotToken: env.TELEGRAM_BOT_TOKEN ?? '',
    scheduleEnabled: (env.SCHEDULE_ENABLED ?? 'true') !== 'false',
  };
}
