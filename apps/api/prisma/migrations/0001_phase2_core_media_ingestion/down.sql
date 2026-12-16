-- Rollback SQL for 0001_phase2_core_media_ingestion (manual emergency rollback only)
DROP TABLE IF EXISTS "audit_logs";
DROP TABLE IF EXISTS "workflow_tasks";
DROP TABLE IF EXISTS "workflows";
DROP TABLE IF EXISTS "media_assets";
DROP TABLE IF EXISTS "projects";
DROP TABLE IF EXISTS "languages";
DROP TABLE IF EXISTS "organization_members";
DROP TABLE IF EXISTS "role_permissions";
DROP TABLE IF EXISTS "permissions";
DROP TABLE IF EXISTS "roles";
DROP TABLE IF EXISTS "users";
DROP TABLE IF EXISTS "organizations";
DROP TYPE IF EXISTS "WorkflowTaskStatus";
DROP TYPE IF EXISTS "WorkflowStatus";
DROP TYPE IF EXISTS "MediaAssetStatus";
