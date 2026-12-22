CREATE TABLE "browser_preparations" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "application_id" TEXT NOT NULL REFERENCES "applications"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "origin" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "phase" TEXT,
  "token_hash" TEXT,
  "token_until" DATETIME,
  "attach_cv" BOOLEAN NOT NULL DEFAULT false,
  "cv_id" TEXT,
  "lease" TEXT,
  "input_version" TEXT,
  "updated_at" DATETIME NOT NULL
);
CREATE UNIQUE INDEX "browser_preparations_application_id_key" ON "browser_preparations"("application_id");
CREATE UNIQUE INDEX "browser_preparations_token_hash_key" ON "browser_preparations"("token_hash");

CREATE TABLE "browser_preparation_events" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "preparation_id" TEXT NOT NULL REFERENCES "browser_preparations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "action" TEXT NOT NULL,
  "step_key" TEXT,
  "detail" JSONB NOT NULL,
  "at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "browser_preparation_events_preparation_id_id_idx" ON "browser_preparation_events"("preparation_id","id");
CREATE UNIQUE INDEX "browser_preparation_events_preparation_id_step_key_key" ON "browser_preparation_events"("preparation_id","step_key");
