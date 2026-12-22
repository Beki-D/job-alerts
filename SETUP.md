# Setup guide

This guide gets Job Alerts running on your own computer, with a cloud model (Gemini), a local
model (Ollama), or both. It also shows how to check every part. Everything runs locally. The
app has no login, so only your own computer can reach it.

- [1. Requirements](#1-requirements)
- [2. Install](#2-install)
- [3. Settings (.env)](#3-settings-env)
- [4. Database](#4-database)
- [5. Run the app](#5-run-the-app)
- [6. AI models](#6-ai-models)
- [7. Run with a local model (Ollama)](#7-run-with-a-local-model-ollama)
- [8. First use in the app](#8-first-use-in-the-app)
- [9. Telegram digest bot (optional)](#9-telegram-digest-bot-optional)
- [10. Quick Apply browser extension (optional)](#10-quick-apply-browser-extension-optional)
- [11. Tests and checks](#11-tests-and-checks)
- [12. Run with Docker instead](#12-run-with-docker-instead)
- [13. Troubleshooting](#13-troubleshooting)

---

## 1. Requirements

| Tool | Version | Notes |
| --- | --- | --- |
| Node.js | 22 or newer | `node -v` |
| pnpm | 10.11 (`corepack enable` installs the version pinned in `package.json`) | `pnpm -v` |
| Git | any | |
| Ollama | latest | Optional. Needed for a local model, see [section 7](#7-run-with-a-local-model-ollama) |
| Docker | optional | Only if you prefer containers, see [section 12](#12-run-with-docker-instead) |

You don't need a database server. The data is stored in one SQLite file,
`apps/api/data/job-alerts.db`.

## 2. Install

```bash
git clone https://github.com/Beki-D/job-alerts.git
cd job-alerts
corepack enable          # once per machine; provides pnpm
pnpm install
```

`pnpm install` also builds `better-sqlite3`, Prisma and esbuild. These packages are listed in
`pnpm-workspace.yaml` under `onlyBuiltDependencies`. If install fails on `better-sqlite3` on
Windows, use Node 22 LTS (a prebuilt binary exists for it) or install the "Desktop development
with C++" workload from Visual Studio Build Tools, then run `pnpm install` again.

## 3. Settings (.env)

```bash
cp .env.example .env
```

Every setting is explained in `.env.example`. The ones that matter first:

| Setting | Default | What it does |
| --- | --- | --- |
| `DATABASE_URL` | `file:./data/job-alerts.db` | SQLite file; relative paths are relative to `apps/api` |
| `API_PORT` / `WEB_ORIGIN` | `4900` / `http://localhost:4901` | API port and the web address allowed to call it |
| `AI_CHAIN` | `gemini,ollama` | Providers tried in order; one without a key or model is skipped |
| `GEMINI_API_KEY` | empty | Free key from Google AI Studio |
| `OLLAMA_URL` / `OLLAMA_MODEL` | `http://localhost:11434` / `qwen2.5-coder:7b` | Local model |
| `SCHEDULE_ENABLED` | `true` | `false` turns off the 3-hourly collection, the start-up run and the bot |

Never commit `.env`. It is already listed in `.gitignore`.

## 4. Database

Create the database and load the starting channels and the default criteria set:

```bash
pnpm --filter api exec prisma migrate deploy   # creates apps/api/data/job-alerts.db
pnpm --filter api seed                         # safe to run again
```

## 5. Run the app

Use two terminals:

```bash
# terminal 1: API on http://localhost:4900
pnpm dev:api

# terminal 2: web app on http://localhost:4901
pnpm dev:web
```

Open http://localhost:4901.

Check that the API is up:

```bash
curl http://localhost:4900/api/health
# {"status":"ok","db":"ok"}
```

To try things without the app fetching channels on start-up, start the API with
`SCHEDULE_ENABLED=false pnpm dev:api`. Use **Check now** in the sidebar when you want a run.

## 6. AI models

The app works without any AI model. Label rules read most posts, and hard rules hide jobs that
clearly don't fit. Posts the rules can't read, scores with reasons, drafts and Chat need a
model.

Each AI task runs through `AI_CHAIN`. If a provider fails, is over its daily cap or isn't
configured, the next one is tried.

| Provider | Cost | Settings |
| --- | --- | --- |
| `gemini` | Free tier (15 requests/min per model) | `GEMINI_API_KEY`, `GEMINI_MODEL` (comma-separated fallbacks), `GEMINI_RPM`, `AI_DAILY_CAP` |
| `ollama` | Free, local, private | `OLLAMA_URL`, `OLLAMA_MODEL` |
| `openai` | Paid; also any OpenAI-compatible API (OpenRouter, Groq, LM Studio) | `OPENAI_API_KEY`, `OPENAI_MODEL`, `OPENAI_BASE_URL` |
| `anthropic` | Paid | `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`, `ANTHROPIC_EFFORT` |

Tasks: `extract` (read a post), `score` (rank jobs), `draft` (application drafts), `chat`.
Each task can use its own chain, and each provider can have a daily cap:

```bash
AI_CHAIN=gemini,ollama
AI_CHAIN_CHAT=ollama            # chat only on the local model
AI_CHAIN_SCORE=gemini,ollama
AI_CAP_OPENAI=200
```

The API log shows which provider answered and any failures, for example
`[ai] gemini failed score (attempt 1): HTTP 429`.

## 7. Run with a local model (Ollama)

A local model is free and private, and has no daily limit. It is slower than Gemini, especially
without a GPU.

### 7.1 Install Ollama

- **Windows:** download the installer from https://ollama.com/download, or run
  `winget install Ollama.Ollama`. Ollama then runs in the background (tray icon).
- **macOS:** `brew install ollama`, or use the app from ollama.com.
- **Linux:** `curl -fsSL https://ollama.com/install.sh | sh`

Check that it is running:

```bash
ollama --version
curl http://localhost:11434/api/tags      # lists installed models (empty at first)
```

If nothing answers, start it with `ollama serve`, or open the Ollama app.

### 7.2 Pick and pull a model

Job Alerts asks the model for structured JSON and passes a JSON schema through Ollama's `format`
option, so pick a model that follows instructions well. Choose by the memory you have:

| Your machine | Model | Download | Command |
| --- | --- | --- | --- |
| 8 GB RAM, no GPU | `qwen2.5:3b` | ~2 GB | `ollama pull qwen2.5:3b` |
| 16 GB RAM, or a GPU with 6–8 GB | `qwen2.5:7b` (recommended) | ~4.7 GB | `ollama pull qwen2.5:7b` |
| 32 GB RAM, or a GPU with 12 GB or more | `qwen2.5:14b` | ~9 GB | `ollama pull qwen2.5:14b` |

The `.env.example` default, `qwen2.5-coder:7b`, also works. The plain `qwen2.5` models are
better with job-post text and Amharic. Models are stored in `~/.ollama/models`. Remove one with
`ollama rm <model>`.

Check that the model answers in JSON before using it in the app:

```bash
curl http://localhost:11434/api/chat -d '{
  "model": "qwen2.5:7b",
  "stream": false,
  "format": "json",
  "messages": [{"role": "user", "content": "Return {\"ok\": true} as JSON."}]
}'
```

The reply's `message.content` should be `{"ok": true}` or close to it. The first call loads the
model into memory and can take a minute.

### 7.3 Point Job Alerts at it

In `.env`:

```bash
OLLAMA_URL=http://localhost:11434
OLLAMA_MODEL=qwen2.5:7b

# Local model only (no cloud calls at all):
AI_CHAIN=ollama
# ...or Gemini first, local as fallback (the default):
# AI_CHAIN=gemini,ollama
```

Restart the API (`pnpm dev:api`). Settings are read at start-up.

### 7.4 Test the app on the local model

Use `AI_CHAIN=ollama` and an empty `GEMINI_API_KEY`, so a passing test can only come from
the local model.

1. **Chat:** open **Chat** and ask "What kinds of jobs am I looking for?". You get an answer,
   and the API log has no `[ai] ollama failed` lines.
2. **Reading posts:** press **Check now** in the sidebar. When the run is done, the
   "waiting for AI" count under **Sources → Activity** goes down. Posts that the label rules
   couldn't read were read by the model.
3. **Scoring:** **Jobs** shows scores with reasons ("what fits", "concerns"). Jobs that only
   the hard rules decided don't need AI.
4. **Drafts:** open a job, choose **Draft**, and check that **Applications** gets a draft.
   Fill in **Profile** first, so the draft has your details.

Watch the API terminal while you test. Each failed call is logged with the provider name and the
reason.

**Docker + Ollama:** Ollama runs on the host. `docker-compose.yml` already points the API
container at `http://host.docker.internal:11434`. On Linux, set
`OLLAMA_URL_FROM_DOCKER=http://172.17.0.1:11434` in `.env` and start Ollama with
`OLLAMA_HOST=0.0.0.0 ollama serve`.

### 7.5 Local model performance

- Each request may take up to 180 seconds before it counts as failed. Without a GPU, a 7B
  model takes about 10–60 s per call. If calls time out, use a smaller model (`qwen2.5:3b`).
- Close other heavy apps. A 7B model needs about 5–6 GB of free RAM.
- If replies are often "The model did not return JSON", use a larger model, or keep Gemini first
  in the chain and Ollama as the fallback.

## 8. First use in the app

1. **Profile:** add your contact details and a short description of yourself, and upload your
   CV (PDF). Drafts, scores and Quick Apply use this information.
2. **Sources → Criteria sets:** describe what you're looking for in the Default set, add filters
   (title keywords, location, remote), press **Preview on this set's jobs**, then save.
3. **Sources:** add Telegram channels (only public ones, read from `https://t.me/s/<channel>`) or
   job websites (the page that lists the newest jobs). Press **Test** before saving.
4. Press **Check now**. Matches appear on **Dashboard** and **Jobs**.

## 9. Telegram digest bot (optional)

1. In Telegram, message `@BotFather`, send `/newbot`, and copy the token.
2. In the app, go to **Settings → Telegram bot**, paste the token and press **Connect bot**.
   Putting `TELEGRAM_BOT_TOKEN` in `.env` also works. A token entered in the app takes priority.
3. Send your bot the `/start <code>` message shown on the page.
4. Every morning at `DIGEST_TIME`, the bot sends new matches that score at least
   `DIGEST_MIN_SCORE`.

The bot only runs when `SCHEDULE_ENABLED=true`.

## 10. Quick Apply browser extension (optional)

1. In Chrome, Edge or Opera, open the extensions page (`chrome://extensions`,
   `edge://extensions` or `opera://extensions`) and turn on **Developer mode**.
2. Choose **Load unpacked** and select the `browser-extension/quick-apply` folder.
3. Keep the web app open at http://localhost:4901. It detects the extension.
4. Open a job, choose **Prepare application**, and follow the companion beside the form. You
   always press the employer's final **Submit** yourself.

After pulling new code, press **Reload** on the extension card. See the README section
"Quick Apply in the browser" for details.

## 11. Tests and checks

```bash
pnpm test          # API (vitest, uses apps/api/data/test.db) + web tests
pnpm typecheck
pnpm build         # optional production build
```

The tests use mocked AI providers. They don't need Gemini, Ollama or the internet. Don't run
two API test runs at the same time, because they share the same test database file.

Before you open a pull request, `pnpm test` and `pnpm typecheck` must pass (see
**Contributing** in the README).

## 12. Run with Docker instead

```bash
cp .env.example .env      # then edit it
docker compose up -d --build
```

- Web: http://localhost:4901, API: http://localhost:4900 (both bound to 127.0.0.1 only).
- Migrations and the seed run automatically when the container starts.
- The data lives in the `app-data` volume. `docker compose down -v` deletes it.

## 13. Troubleshooting

| Symptom | Fix |
| --- | --- |
| `curl /api/health` gives `"db":"down"` | Run `pnpm --filter api exec prisma migrate deploy` and check `DATABASE_URL` |
| Many posts are "waiting for AI" | No provider is available. Check the key or that Ollama is running, the daily cap and the API log |
| `Ollama unreachable` in the log | Ollama isn't running, or `OLLAMA_URL` is wrong. Check with `curl http://localhost:11434/api/tags` |
| `Ollama HTTP 404` | The model isn't pulled. Run `ollama pull <OLLAMA_MODEL>` (the name must match exactly) |
| Ollama calls time out | Use a smaller model, or free up RAM |
| `gemini failed ... HTTP 429` / `503` | Free-tier limit or overload. It retries the next `GEMINI_MODEL`, then the next provider |
| A website finds no jobs | Set **Job links contain** (for example `/job/`) and press **Test**. Sites that build their job list only with JavaScript, or whose robots.txt forbids reading, can't be read |
| A channel shows a "Last check" error | The channel is private or Telegram didn't answer. Only public channels can be read |
| No digest arrives | Check that the bot is connected, the chat is linked, `SCHEDULE_ENABLED=true`, and that some matches score at least `DIGEST_MIN_SCORE` |
| Web app shows network errors | The API isn't running on port 4900. The web dev server forwards `/api` to it |
