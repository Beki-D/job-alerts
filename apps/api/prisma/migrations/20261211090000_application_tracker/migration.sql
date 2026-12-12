ALTER TABLE "applications" ADD COLUMN "bookmarked" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "applications" ADD COLUMN "applied_at" DATETIME;
ALTER TABLE "applications" ADD COLUMN "notes" TEXT NOT NULL DEFAULT '';
ALTER TABLE "applications" ADD COLUMN "outcome" TEXT;
ALTER TABLE "applications" ADD COLUMN "follow_up" DATETIME;
ALTER TABLE "applications" ADD COLUMN "answers" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "applications" ADD COLUMN "revisions" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "applications" ADD COLUMN "submission" JSONB;
CREATE INDEX "applications_user_id_follow_up_idx" ON "applications"("user_id", "follow_up");

-- Keep old bookmarks and manual application reports. Historical drafts remain editable.
UPDATE "applications" AS a
SET "bookmarked" = true
WHERE EXISTS (SELECT 1 FROM "matches" m WHERE m."job_id" = a."job_id" AND m."user_id" = a."user_id" AND m."status" = 'SAVED');

UPDATE "applications" AS a
SET "status" = 'APPLIED',
    "applied_at" = COALESCE((SELECT m."status_at" FROM "matches" m WHERE m."job_id" = a."job_id" AND m."user_id" = a."user_id" AND m."status" = 'APPLIED'), a."updated_at")
WHERE a."status" = 'APPLIED'
   OR EXISTS (SELECT 1 FROM "matches" m WHERE m."job_id" = a."job_id" AND m."user_id" = a."user_id" AND m."status" = 'APPLIED');

INSERT INTO "applications" ("id", "user_id", "job_id", "status", "bookmarked", "applied_at", "updated_at")
SELECT lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-8' || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6))),
       m."user_id", m."job_id", m."status", m."status" = 'SAVED',
       CASE WHEN m."status" = 'APPLIED' THEN COALESCE(m."status_at", m."scored_at") END, CURRENT_TIMESTAMP
FROM "matches" m
WHERE m."status" IN ('SAVED','APPLIED')
  AND NOT EXISTS (SELECT 1 FROM "applications" a WHERE a."user_id" = m."user_id" AND a."job_id" = m."job_id");

UPDATE "matches" AS m
SET "status" = 'APPLIED', "status_at" = COALESCE((SELECT a."applied_at" FROM "applications" a WHERE a."user_id" = m."user_id" AND a."job_id" = m."job_id"), m."status_at")
WHERE EXISTS (SELECT 1 FROM "applications" a WHERE a."job_id" = m."job_id" AND a."user_id" = m."user_id" AND a."status" = 'APPLIED');
