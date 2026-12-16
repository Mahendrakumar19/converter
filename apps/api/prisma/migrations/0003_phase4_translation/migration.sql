-- Phase 4 Enterprise AI Translation Engine Migration

ALTER TYPE "WorkflowStatus" ADD VALUE IF NOT EXISTS 'LOADING_TRANSCRIPT';
ALTER TYPE "WorkflowStatus" ADD VALUE IF NOT EXISTS 'PREPARING_CONTEXT';
ALTER TYPE "WorkflowStatus" ADD VALUE IF NOT EXISTS 'TRANSLATING';
ALTER TYPE "WorkflowStatus" ADD VALUE IF NOT EXISTS 'VALIDATING_TRANSLATION';
ALTER TYPE "WorkflowStatus" ADD VALUE IF NOT EXISTS 'SAVING_TRANSLATION';
ALTER TYPE "WorkflowStatus" ADD VALUE IF NOT EXISTS 'CANCELLED';

CREATE TYPE "TranslationStatus" AS ENUM (
  'PENDING',
  'QUEUED',
  'LOADING_TRANSCRIPT',
  'PREPARING_CONTEXT',
  'TRANSLATING',
  'VALIDATING_TRANSLATION',
  'SAVING_TRANSLATION',
  'COMPLETED',
  'FAILED',
  'CANCELLED'
);

CREATE TYPE "TranslationSegmentStatus" AS ENUM (
  'PENDING',
  'COMPLETED',
  'FAILED',
  'FLAGGED'
);

CREATE TABLE "translations" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "project_id" UUID NOT NULL,
  "source_transcript_id" UUID NOT NULL,
  "workflow_id" UUID NOT NULL,
  "source_language" VARCHAR(16) NOT NULL,
  "target_language" VARCHAR(16) NOT NULL,
  "provider" VARCHAR(64) NOT NULL,
  "model" VARCHAR(120) NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "status" "TranslationStatus" NOT NULL DEFAULT 'PENDING',
  "total_segments" INTEGER NOT NULL DEFAULT 0,
  "completed_segments" INTEGER NOT NULL DEFAULT 0,
  "failed_segments" INTEGER NOT NULL DEFAULT 0,
  "error_code" VARCHAR(80),
  "error_message" TEXT,
  "usage_metadata" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "completed_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "translations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "translations_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "translations_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "translations_source_transcript_id_fkey" FOREIGN KEY ("source_transcript_id") REFERENCES "transcripts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "translations_workflow_id_fkey" FOREIGN KEY ("workflow_id") REFERENCES "workflows"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "translations_workflow_id_key" ON "translations"("workflow_id");
CREATE UNIQUE INDEX "translations_source_transcript_id_target_language_version_key" ON "translations"("source_transcript_id", "target_language", "version");
CREATE INDEX "translations_organization_id_source_transcript_id_target_language_idx" ON "translations"("organization_id", "source_transcript_id", "target_language");
CREATE INDEX "translations_organization_id_status_idx" ON "translations"("organization_id", "status");

CREATE TABLE "translation_segments" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "translation_id" UUID NOT NULL,
  "source_transcript_segment_id" UUID NOT NULL,
  "segment_index" INTEGER NOT NULL,
  "source_text" TEXT NOT NULL,
  "translated_text" TEXT NOT NULL DEFAULT '',
  "start_time" DOUBLE PRECISION NOT NULL,
  "end_time" DOUBLE PRECISION NOT NULL,
  "status" "TranslationSegmentStatus" NOT NULL DEFAULT 'PENDING',
  "warnings_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "error_message" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "translation_segments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "translation_segments_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "translation_segments_translation_id_fkey" FOREIGN KEY ("translation_id") REFERENCES "translations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "translation_segments_source_transcript_segment_id_fkey" FOREIGN KEY ("source_transcript_segment_id") REFERENCES "transcript_segments"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "translation_segments_translation_id_segment_index_key" ON "translation_segments"("translation_id", "segment_index");
CREATE INDEX "translation_segments_organization_id_translation_id_segment_index_idx" ON "translation_segments"("organization_id", "translation_id", "segment_index");
