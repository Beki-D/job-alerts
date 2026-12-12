/** Every setting the app reads, typed, from the environment. Defaults are documented in .env.example. */
export interface Settings {
  databaseUrl: string;
  apiPort: number;
  webOrigin: string;
  geminiApiKey: string;
  geminiModel: string;
  /** Requests per minute per Gemini model (free tier: 15). 0 turns pacing off. */
  geminiRpm: number;
  ollamaUrl: string;
  ollamaModel: string;
  aiDailyCap: number;
  openaiApiKey: string;
  openaiModel: string;
  openaiBaseUrl: string;
  anthropicApiKey: string;
  anthropicModel: string;
  /** Claude effort level; empty for models without effort support. */
  anthropicEffort: string;
  /** Providers tried in order, for every task without its own chain. */
  aiChain: string[];
  /** Per-task chains (AI_CHAIN_EXTRACT, AI_CHAIN_SCORE, ...). */
  aiTaskChains: Record<string, string[]>;
  /** Daily call caps per provider (AI_CAP_<PROVIDER>); Gemini falls back to AI_DAILY_CAP. */
  aiCaps: Record<string, number>;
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

const list = (v: string | undefined) => (v ?? '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);

/** AI_<PREFIX>_<NAME>=value pairs from the environment, keyed by lower-case name. */
function prefixed(env: NodeJS.ProcessEnv, prefix: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (k.startsWith(prefix) && k.length > prefix.length && v !== undefined && v !== '') out[k.slice(prefix.length).toLowerCase()] = v;
  }
  return out;
}

const num = (v: string | undefined, d: number) => (v === undefined || v === '' ? d : Number(v));

export function loadSettings(env: NodeJS.ProcessEnv = process.env): Settings {
  const aiDailyCap = num(env.AI_DAILY_CAP, 400);
  const caps = Object.fromEntries(Object.entries(prefixed(env, 'AI_CAP_')).map(([k, v]) => [k, Number(v)]));
  return {
    databaseUrl: env.DATABASE_URL ?? '',
    apiPort: num(env.API_PORT, 4900),
    webOrigin: env.WEB_ORIGIN ?? 'http://localhost:4901',
    geminiApiKey: env.GEMINI_API_KEY ?? '',
    geminiModel: env.GEMINI_MODEL || 'gemini-3.8-flash,gemini-2.5-flash,gemini-3.5-flash-lite',
    geminiRpm: num(env.GEMINI_RPM, 14),
    ollamaUrl: env.OLLAMA_URL || 'http://localhost:11434',
    ollamaModel: env.OLLAMA_MODEL || 'qwen2.5-coder:7b',
    aiDailyCap,
    openaiApiKey: env.OPENAI_API_KEY ?? '',
    openaiModel: env.OPENAI_MODEL ?? '',
    openaiBaseUrl: env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
    anthropicApiKey: env.ANTHROPIC_API_KEY ?? '',
    anthropicModel: env.ANTHROPIC_MODEL || 'claude-opus-5-5',
    anthropicEffort: env.ANTHROPIC_EFFORT ?? 'low',
    aiChain: list(env.AI_CHAIN).length ? list(env.AI_CHAIN) : ['gemini', 'ollama'],
    aiTaskChains: Object.fromEntries(Object.entries(prefixed(env, 'AI_CHAIN_')).map(([k, v]) => [k, list(v)])),
    aiCaps: { gemini: aiDailyCap, ...caps },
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
