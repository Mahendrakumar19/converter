CREATE TABLE "dubbing_jobs" (
    "id" UUID NOT NULL,
    "media_asset_id" UUID NOT NULL,
    "target" VARCHAR(16) NOT NULL,
    "source" VARCHAR(16) NOT NULL,
    "speaker_count" INTEGER NOT NULL,
    "consent_by" UUID NOT NULL,
    "consent_at" TIMESTAMPTZ(6) NOT NULL,
    "provider_id" TEXT,
    "status" VARCHAR(24) NOT NULL DEFAULT 'UPLOADING',
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "dubbing_jobs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "dubbing_jobs_media_asset_id_fkey" FOREIGN KEY ("media_asset_id")
        REFERENCES "media_assets"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "dubbing_jobs_media_asset_id_target_key"
    ON "dubbing_jobs"("media_asset_id", "target");
