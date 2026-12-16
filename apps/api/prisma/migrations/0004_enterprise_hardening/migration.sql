-- Enterprise Hardening Migration (additive + non-destructive)

CREATE TYPE "ReviewStatus" AS ENUM (
  'PENDING_REVIEW',
  'IN_REVIEW',
  'APPROVED',
  'REJECTED',
  'NEEDS_REVISION'
);

-- 1. Organization retention & SSO readiness columns
ALTER TABLE "organizations"
  ADD COLUMN IF NOT EXISTS "retention_days" INTEGER NOT NULL DEFAULT 365,
  ADD COLUMN IF NOT EXISTS "sso_config" JSONB NOT NULL DEFAULT '{}'::jsonb;

-- 2. User verification, lockout, session tracking columns
ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "email_verified_at" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "failed_login_attempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "locked_until" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "last_login_at" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "last_active_org_id" UUID;

-- 3. Translations versioning, review & validation summary columns
ALTER TABLE "translations"
  DROP CONSTRAINT IF EXISTS "translations_workflow_id_fkey";

ALTER TABLE "translations"
  ALTER COLUMN "workflow_id" DROP NOT NULL;

ALTER TABLE "translations"
  ADD CONSTRAINT "translations_workflow_id_fkey"
    FOREIGN KEY ("workflow_id") REFERENCES "workflows"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "translations"
  ADD COLUMN IF NOT EXISTS "created_by" UUID,
  ADD COLUMN IF NOT EXISTS "parent_translation_id" UUID,
  ADD COLUMN IF NOT EXISTS "review_status" "ReviewStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
  ADD COLUMN IF NOT EXISTS "reviewed_by" UUID,
  ADD COLUMN IF NOT EXISTS "reviewed_at" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "review_notes" TEXT,
  ADD COLUMN IF NOT EXISTS "validation_summary" JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS "evaluator_model" VARCHAR(120),
  ADD COLUMN IF NOT EXISTS "evaluated_at" TIMESTAMPTZ(6);

ALTER TABLE "translations"
  ADD CONSTRAINT "translations_created_by_fkey"
    FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "translations_reviewed_by_fkey"
    FOREIGN KEY ("reviewed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "translations_parent_translation_id_fkey"
    FOREIGN KEY ("parent_translation_id") REFERENCES "translations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX IF NOT EXISTS "translations_organization_id_review_status_idx"
  ON "translations"("organization_id", "review_status");

-- 4. Translation segments review & AI-preserved baseline + backfill
ALTER TABLE "translation_segments"
  ADD COLUMN IF NOT EXISTS "ai_translated_text" TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS "review_status" "ReviewStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
  ADD COLUMN IF NOT EXISTS "flagged_reason" TEXT,
  ADD COLUMN IF NOT EXISTS "reviewed_by" UUID,
  ADD COLUMN IF NOT EXISTS "reviewed_at" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "validation_issues_json" JSONB NOT NULL DEFAULT '[]'::jsonb;

-- Backfill existing AI-generated translated_text without altering user-visible text
UPDATE "translation_segments"
SET "ai_translated_text" = "translated_text"
WHERE "ai_translated_text" = '' AND "translated_text" <> '';

ALTER TABLE "translation_segments"
  ADD CONSTRAINT "translation_segments_reviewed_by_fkey"
    FOREIGN KEY ("reviewed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 5. User Sessions (refresh token rotation & revocation)
CREATE TABLE IF NOT EXISTS "user_sessions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "active_org_id" UUID NOT NULL,
  "refresh_token_hash" VARCHAR(255) NOT NULL,
  "user_agent" VARCHAR(255),
  "ip_address" VARCHAR(64),
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "revoked_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "user_sessions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "user_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "user_sessions_active_org_id_fkey" FOREIGN KEY ("active_org_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "user_sessions_refresh_token_hash_key" ON "user_sessions"("refresh_token_hash");
CREATE INDEX IF NOT EXISTS "user_sessions_user_id_revoked_at_idx" ON "user_sessions"("user_id", "revoked_at");
CREATE INDEX IF NOT EXISTS "user_sessions_expires_at_idx" ON "user_sessions"("expires_at");

-- 6. Auth Tokens (password reset & email verification)
CREATE TABLE IF NOT EXISTS "auth_tokens" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "token_type" VARCHAR(32) NOT NULL,
  "token_hash" VARCHAR(255) NOT NULL,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "used_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "auth_tokens_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "auth_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "auth_tokens_token_hash_key" ON "auth_tokens"("token_hash");
CREATE INDEX IF NOT EXISTS "auth_tokens_user_id_token_type_idx" ON "auth_tokens"("user_id", "token_type");

-- 7. Organization Invitations
CREATE TABLE IF NOT EXISTS "organization_invitations" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "email" VARCHAR(255) NOT NULL,
  "role_id" UUID NOT NULL,
  "invited_by" UUID,
  "token_hash" VARCHAR(255) NOT NULL,
  "status" VARCHAR(32) NOT NULL DEFAULT 'PENDING',
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "accepted_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "organization_invitations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "organization_invitations_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "organization_invitations_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "organization_invitations_invited_by_fkey" FOREIGN KEY ("invited_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "organization_invitations_token_hash_key" ON "organization_invitations"("token_hash");
CREATE INDEX IF NOT EXISTS "organization_invitations_organization_id_status_idx" ON "organization_invitations"("organization_id", "status");
CREATE INDEX IF NOT EXISTS "organization_invitations_email_idx" ON "organization_invitations"("email");

-- 8. Project Memberships
CREATE TABLE IF NOT EXISTS "project_members" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "project_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "role" VARCHAR(64) NOT NULL DEFAULT 'EDITOR',
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "project_members_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "project_members_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "project_members_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "project_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "project_members_project_id_user_id_key" ON "project_members"("project_id", "user_id");
CREATE INDEX IF NOT EXISTS "project_members_organization_id_user_id_idx" ON "project_members"("organization_id", "user_id");

-- 9. Glossary & Terminology Management
CREATE TABLE IF NOT EXISTS "glossary_entries" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "project_id" UUID,
  "source_term" VARCHAR(200) NOT NULL,
  "preferred_term" VARCHAR(200) NOT NULL,
  "source_language" VARCHAR(16) NOT NULL,
  "target_language" VARCHAR(16) NOT NULL,
  "description" TEXT,
  "context" VARCHAR(300),
  "category" VARCHAR(80),
  "do_not_translate" BOOLEAN NOT NULL DEFAULT false,
  "case_sensitive" BOOLEAN NOT NULL DEFAULT false,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_by" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "glossary_entries_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "glossary_entries_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "glossary_entries_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "glossary_entries_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "glossary_entries_organization_id_source_language_target_language_is_active_idx"
  ON "glossary_entries"("organization_id", "source_language", "target_language", "is_active");
CREATE INDEX IF NOT EXISTS "glossary_entries_project_id_is_active_idx"
  ON "glossary_entries"("project_id", "is_active");
CREATE UNIQUE INDEX IF NOT EXISTS "glossary_entries_org_term_unique_idx"
  ON "glossary_entries"("organization_id", "source_language", "target_language", lower("source_term"))
  WHERE "project_id" IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "glossary_entries_project_term_unique_idx"
  ON "glossary_entries"("organization_id", "project_id", "source_language", "target_language", lower("source_term"))
  WHERE "project_id" IS NOT NULL;

-- 10. Translation Segment Revisions (Human edit history)
CREATE TABLE IF NOT EXISTS "translation_segment_revisions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "translation_segment_id" UUID NOT NULL,
  "previous_text" TEXT NOT NULL,
  "new_text" TEXT NOT NULL,
  "edited_by" UUID,
  "comment" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "translation_segment_revisions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "translation_segment_revisions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "translation_segment_revisions_translation_segment_id_fkey" FOREIGN KEY ("translation_segment_id") REFERENCES "translation_segments"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "translation_segment_revisions_edited_by_fkey" FOREIGN KEY ("edited_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "translation_segment_revisions_organization_id_translation_segment_id_created_at_idx"
  ON "translation_segment_revisions"("organization_id", "translation_segment_id", "created_at");

-- 11. Translation Reviewer Comments
CREATE TABLE IF NOT EXISTS "translation_comments" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "translation_id" UUID NOT NULL,
  "translation_segment_id" UUID,
  "author_id" UUID,
  "body" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "translation_comments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "translation_comments_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "translation_comments_translation_id_fkey" FOREIGN KEY ("translation_id") REFERENCES "translations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "translation_comments_translation_segment_id_fkey" FOREIGN KEY ("translation_segment_id") REFERENCES "translation_segments"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "translation_comments_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "translation_comments_organization_id_translation_id_created_at_idx"
  ON "translation_comments"("organization_id", "translation_id", "created_at");

-- 12. Idempotent Usage Ledger
CREATE TABLE IF NOT EXISTS "usage_records" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "project_id" UUID,
  "user_id" UUID,
  "workflow_id" UUID,
  "resource_type" VARCHAR(64) NOT NULL,
  "operation_type" VARCHAR(64) NOT NULL,
  "quantity" DECIMAL(18, 6) NOT NULL,
  "unit" VARCHAR(32) NOT NULL,
  "provider" VARCHAR(64),
  "model" VARCHAR(120),
  "processing_duration_ms" INTEGER,
  "estimated_cost_usd" DECIMAL(14, 6),
  "actual_cost_usd" DECIMAL(14, 6),
  "idempotency_key" VARCHAR(200) NOT NULL,
  "metadata" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "usage_records_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "usage_records_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "usage_records_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "usage_records_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "usage_records_workflow_id_fkey" FOREIGN KEY ("workflow_id") REFERENCES "workflows"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "usage_records_idempotency_key_key" ON "usage_records"("idempotency_key");
CREATE INDEX IF NOT EXISTS "usage_records_organization_id_created_at_idx" ON "usage_records"("organization_id", "created_at");
CREATE INDEX IF NOT EXISTS "usage_records_organization_id_resource_type_operation_type_idx" ON "usage_records"("organization_id", "resource_type", "operation_type");
