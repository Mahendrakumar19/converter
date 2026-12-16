-- Phase 3 AI Speech Recognition & Transcription Migration

ALTER TYPE "WorkflowStatus" ADD VALUE IF NOT EXISTS 'DOWNLOADING_AUDIO';
ALTER TYPE "WorkflowStatus" ADD VALUE IF NOT EXISTS 'DETECTING_LANGUAGE';
ALTER TYPE "WorkflowStatus" ADD VALUE IF NOT EXISTS 'TRANSCRIBING';
ALTER TYPE "WorkflowStatus" ADD VALUE IF NOT EXISTS 'SAVING_TRANSCRIPT';

CREATE TYPE "TranscriptStatus" AS ENUM (
  'PENDING',
  'PROCESSING',
  'COMPLETED',
  'FAILED'
);

CREATE TABLE "transcripts" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "project_id" UUID NOT NULL,
  "media_asset_id" UUID NOT NULL,
  "workflow_id" UUID NOT NULL,
  "language_code" VARCHAR(16) NOT NULL,
  "detected_language" VARCHAR(16) NOT NULL,
  "language_name" VARCHAR(80) NOT NULL,
  "language_confidence" DOUBLE PRECISION,
  "language_warning" TEXT,
  "model_name" VARCHAR(120) NOT NULL,
  "model_version" VARCHAR(80) NOT NULL,
  "status" "TranscriptStatus" NOT NULL DEFAULT 'PENDING',
  "full_text" TEXT NOT NULL DEFAULT '',
  "word_count" INTEGER NOT NULL DEFAULT 0,
  "duration_seconds" DOUBLE PRECISION,
  "processing_duration_ms" INTEGER,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "transcripts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "transcripts_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "transcripts_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "transcripts_media_asset_id_fkey" FOREIGN KEY ("media_asset_id") REFERENCES "media_assets"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "transcripts_workflow_id_fkey" FOREIGN KEY ("workflow_id") REFERENCES "workflows"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "transcripts_workflow_id_key" ON "transcripts"("workflow_id");
CREATE INDEX "transcripts_organization_id_media_asset_id_created_at_idx" ON "transcripts"("organization_id", "media_asset_id", "created_at");

CREATE TABLE "transcript_segments" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "transcript_id" UUID NOT NULL,
  "segment_index" INTEGER NOT NULL,
  "start_time" DOUBLE PRECISION NOT NULL,
  "end_time" DOUBLE PRECISION NOT NULL,
  "text" TEXT NOT NULL,
  "confidence" DOUBLE PRECISION,
  "words_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "transcript_segments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "transcript_segments_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "transcript_segments_transcript_id_fkey" FOREIGN KEY ("transcript_id") REFERENCES "transcripts"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "transcript_segments_transcript_id_segment_index_key" ON "transcript_segments"("transcript_id", "segment_index");
CREATE INDEX "transcript_segments_organization_id_transcript_id_segment_index_idx" ON "transcript_segments"("organization_id", "transcript_id", "segment_index");
