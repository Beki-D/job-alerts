-- Channel reading settings move from code into the sources table; websites become a source type.
ALTER TABLE "sources" ADD COLUMN "job_host" TEXT,
ADD COLUMN "title_first_line" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "company_after_divider" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "link_pattern" TEXT;

ALTER TABLE "raw_posts" ADD COLUMN "url" TEXT;
CREATE UNIQUE INDEX "raw_posts_source_id_url_key" ON "raw_posts"("source_id", "url");

CREATE TABLE "app_settings" (
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,

    CONSTRAINT "app_settings_pkey" PRIMARY KEY ("key")
);

-- The starter channels keep the reading settings they had in code.
UPDATE "sources" SET "job_host" = 'afriworket.com', "company_after_divider" = true WHERE lower("handle") = 'freelance_ethio';
UPDATE "sources" SET "job_host" = 'geezjobs.com', "title_first_line" = true WHERE lower("handle") = 'geezjobs_ethiopia';
UPDATE "sources" SET "job_host" = 'maroset.com' WHERE lower("handle") = 'maroset';
UPDATE "sources" SET "job_host" = 'effoysira.com', "title_first_line" = true WHERE lower("handle") = 'effoyjobs';
