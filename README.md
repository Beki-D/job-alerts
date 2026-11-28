# Job alerts

Reads public Telegram job channels, turns their posts into job records, and ranks the jobs against
what you are looking for, with the reasons for every score. Runs on your own computer and costs
nothing: no paid services, no Telegram login.

## What it does

```mermaid
flowchart LR
  CH[Public channels<br/>t.me/s/...] --> C[Collect every 3 h]
  C --> X[Read posts<br/>rules first, AI when needed]
  X --> J[(Jobs, merged across channels)]
  J --> M[Score against your criteria<br/>hard rules, then AI with reasons]
  M --> W[Web page: matches]
  M --> T[Daily Telegram digest]
```

- **Collect:** the public web preview of each channel (`https://t.me/s/<channel>`), every 3 hours
  while the app runs, on start (catching up up to 7 days), and when you press **Check channels
  now**. Nothing is posted anywhere.
- **Read posts:** label patterns for each channel first (free). Posts the rules cannot read
  (Amharic, several positions, unclear dates) go to the AI. Ethiopian-calendar dates are converted
  exactly. When a post is cut short it opens that job's own page, if the site allows it.
- **Score:** your hard rules hide what clearly does not fit, without AI. The rest is scored 0–100
  against your own description, with what fits, what concerns you and what the post does not say.
- **Digest:** every morning, new matches scoring 70 or more, sent by your own Telegram bot.

Starting channels: Afriwork (`freelance_ethio`), Geez Jobs (`geezjobs_ethiopia`), Effoy Jobs
(`effoyjobs`), Maroset (`Maroset`). Add or switch off channels under **Channels**.

## Setup

You need Docker. Optional: [Ollama](https://ollama.com) for a local AI model.

1. Copy the settings: `cp .env.example .env`
2. **AI (free).** Either or both:
   - Gemini: create a free API key in Google AI Studio and put it in `GEMINI_API_KEY`. Free-tier
     inputs may be used by Google to improve its models; job posts are public, but your criteria
     description is sent too.
   - Local model: install Ollama and pull a model, for example `ollama pull qwen2.5:7b`, then set
     `OLLAMA_MODEL`. Slower, private, no limits. It is used automatically when Gemini is not set
     up or has reached `AI_DAILY_CAP` calls today.
3. **Telegram digest (optional).** In Telegram, message `@BotFather`, send `/newbot`, and put the
   token in `TELEGRAM_BOT_TOKEN`.
4. Start: `docker compose up -d --build`
5. Open http://localhost:4901
   - **Criteria:** describe what you are looking for, add any hard rules, press **Preview on
     recent jobs** to see the effect, then **Save criteria**.
   - **Channels:** send the `/start <code>` shown there to your bot to receive the daily digest.

Everything is reachable only from your own computer (ports bound to 127.0.0.1); there is no login.

## Development

```bash
pnpm install
pnpm db:up                              # Postgres on 127.0.0.1:5448
pnpm --filter api prisma:migrate
pnpm --filter api seed
SCHEDULE_ENABLED=false pnpm dev:api     # API on 4900 without the schedule
pnpm dev:web                            # web on 4901
pnpm test                               # API tests run in schema job_alerts_test
pnpm typecheck
```

`SCHEDULE_ENABLED=false` switches off the schedule, the start-up run and the bot.

## Settings

All in `.env` (see `.env.example`): AI keys and models, `AI_DAILY_CAP`, `COLLECT_CRON`,
`TIMEZONE`, `DIGEST_TIME`, `DIGEST_MIN_SCORE`, `DIGEST_MAX_ITEMS`, `BACKFILL_DAYS`,
`CATCH_UP_DAYS`, `TELEGRAM_BOT_TOKEN`.

## Troubleshooting

- **A channel shows "Last check failed":** Telegram did not answer or the channel is private.
  Private channels and groups are not supported.
- **Many posts under Activity → "waiting for AI":** no AI is available (no Gemini key, Ollama not
  running, or the daily cap is reached). They are read on the next run.
- **No digest:** check that the bot token is set, the chat is linked under Channels, and that
  there were new matches scoring at least `DIGEST_MIN_SCORE`.

## Contributing

`main` is protected — no one can push to it directly. All changes go through a pull request.

1. **Fork** the repo (or create a branch from `main` if you're a collaborator).
2. **Create a feature branch** from `main`:
   ```bash
   git checkout main
   git pull origin main
   git checkout -b feat/your-feature-name
   # or fix/, chore/, docs/
   ```
3. **Make your changes**, then run the checks:
   ```bash
   pnpm test
   pnpm typecheck
   ```
4. **Commit** with a conventional message prefix (`feat:`, `fix:`, `chore:`, `docs:`, `test:`).
5. **Push** your branch and open a pull request against `main`.
6. A reviewer must **approve** the PR before it can be merged (at least 1 approving review required).

Branch naming examples: `feat/telegram-digest`, `fix/date-parsing`, `docs/readme-setup`,
`chore/deps`.

Please keep PRs small and focused, and include a short description of what changed and why.
