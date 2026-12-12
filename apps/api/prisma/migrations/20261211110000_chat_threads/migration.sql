CREATE TABLE "chat_threads" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "user_id" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "job_id" TEXT REFERENCES "jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "title" TEXT NOT NULL,
  "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "chat_threads_user_id_job_id_key" ON "chat_threads"("user_id","job_id");
CREATE INDEX "chat_threads_user_id_updated_at_idx" ON "chat_threads"("user_id","updated_at");
ALTER TABLE "chat_messages" ADD COLUMN "thread_id" TEXT REFERENCES "chat_threads"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "chat_messages_thread_id_created_at_idx" ON "chat_messages"("thread_id","created_at");
