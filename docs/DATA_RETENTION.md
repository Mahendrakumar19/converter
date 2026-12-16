# Data Retention & Safe Deletion Policy

## Configurable Organization Retention

- Each organization configures `retention_days` (`7` to `3650`, default `365`) via:
  - `GET /api/v1/organizations/current/retention`
  - `PUT /api/v1/organizations/current/retention` (requires `org:retention:manage`)
- Retention cutoff checks `media_assets.created_at < now() - retention_days`.

## Safe Deletion & Active Workflow Protection

- Manual deletion (`DELETE /api/v1/videos/:id`) and retention cleanup (`POST /api/v1/organizations/current/retention/purge`) refuse to remove media assets with active workflows (`VALIDATING`, `EXTRACTING_AUDIO`, `QUEUED`, `TRANSCRIBING`, `TRANSLATING`, etc.).
- Both the original video object (`original_storage_key`) and extracted WAV object (`extracted_audio_storage_key`) are deleted from S3/RustFS before removing PostgreSQL records.
- Every purge execution records an immutable `ORG_RETENTION_PURGE_EXECUTED` event in `audit_logs`.
- Usage consumption rows (`usage_records`) are retained as audit-safe metering history (`workflow_id` sets `ON DELETE SET NULL`).
