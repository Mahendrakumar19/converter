-- Rollback SQL for 0004_enterprise_hardening

DROP TABLE IF EXISTS "usage_records";
DROP TABLE IF EXISTS "translation_comments";
DROP TABLE IF EXISTS "translation_segment_revisions";
DROP TABLE IF EXISTS "glossary_entries";
DROP TABLE IF EXISTS "project_members";
DROP TABLE IF EXISTS "organization_invitations";
DROP TABLE IF EXISTS "auth_tokens";
DROP TABLE IF EXISTS "user_sessions";

ALTER TABLE "translation_segments"
  DROP CONSTRAINT IF EXISTS "translation_segments_reviewed_by_fkey",
  DROP COLUMN IF EXISTS "ai_translated_text",
  DROP COLUMN IF EXISTS "review_status",
  DROP COLUMN IF EXISTS "flagged_reason",
  DROP COLUMN IF EXISTS "reviewed_by",
  DROP COLUMN IF EXISTS "reviewed_at",
  DROP COLUMN IF EXISTS "validation_issues_json";

DROP INDEX IF EXISTS "translations_organization_id_review_status_idx";

ALTER TABLE "translations"
  DROP CONSTRAINT IF EXISTS "translations_created_by_fkey",
  DROP CONSTRAINT IF EXISTS "translations_reviewed_by_fkey",
  DROP CONSTRAINT IF EXISTS "translations_parent_translation_id_fkey",
  DROP COLUMN IF EXISTS "created_by",
  DROP COLUMN IF EXISTS "parent_translation_id",
  DROP COLUMN IF EXISTS "review_status",
  DROP COLUMN IF EXISTS "reviewed_by",
  DROP COLUMN IF EXISTS "reviewed_at",
  DROP COLUMN IF EXISTS "review_notes",
  DROP COLUMN IF EXISTS "validation_summary",
  DROP COLUMN IF EXISTS "evaluator_model",
  DROP COLUMN IF EXISTS "evaluated_at";

ALTER TABLE "users"
  DROP COLUMN IF EXISTS "email_verified_at",
  DROP COLUMN IF EXISTS "failed_login_attempts",
  DROP COLUMN IF EXISTS "locked_until",
  DROP COLUMN IF EXISTS "last_login_at",
  DROP COLUMN IF EXISTS "last_active_org_id";

ALTER TABLE "organizations"
  DROP COLUMN IF EXISTS "retention_days",
  DROP COLUMN IF EXISTS "sso_config";

DROP TYPE IF EXISTS "ReviewStatus";
