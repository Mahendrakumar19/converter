CREATE TABLE "reviewed_dubs" (
    "id" UUID NOT NULL,
    "media_asset_id" UUID NOT NULL,
    "target" VARCHAR(16) NOT NULL,
    "status" VARCHAR(16) NOT NULL,
    "script" JSONB NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "error" TEXT,
    CONSTRAINT "reviewed_dubs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "reviewed_dubs_media_asset_id_fkey" FOREIGN KEY ("media_asset_id")
        REFERENCES "media_assets"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "reviewed_dubs_media_asset_id_target_created_at_idx"
    ON "reviewed_dubs"("media_asset_id", "target", "created_at");
CREATE UNIQUE INDEX "reviewed_dubs_active_target"
    ON "reviewed_dubs"("media_asset_id", "target")
    WHERE "status" IN ('QUEUED', 'RENDERING');
