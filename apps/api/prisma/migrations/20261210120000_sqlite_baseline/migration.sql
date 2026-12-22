-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "timezone" TEXT NOT NULL DEFAULT 'Africa/Addis_Ababa',
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "sources" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "type" TEXT NOT NULL DEFAULT 'telegram_channel',
    "handle" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "job_host" TEXT,
    "title_first_line" BOOLEAN NOT NULL DEFAULT false,
    "company_after_divider" BOOLEAN NOT NULL DEFAULT false,
    "link_pattern" TEXT,
    "criteria_set_id" TEXT,
    "last_post_id" INTEGER,
    "last_checked_at" DATETIME,
    "last_error" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "sources_criteria_set_id_fkey" FOREIGN KEY ("criteria_set_id") REFERENCES "criteria_sets" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "raw_posts" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "source_id" TEXT NOT NULL,
    "post_id" INTEGER NOT NULL,
    "posted_at" DATETIME NOT NULL,
    "edited_at" DATETIME,
    "text" TEXT NOT NULL,
    "links" JSONB NOT NULL DEFAULT '[]',
    "html" TEXT NOT NULL DEFAULT '',
    "url" TEXT,
    "content_hash" TEXT NOT NULL,
    "extract_state" TEXT NOT NULL DEFAULT 'NEW',
    "extract_note" TEXT,
    "collected_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "raw_posts_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "sources" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "jobs" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "company" TEXT,
    "location" TEXT,
    "employment_type" TEXT,
    "work_arrangement" TEXT,
    "salary_amount" DECIMAL,
    "salary_currency" TEXT,
    "salary_period" TEXT,
    "salary_text" TEXT,
    "deadline" DATETIME,
    "deadline_text" TEXT,
    "apply_url" TEXT,
    "description" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "merge_key" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "job_sightings" (
    "job_id" TEXT NOT NULL,
    "raw_post_id" TEXT NOT NULL,
    "position_index" INTEGER NOT NULL DEFAULT 0,

    PRIMARY KEY ("raw_post_id", "position_index"),
    CONSTRAINT "job_sightings_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "jobs" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "job_sightings_raw_post_id_fkey" FOREIGN KEY ("raw_post_id") REFERENCES "raw_posts" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "criteria_sets" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "user_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "archived_at" DATETIME,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "criteria_sets_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "criteria" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "user_id" TEXT NOT NULL,
    "set_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "rules" JSONB NOT NULL DEFAULT '{"salaryNotStated":"keep"}',
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "criteria_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "criteria_set_id_fkey" FOREIGN KEY ("set_id") REFERENCES "criteria_sets" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "matches" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "user_id" TEXT NOT NULL,
    "job_id" TEXT NOT NULL,
    "set_id" TEXT NOT NULL,
    "criteria_id" TEXT NOT NULL,
    "score" INTEGER NOT NULL,
    "reasons" JSONB NOT NULL,
    "rejected_by" TEXT,
    "status" TEXT NOT NULL DEFAULT 'NEW',
    "status_at" DATETIME,
    "scored_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notified_at" DATETIME,
    CONSTRAINT "matches_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "matches_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "jobs" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "matches_set_id_fkey" FOREIGN KEY ("set_id") REFERENCES "criteria_sets" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "matches_criteria_id_fkey" FOREIGN KEY ("criteria_id") REFERENCES "criteria" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "runs" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "kind" TEXT NOT NULL,
    "trigger" TEXT NOT NULL DEFAULT 'manual',
    "started_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" DATETIME,
    "counts" JSONB NOT NULL DEFAULT '{}',
    "errors" JSONB NOT NULL DEFAULT '[]',
    "note" TEXT
);

-- CreateTable
CREATE TABLE "ai_usage" (
    "day" DATETIME NOT NULL,
    "provider" TEXT NOT NULL,
    "calls" INTEGER NOT NULL DEFAULT 0,

    PRIMARY KEY ("day", "provider")
);

-- CreateTable
CREATE TABLE "app_settings" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "value" TEXT NOT NULL
);

-- CreateTable
CREATE TABLE "telegram_links" (
    "user_id" TEXT NOT NULL PRIMARY KEY,
    "chat_id" TEXT,
    "link_code" TEXT NOT NULL,
    "linked_at" DATETIME,
    "last_digest_on" DATETIME,
    CONSTRAINT "telegram_links_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "sources_handle_key" ON "sources"("handle");

-- CreateIndex
CREATE INDEX "raw_posts_extract_state_idx" ON "raw_posts"("extract_state");

-- CreateIndex
CREATE UNIQUE INDEX "raw_posts_source_id_post_id_key" ON "raw_posts"("source_id", "post_id");

-- CreateIndex
CREATE UNIQUE INDEX "raw_posts_source_id_url_key" ON "raw_posts"("source_id", "url");

-- CreateIndex
CREATE INDEX "jobs_merge_key_idx" ON "jobs"("merge_key");

-- CreateIndex
CREATE INDEX "jobs_status_deadline_idx" ON "jobs"("status", "deadline");

-- CreateIndex
CREATE INDEX "job_sightings_job_id_idx" ON "job_sightings"("job_id");

-- CreateIndex
CREATE INDEX "criteria_sets_user_id_position_idx" ON "criteria_sets"("user_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "criteria_set_id_version_key" ON "criteria"("set_id", "version");

-- CreateIndex
CREATE INDEX "matches_user_id_status_score_idx" ON "matches"("user_id", "status", "score" DESC);

-- CreateIndex
CREATE INDEX "matches_user_id_set_id_status_score_idx" ON "matches"("user_id", "set_id", "status", "score" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "matches_user_id_job_id_key" ON "matches"("user_id", "job_id");

-- CreateIndex
CREATE INDEX "runs_kind_started_at_idx" ON "runs"("kind", "started_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "telegram_links_link_code_key" ON "telegram_links"("link_code");

