-- Phase 2 Core Multi-Tenant & Media Ingestion Migration
-- Safe incremental migration aligned with docs/ER_DIAGRAM.md

CREATE TYPE "MediaAssetStatus" AS ENUM (
  'PENDING',
  'UPLOADING',
  'UPLOADED',
  'VALIDATING',
  'EXTRACTING_AUDIO',
  'COMPLETED',
  'FAILED',
  'RETRYING',
  'CANCELED'
);

CREATE TYPE "WorkflowStatus" AS ENUM (
  'PENDING',
  'QUEUED',
  'VALIDATING',
  'EXTRACTING_AUDIO',
  'COMPLETED',
  'FAILED',
  'RETRYING',
  'CANCELED'
);

CREATE TYPE "WorkflowTaskStatus" AS ENUM (
  'PENDING',
  'RUNNING',
  'COMPLETED',
  'FAILED',
  'RETRYING',
  'CANCELED'
);

CREATE TABLE "organizations" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "name" VARCHAR(160) NOT NULL,
  "slug" VARCHAR(120) NOT NULL,
  "plan_tier" VARCHAR(40) NOT NULL DEFAULT 'enterprise',
  "status" VARCHAR(32) NOT NULL DEFAULT 'ACTIVE',
  "settings" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "organizations_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "organizations_slug_key" ON "organizations"("slug");

CREATE TABLE "users" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "email" VARCHAR(255) NOT NULL,
  "full_name" VARCHAR(160) NOT NULL,
  "password_hash" VARCHAR(255) NOT NULL,
  "oidc_subject" VARCHAR(255),
  "is_super_admin" BOOLEAN NOT NULL DEFAULT false,
  "status" VARCHAR(32) NOT NULL DEFAULT 'ACTIVE',
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

CREATE TABLE "roles" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID,
  "name" VARCHAR(80) NOT NULL,
  "description" TEXT,
  "is_system" BOOLEAN NOT NULL DEFAULT false,
  CONSTRAINT "roles_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "roles_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "roles_organization_id_name_key" ON "roles"("organization_id", "name");

CREATE TABLE "permissions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "code" VARCHAR(100) NOT NULL,
  "resource" VARCHAR(60) NOT NULL,
  "action" VARCHAR(60) NOT NULL,
  CONSTRAINT "permissions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "permissions_code_key" ON "permissions"("code");

CREATE TABLE "role_permissions" (
  "role_id" UUID NOT NULL,
  "permission_id" UUID NOT NULL,
  CONSTRAINT "role_permissions_pkey" PRIMARY KEY ("role_id", "permission_id"),
  CONSTRAINT "role_permissions_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "role_permissions_permission_id_fkey" FOREIGN KEY ("permission_id") REFERENCES "permissions"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "organization_members" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "role_id" UUID NOT NULL,
  "joined_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "organization_members_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "organization_members_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "organization_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "organization_members_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "organization_members_organization_id_user_id_key" ON "organization_members"("organization_id", "user_id");
CREATE INDEX "organization_members_user_id_idx" ON "organization_members"("user_id");

CREATE TABLE "languages" (
  "code" VARCHAR(16) NOT NULL,
  "name" VARCHAR(80) NOT NULL,
  "native_name" VARCHAR(80) NOT NULL,
  "is_rtl" BOOLEAN NOT NULL DEFAULT false,
  "supports_asr" BOOLEAN NOT NULL DEFAULT true,
  "supports_translation" BOOLEAN NOT NULL DEFAULT true,
  "supports_tts" BOOLEAN NOT NULL DEFAULT false,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  CONSTRAINT "languages_pkey" PRIMARY KEY ("code")
);

CREATE TABLE "projects" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "created_by" UUID NOT NULL,
  "name" VARCHAR(160) NOT NULL,
  "description" TEXT,
  "default_source_language" VARCHAR(16) NOT NULL DEFAULT 'en',
  "glossary" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "status" VARCHAR(32) NOT NULL DEFAULT 'ACTIVE',
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "projects_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "projects_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "projects_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "projects_organization_id_created_at_idx" ON "projects"("organization_id", "created_at");

CREATE TABLE "media_assets" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "project_id" UUID NOT NULL,
  "original_filename" VARCHAR(255) NOT NULL,
  "stored_filename" VARCHAR(255) NOT NULL,
  "mime_type" VARCHAR(120) NOT NULL,
  "file_extension" VARCHAR(20) NOT NULL,
  "file_size_bytes" BIGINT NOT NULL,
  "duration_seconds" DOUBLE PRECISION,
  "width" INTEGER,
  "height" INTEGER,
  "frame_rate" DOUBLE PRECISION,
  "video_codec" VARCHAR(64),
  "audio_codec" VARCHAR(64),
  "storage_bucket" VARCHAR(120) NOT NULL,
  "original_storage_key" VARCHAR(512) NOT NULL,
  "extracted_audio_storage_key" VARCHAR(512),
  "audio_sample_rate" INTEGER,
  "audio_channels" INTEGER,
  "status" "MediaAssetStatus" NOT NULL DEFAULT 'PENDING',
  "error_message" TEXT,
  "metadata" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_by" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "media_assets_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "media_assets_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "media_assets_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "media_assets_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "media_assets_organization_id_project_id_created_at_idx" ON "media_assets"("organization_id", "project_id", "created_at");
CREATE INDEX "media_assets_organization_id_status_idx" ON "media_assets"("organization_id", "status");

CREATE TABLE "workflows" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "project_id" UUID NOT NULL,
  "source_media_asset_id" UUID NOT NULL,
  "workflow_type" VARCHAR(64) NOT NULL DEFAULT 'MEDIA_INGESTION',
  "status" "WorkflowStatus" NOT NULL DEFAULT 'PENDING',
  "progress_percentage" INTEGER NOT NULL DEFAULT 0,
  "idempotency_key" VARCHAR(160) NOT NULL,
  "error_code" VARCHAR(80),
  "error_message" TEXT,
  "started_at" TIMESTAMPTZ(6),
  "completed_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "workflows_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "workflows_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "workflows_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "workflows_source_media_asset_id_fkey" FOREIGN KEY ("source_media_asset_id") REFERENCES "media_assets"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "workflows_idempotency_key_key" ON "workflows"("idempotency_key");
CREATE INDEX "workflows_organization_id_source_media_asset_id_idx" ON "workflows"("organization_id", "source_media_asset_id");
CREATE INDEX "workflows_organization_id_status_idx" ON "workflows"("organization_id", "status");

CREATE TABLE "workflow_tasks" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "workflow_id" UUID NOT NULL,
  "task_type" VARCHAR(64) NOT NULL,
  "status" "WorkflowTaskStatus" NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "max_attempts" INTEGER NOT NULL DEFAULT 3,
  "input_metadata" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "output_metadata" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "error_message" TEXT,
  "started_at" TIMESTAMPTZ(6),
  "completed_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "workflow_tasks_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "workflow_tasks_workflow_id_fkey" FOREIGN KEY ("workflow_id") REFERENCES "workflows"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "workflow_tasks_workflow_id_task_type_key" ON "workflow_tasks"("workflow_id", "task_type");
CREATE INDEX "workflow_tasks_workflow_id_status_idx" ON "workflow_tasks"("workflow_id", "status");

CREATE TABLE "audit_logs" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "user_id" UUID,
  "action" VARCHAR(100) NOT NULL,
  "resource_type" VARCHAR(80) NOT NULL,
  "resource_id" UUID,
  "ip_address" VARCHAR(64),
  "metadata" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "audit_logs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "audit_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "audit_logs_organization_id_created_at_idx" ON "audit_logs"("organization_id", "created_at");
