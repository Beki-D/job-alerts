-- Criteria sets: each source belongs to a set, and each job is scored by the set that owns it.
-- Existing criteria, sources and matches move into one "Default" set per user, so nothing changes
-- until a second set is created.

-- CreateTable
CREATE TABLE "criteria_sets" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "archived_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "criteria_sets_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "criteria_sets_user_id_position_idx" ON "criteria_sets"("user_id", "position");

ALTER TABLE "criteria_sets" ADD CONSTRAINT "criteria_sets_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- One Default set per user.
INSERT INTO "criteria_sets" ("id", "user_id", "name", "position")
SELECT gen_random_uuid(), "id", 'Default', 0 FROM "users";

-- Criteria versions belong to a set.
ALTER TABLE "criteria" ADD COLUMN "set_id" UUID;
UPDATE "criteria" c SET "set_id" = s."id" FROM "criteria_sets" s WHERE s."user_id" = c."user_id";

-- A match scored against a version with no row (version 0: before any criteria was saved) gets an
-- empty row for that version, so every match can point at the criteria it was scored with.
INSERT INTO "criteria" ("id", "user_id", "set_id", "version")
SELECT gen_random_uuid(), m."user_id", s."id", m."criteria_version"
FROM (SELECT DISTINCT "user_id", "criteria_version" FROM "matches") m
JOIN "criteria_sets" s ON s."user_id" = m."user_id"
WHERE NOT EXISTS (SELECT 1 FROM "criteria" c WHERE c."user_id" = m."user_id" AND c."version" = m."criteria_version");

ALTER TABLE "criteria" ALTER COLUMN "set_id" SET NOT NULL;
DROP INDEX "criteria_user_id_version_key";
CREATE UNIQUE INDEX "criteria_set_id_version_key" ON "criteria"("set_id", "version");
ALTER TABLE "criteria" ADD CONSTRAINT "criteria_set_id_fkey" FOREIGN KEY ("set_id") REFERENCES "criteria_sets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Matches name their owner set and the exact criteria row that scored them.
ALTER TABLE "matches" ADD COLUMN "set_id" UUID, ADD COLUMN "criteria_id" UUID;
UPDATE "matches" m SET "set_id" = s."id" FROM "criteria_sets" s WHERE s."user_id" = m."user_id";
UPDATE "matches" m SET "criteria_id" = c."id" FROM "criteria" c WHERE c."user_id" = m."user_id" AND c."version" = m."criteria_version";
ALTER TABLE "matches" ALTER COLUMN "set_id" SET NOT NULL, ALTER COLUMN "criteria_id" SET NOT NULL, DROP COLUMN "criteria_version";
CREATE INDEX "matches_user_id_set_id_status_score_idx" ON "matches"("user_id", "set_id", "status", "score" DESC);
ALTER TABLE "matches" ADD CONSTRAINT "matches_set_id_fkey" FOREIGN KEY ("set_id") REFERENCES "criteria_sets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "matches" ADD CONSTRAINT "matches_criteria_id_fkey" FOREIGN KEY ("criteria_id") REFERENCES "criteria"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Sources point at a set (v1 has one local user: the oldest user's Default set).
ALTER TABLE "sources" ADD COLUMN "criteria_set_id" UUID;
UPDATE "sources" SET "criteria_set_id" = (
    SELECT s."id" FROM "criteria_sets" s JOIN "users" u ON u."id" = s."user_id" ORDER BY u."created_at" LIMIT 1
);
ALTER TABLE "sources" ADD CONSTRAINT "sources_criteria_set_id_fkey" FOREIGN KEY ("criteria_set_id") REFERENCES "criteria_sets"("id") ON DELETE SET NULL ON UPDATE CASCADE;
