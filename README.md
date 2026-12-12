# Job alerts

Reads public Telegram job channels and job websites, turns their posts into job records, and ranks
the jobs against what you are looking for, with the reasons for every score. Runs on your own
computer and costs nothing: no paid services, no Telegram login.

## What it does

```mermaid
flowchart LR
  CH[Public channels<br/>t.me/s/...] --> C[Collect every 3 h]
  WS[Job websites<br/>listing page → job pages] --> C
  C --> X[Read posts<br/>rules first, AI when needed]
  X --> J[(Jobs, merged across channels)]
  J --> M[Score with the criteria set of the job's source<br/>hard rules, then AI with reasons]
  M --> W[Web page: matches]
  M --> T[Daily Telegram digest]
```

- **Collect:** the public web preview of each channel (`https://t.me/s/<channel>`), every 3 hours
  while the app runs, on start (catching up up to 7 days), and when you press **Check channels
  now**. Nothing is posted anywhere.
- **Websites:** give the page that lists a job board's newest jobs. The app finds the links to
  single jobs (from the page's job data, the most common job-link shape, or a "Job links contain"
  pattern you set), then reads up to 25 new job pages per site per run. It respects robots.txt and
  waits a few seconds between requests to a site. Job pages with schema.org `JobPosting` data are
  read without AI; others use the same label rules as channel posts, then AI.
- **Read posts:** label patterns first (free). Posts the rules cannot read
  (Amharic, several positions, unclear dates) go to the AI. Ethiopian-calendar dates are converted
  exactly. When a post is cut short it opens that job's own page, if the site allows it.
- **Score:** your hard rules hide what clearly does not fit, without AI. The rest is scored 0–100
  against your own description, with what fits, what concerns you and what the post does not say.
- **Criteria sets:** you can keep several sets of criteria, for example "Remote developer jobs" and
  "Local NGO jobs". Each source belongs to one set, and its jobs are scored only by that set, so
  each job is scored once. When the same job appears in sources of several sets, the set listed
  first under Preferences scores it. Jobs are listed per set and ranked within it; scores from
  different sets are never ranked against each other. After you move a source or change a set, its
  jobs show their previous score marked "Updating score" until they are scored again. Archiving a
  set moves its sources to another set; old applied and saved jobs keep the archived set's name.
- **Digest:** every morning, new matches scoring 70 or more, sent by your own Telegram bot. With
  several sets, the message takes jobs from each set in turn and groups them by set.

Starting channels: Afriwork (`freelance_ethio`), Geez Jobs (`geezjobs_ethiopia`), Effoy Jobs
(`effoyjobs`), Maroset (`Maroset`). Everything about sources is managed under **Sources**: add,
test, edit, switch off or remove channels and websites. For a channel you can set the job site
domain (whose links are each job's own page) and two reading hints; a new channel gets its name
and job site filled in automatically.

### Everyday workflow

- **Dashboard** shows matches and applications that need attention. **Jobs** searches the full
  result set before paging and offers Best matches, Possible, Saved, Applied and Hidden views.
  **Applications & reviews** links to unanswered questions, browser recovery, final review, and due follow-ups.
- **Applications** brings bookmarks, drafts, and manual application reports into one record.
  Save application-specific answers, choose a CV, and record notes, outcomes and follow-up dates.
  The Needs you and Follow-up due filters surface open work. A submission report keeps the writing
  that was saved at that moment. Earlier drafts are available in the same record.
  **Answer library** searches snapshots from applications you marked applied. Use **Browse past answers**
  beside a question to bring a previous answer into the current draft, where you can edit and save it.
- **Sources** lets you check or retry one source, inspect the jobs it produced, and see source
  errors and Telegram coverage gaps. Removing a source keeps jobs with tracked history.
  **Discovery progress** shows the current stage and each completed source. **Cancel run** stops between
  sources, extraction batches, or profiles. **Resume saved work** continues from saved progress, including
  after a restart. Scheduled checks wait while the most recent run has a saved checkpoint to resume.
- **Chat** can answer from recent matches and applications. Open **Ask about this job** in a job
  drawer to keep a conversation about that job. Proposed settings changes still require **Apply**.
- **Profile** holds applicant facts and CV files. Under **Settings**, a linked Telegram digest
  can include due follow-ups and bookmarked jobs with deadlines in the next three days.

### Quick Apply in the browser

1. In Chrome, Edge or Opera, open the extensions manager, enable developer mode, and load
   the unpacked `browser-extension/quick-apply` folder. Reload the extension if it is already installed.
2. In the job drawer, choose **Prepare application**. When the route is clear and Quick Apply
   is connected, the application tab opens immediately. Use **Application options** to
   choose a route or opt in to attaching your CV before starting Quick Apply.
3. Job Alerts detects the extension in the browser. On a new site, choose **Remember this site**
   and approve the browser prompt, or choose **Use this tab only** and open Quick Apply from
   the toolbar after the page opens. Remembered sites start preparing automatically in the
   selected application tab. A clear Apply link to another site uses the same site-access flow.
4. Use **Continue** or **Pause** in the companion beside the form. If a posting requires a
   choice or redirects to a site the extension cannot read, use the browser to open the
   employer form and continue from the extension.
5. Review the form and click the employer's **Submit** button. Quick Apply can recognize a
   visible confirmation on supported forms. Mark the application applied in Job Alerts.

Quick Apply uses your existing browser sign-in and fills recognized empty fields using your profile
and saved answers. It can attach your selected CV with your permission. It advances only when the
form shows clear progress and a recognized intermediate button. Sign-in, embedded forms, unfamiliar
controls and final submission stay with you. Preparation works without an AI model.
On Google Forms, Quick Apply uses the question headings to fill supported text fields and
select exact saved radio answers. It advances when it can verify the form's own intermediate
control and visible step number. For other Google Forms steps, use **Next** and continue in the companion.
Email and Telegram routes open in their respective apps for you to complete there.

### Afriwork through Telegram Web

- Select **Prepare via Telegram** on an Afriwork application route. Quick Apply opens Telegram Web
  in your current browser profile and uses the existing Web A or Web K tab as a guide when one is open.
- Allow the two listed sites once. Telegram launches the Mini App using its normal signed-in session.
  Sign in to Telegram Web if the client shows a login screen. Login codes stay in Telegram.
- When the source has a job-specific Mini App link, the job opens through that link. Older posts can
  open the original channel post first. If needed, open the Afriwork bot and select the listed job.
- Quick Apply checks the displayed job before filling the Afriwork form. An employer form linked from
  Afriwork can continue in Quick Apply. You handle unfamiliar controls and final submission.

Open **Browser activity** on the application to see what was filled, which fields still need your
input, and where the browser advanced or paused. The record stays in Job Alerts after closing the tab.

## Setup

Full step-by-step guide, including running and testing with a local model: **[SETUP.md](SETUP.md)**.

You need Node 22+ and pnpm (or Docker). Optional: [Ollama](https://ollama.com) for a local AI model.
The data lives in one SQLite file, `apps/api/data/job-alerts.db` (no database server).

1. Copy the settings: `cp .env.example .env`
2. **AI (free).** Either or both:
   - Gemini: create a free API key in Google AI Studio and put it in `GEMINI_API_KEY`. Free-tier
     inputs may be used by Google to improve its models; job posts are public, but your criteria
     description is sent too.
   - Local model: install Ollama and pull a model, for example `ollama pull qwen2.5:7b`, then set
     `OLLAMA_MODEL`. Slower, private, no limits. It is used automatically when Gemini is not set
     up or has reached `AI_DAILY_CAP` calls today.
   - **Other models (paid, optional):** OpenAI (or any OpenAI-compatible API such as OpenRouter,
     through `OPENAI_BASE_URL`) and Claude (`ANTHROPIC_API_KEY`). `AI_CHAIN` sets the order the
     providers are tried in (default `gemini,ollama`); `AI_CHAIN_EXTRACT` / `AI_CHAIN_SCORE`
     override it per task, and `AI_CAP_<PROVIDER>` caps any provider's daily calls.
3. Start: `docker compose up -d --build`, or without Docker see **Development** below.
4. Open http://localhost:4901
   - **Preferences:** describe what you are looking for in the Default set, add any filters, press
     **Preview on this set's jobs** to see the effect, then save. Add more sets with **New set**,
     then choose each source's set under **Sources**.
   - **Sources → Daily digest bot (optional):** in Telegram, message `@BotFather`, send `/newbot`,
     paste the token, press **Connect bot**, then send the `/start <code>` shown to your bot.
     (`TELEGRAM_BOT_TOKEN` in `.env` still works; a token entered in the app takes priority.)

Everything is reachable only from your own computer (ports bound to 127.0.0.1); there is no login.

## Development

```bash
pnpm install
pnpm --filter api exec prisma migrate deploy   # creates apps/api/data/job-alerts.db
pnpm --filter api seed
SCHEDULE_ENABLED=false pnpm dev:api     # API on 4900 without the schedule
pnpm dev:web                            # web on 4901
pnpm test                               # API tests use their own file, apps/api/data/test.db
pnpm typecheck
```

`SCHEDULE_ENABLED=false` switches off the schedule, the start-up run and the bot.

### Database

The app talks to the database only through Prisma (an ORM), so switching databases is a
configuration change, not a rewrite. It uses SQLite today; `DATABASE_URL` defaults to
`file:./data/job-alerts.db` (relative paths are relative to `apps/api`).

To move to Postgres later:

1. In `apps/api/prisma/schema.prisma` set `provider = "postgresql"` (optionally add back
   `@db.Uuid` / `@db.Timestamptz` column types).
2. `pnpm --filter api add @prisma/adapter-pg` and return `new PrismaPg({ connectionString })`
   from `apps/api/src/prisma/adapter.ts` (the only database-specific code).
3. Replace `apps/api/prisma/migrations` with a fresh baseline:
   `prisma migrate diff --from-empty --to-schema prisma/schema.prisma --script`.
   (`prisma/migrations-postgres` holds the app's earlier Postgres history for reference.)
4. Point `DATABASE_URL` at the server and copy data over if needed.

Keep new code portable: no raw SQL, no `mode: 'insensitive'`, no scalar lists (use `Json`).

## Settings

All in `.env` (see `.env.example`): AI keys and models, `AI_DAILY_CAP`, `COLLECT_CRON`,
`TIMEZONE`, `DIGEST_TIME`, `DIGEST_MIN_SCORE`, `DIGEST_MAX_ITEMS`, `BACKFILL_DAYS`,
`CATCH_UP_DAYS`, `TELEGRAM_BOT_TOKEN`.

## Troubleshooting

- **A channel shows a "Last check" error:** Telegram did not answer or the channel is private.
  Private channels, groups and bots cannot be read.
- **A website finds no jobs:** open one job on the site, copy a part of its address that every job
  shares (for example `/job/`) into **Job links contain**, and press **Test**. Sites whose
  robots.txt forbids reading, or that build their job list only with JavaScript, cannot be read.
- **Many posts under Sources → Activity → "waiting for AI":** no AI is available (no Gemini key, Ollama not
  running, or the daily cap is reached). They are read on the next run.
- **No digest:** check that the bot is connected and the chat is linked under Sources, and that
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
