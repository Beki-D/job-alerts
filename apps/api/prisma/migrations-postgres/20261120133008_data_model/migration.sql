-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "timezone" TEXT NOT NULL DEFAULT 'Africa/Addis_Ababa',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sources" (
    "id" UUID NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'telegram_channel',
    "handle" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "last_post_id" INTEGER,
    "last_checked_at" TIMESTAMPTZ,
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "raw_posts" (
    "id" UUID NOT NULL,
    "source_id" UUID NOT NULL,
    "post_id" INTEGER NOT NULL,
    "posted_at" TIMESTAMPTZ NOT NULL,
    "edited_at" TIMESTAMPTZ,
    "text" TEXT NOT NULL,
    "links" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "html" TEXT NOT NULL DEFAULT '',
    "content_hash" TEXT NOT NULL,
    "extract_state" TEXT NOT NULL DEFAULT 'NEW',
    "extract_note" TEXT,
    "collected_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "raw_posts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "jobs" (
    "id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "company" TEXT,
    "location" TEXT,
    "employment_type" TEXT,
    "work_arrangement" TEXT,
    "salary_amount" DECIMAL(14,2),
    "salary_currency" TEXT,
    "salary_period" TEXT,
    "salary_text" TEXT,
    "deadline" DATE,
    "deadline_text" TEXT,
    "apply_url" TEXT,
    "description" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "merge_key" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job_sightings" (
    "job_id" UUID NOT NULL,
    "raw_post_id" UUID NOT NULL,
    "position_index" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "job_sightings_pkey" PRIMARY KEY ("raw_post_id","position_index")
);

-- CreateTable
CREATE TABLE "criteria" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "rules" JSONB NOT NULL DEFAULT '{"salaryNotStated":"keep"}',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "criteria_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "matches" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "criteria_version" INTEGER NOT NULL,
    "score" INTEGER NOT NULL,
    "reasons" JSONB NOT NULL,
    "rejected_by" TEXT,
    "status" TEXT NOT NULL DEFAULT 'NEW',
    "status_at" TIMESTAMPTZ,
    "scored_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notified_at" TIMESTAMPTZ,

    CONSTRAINT "matches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "runs" (
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "trigger" TEXT NOT NULL DEFAULT 'manual',
    "started_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ,
    "counts" JSONB NOT NULL DEFAULT '{}',
    "errors" JSONB NOT NULL DEFAULT '[]',
    "note" TEXT,

    CONSTRAINT "runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_usage" (
    "day" DATE NOT NULL,
    "provider" TEXT NOT NULL,
    "calls" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ai_usage_pkey" PRIMARY KEY ("day","provider")
);

-- CreateTable
CREATE TABLE "telegram_links" (
    "user_id" UUID NOT NULL,
    "chat_id" TEXT,
    "link_code" TEXT NOT NULL,
    "linked_at" TIMESTAMPTZ,
    "last_digest_on" DATE,

    CONSTRAINT "telegram_links_pkey" PRIMARY KEY ("user_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "sources_handle_key" ON "sources"("handle");

-- CreateIndex
CREATE INDEX "raw_posts_extract_state_idx" ON "raw_posts"("extract_state");

-- CreateIndex
CREATE UNIQUE INDEX "raw_posts_source_id_post_id_key" ON "raw_posts"("source_id", "post_id");

-- CreateIndex
CREATE INDEX "jobs_merge_key_idx" ON "jobs"("merge_key");

-- CreateIndex
CREATE INDEX "jobs_status_deadline_idx" ON "jobs"("status", "deadline");

-- CreateIndex
CREATE INDEX "job_sightings_job_id_idx" ON "job_sightings"("job_id");

-- CreateIndex
CREATE UNIQUE INDEX "criteria_user_id_version_key" ON "criteria"("user_id", "version");

-- CreateIndex
CREATE INDEX "matches_user_id_status_score_idx" ON "matches"("user_id", "status", "score" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "matches_user_id_job_id_key" ON "matches"("user_id", "job_id");

-- CreateIndex
CREATE INDEX "runs_kind_started_at_idx" ON "runs"("kind", "started_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "telegram_links_link_code_key" ON "telegram_links"("link_code");

-- AddForeignKey
ALTER TABLE "raw_posts" ADD CONSTRAINT "raw_posts_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "sources"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_sightings" ADD CONSTRAINT "job_sightings_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_sightings" ADD CONSTRAINT "job_sightings_raw_post_id_fkey" FOREIGN KEY ("raw_post_id") REFERENCES "raw_posts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "criteria" ADD CONSTRAINT "criteria_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "matches" ADD CONSTRAINT "matches_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "matches" ADD CONSTRAINT "matches_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "telegram_links" ADD CONSTRAINT "telegram_links_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
