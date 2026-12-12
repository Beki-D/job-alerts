CREATE TABLE "discovery_runs" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "trigger" TEXT NOT NULL,
  "source_id" TEXT,
  "stage" TEXT NOT NULL DEFAULT 'COLLECT',
  "status" TEXT NOT NULL DEFAULT 'running',
  "sources" JSONB NOT NULL DEFAULT '[]',
  "progress" JSONB NOT NULL DEFAULT '{}',
  "started_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" DATETIME NOT NULL
);
CREATE INDEX "discovery_runs_started_at_id_idx" ON "discovery_runs"("started_at", "id");
