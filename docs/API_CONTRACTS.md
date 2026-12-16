# API Contracts (`/api/v1`)

## Conventions

- **Base Path**: `/api/v1`
- **Swagger / OpenAPI**: Served by NestJS at `/api/docs`
- **Auth**: `Authorization: Bearer <jwt>` or `X-API-Key: <org_api_key>` (Phase 1 health endpoints are public; protected routes enforce tenant + RBAC guards).
- **Pagination**: `?page=1&limit=20` -> returns `{ data: [...], meta: { page, limit, total, totalPages } }`
- **Structured Errors**:
```json
{
  "statusCode": 400,
  "errorCode": "VALIDATION_ERROR",
  "message": "Invalid video format. Supported: mp4, mov, mkv.",
  "requestId": "req_01J...",
  "timestamp": "2026-12-16T05:30:00.000Z"
}
```

---

## 1. Public Backend Endpoints (`/api/v1`)

### Health & Readiness (Phase 1)
- `GET /api/v1/health` — Liveness probe (`{ status: "ok", service: "api", timestamp }`)
- `GET /api/v1/ready` — Readiness probe verifying PostgreSQL, Redis, and AI Engine connectivity.

### Authentication (Phase 2)
- `POST /api/v1/auth/register` — Registers a new user + enterprise organization and returns JWT Bearer access token.
- `POST /api/v1/auth/login` — Authenticates credentials and returns JWT Bearer access token + organization context.
- `GET /api/v1/auth/me` — Returns current authenticated user & tenant membership.

### Projects
- `POST /api/v1/projects`
  - Request: `{ "name": "Q4 Product Launch", "description": "...", "defaultSourceLanguage": "en" }`
  - Response `201`: `{ "id": "uuid", "organizationId": "uuid", "name": "...", "status": "ACTIVE", "createdAt": "..." }`
- `GET /api/v1/projects`
  - Query: `?page=1&limit=20`
  - Response `200`: Paginated list of tenant projects.
- `GET /api/v1/projects/:id`
  - Response `200`: Project details scoped to the authenticated organization.

### Videos / Media Ingestion (Phase 2 — Implemented)
- `POST /api/v1/videos/upload/initiate`
  - Request: `{ "projectId": "UUID", "filename": "sample-video.mp4", "contentType": "video/mp4", "fileSizeBytes": 10485760 }`
  - Response `201`: `{ "mediaAssetId": "UUID", "uploadUrl": "PRESIGNED_PUT_URL", "objectKey": "organizations/.../originals/...", "expiresIn": 900 }`
- `POST /api/v1/videos/upload/complete`
  - Request: `{ "mediaAssetId": "UUID" }`
  - Verifies object exists & exact byte size in MinIO, transitions `media_assets` to `UPLOADED`, creates idempotent `MEDIA_INGESTION` workflow + 5 `workflow_tasks`, and enqueues BullMQ job.
  - Response `201`: `{ "mediaAsset": {...}, "workflow": {...}, "duplicate": false }`
- `GET /api/v1/videos`
  - Query: `?page=1&limit=20&projectId=...&status=...&search=...&sortOrder=desc`
  - Response `200`: Paginated, tenant-isolated list of media assets with latest workflow status.
- `GET /api/v1/videos/:id`
  - Response `200`: Media metadata (duration, resolution, frameRate, codecs), workflow/task timeline, and short-lived signed `videoPreviewUrl` & `extractedAudioUrl`.
- `DELETE /api/v1/videos/:id`
  - Safely deletes source video & extracted audio objects from MinIO and removes the DB record (rejects with `409` while actively processing; logs `VIDEO_DELETED` to `audit_logs`).

### Transcription & Speech Recognition (Phase 3 — Implemented)
- `POST /api/v1/videos/:id/transcribe`
  - Request: `{ "language": "auto" }` (optional ISO-639 override e.g. `"en"`, `"hi"`)
  - Requires Phase 2 media ingestion `COMPLETED` (`extractedAudioStorageKey` present). Enqueues idempotent `TRANSCRIPTION` BullMQ workflow.
  - Response `202`: `{ "workflow": {...}, "duplicate": false }`
- `GET /api/v1/videos/:id/transcription`
  - Response `200`: `{ "mediaAssetId": "UUID", "workflow": {...}, "transcript": {...} }`
- `GET /api/v1/transcripts/:id`
  - Response `200`: Transcript metadata, detected language, confidence, optional low-confidence warning, `modelName`, `modelVersion`, `fullText`, `wordCount`, `processingDurationMs`, `segmentCount`.
- `GET /api/v1/transcripts/:id/segments`
  - Query: `?page=1&limit=50&q=...`
  - Response `200`: Ordered paginated `transcript_segments` (`segmentIndex`, `startTime`, `endTime`, `text`, `confidence`, `wordsJson`).

### Translations (Phase 4 — Implemented)
- `POST /api/v1/transcripts/:id/translations`
  - Roles: `Super Admin`, `Organization Admin`, `Project Manager`, `Editor`
  - Request: `{ "targetLanguage": "hi", "forceNewVersion": false }`
  - Response `202`: `{ "translation": {...}, "workflow": {...}, "duplicate": false }`
- `GET /api/v1/transcripts/:id/translations`
  - Lists all translations for a transcript within the authenticated organization.
- `GET /api/v1/translations/:id`
  - Returns translation metadata, counts (`totalSegments`, `completedSegments`, `failedSegments`), `usageMetadata`, and `workflow` tasks.
- `GET /api/v1/translations/:id/segments`
  - Query: `?page=1&limit=50&q=...&status=COMPLETED|FLAGGED|FAILED`
  - Response `200`: Paginated ordered segments with immutable `startTime`/`endTime`, `sourceText`, `translatedText`, `warningsJson`.
- `POST /api/v1/translations/:id/retry` (`202 Accepted`) — Retries failed or cancelled translations.
- `POST /api/v1/translations/:id/cancel` (`200 OK`) — Cancels queued or running translation jobs.

### Localization Jobs / Workflows (Phase 5+)
- `POST /api/v1/jobs`
  - Request:
    ```json
    {
      "mediaAssetId": "media_uuid",
      "sourceLanguage": "auto",
      "targetLanguages": ["hi", "es"],
      "options": {
        "preserveBackgroundMusic": false,
        "enableLipSync": false
      }
    }
    ```
  - Response `202`:
    ```json
    {
      "id": "workflow_uuid",
      "status": "QUEUED",
      "currentStage": "MEDIA_INGESTION",
      "progressPercent": 0,
      "createdAt": "..."
    }
    ```
- `GET /api/v1/jobs/:id`
  - Response `200`: Workflow status, task breakdown (`workflow_tasks`), stage progress, error details if failed.
- `GET /api/v1/jobs/:id/results`
  - Response `200`: Transcript (with sentence + word timestamps), translations, subtitle URLs, and rendered output asset download URLs.

### Reference & Governance Endpoints
- `GET /api/v1/languages` — Supported source/target languages and capability flags (`supportsAsr`, `supportsTranslation`, `supportsTts`).
- `GET /api/v1/speakers` — Query `?projectId=...` returns identified speakers and mapped `voice_profiles` for the tenant.
- `GET /api/v1/usage` — Query `?from=...&to=...` returns organization usage metrics (video minutes, ASR minutes, TTS chars, renders).

---

## 2. WebSocket Events (`/ws`)

- Client joins tenant/job room: `subscribe:job` (`{ jobId }`)
- Server emits:
  - `job.progress`: `{ jobId, stage, progressPercent, status, message }`
  - `job.completed`: `{ jobId, resultsUrl }`
  - `job.failed`: `{ jobId, stage, errorCode, message }`

---

## 3. Internal AI Engine Contracts (`apps/ai-engine`)

Protected by `X-Internal-Token` header and `X-Request-ID` correlation ID on private network:

- `GET /health` — Service liveness, Python availability.
- `GET /ready` — Checks FFmpeg/FFprobe binaries and storage workspace.
- `POST /internal/media/validate` (Phase 2 — Implemented)
  - Input: `{ "media_asset_id": "...", "bucket": "localization-media", "object_key": "organizations/.../originals/...", "expected_size_bytes": 10485760 }`
  - Output: `{ "valid": true, "durationSeconds": 60.2, "width": 1920, "height": 1080, "frameRate": 30.0, "videoCodec": "h264", "audioCodec": "aac", "hasAudioStream": true, "containerFormat": "mov,mp4,...", "fileSizeBytes": 10485760, "requestId": "...", "jobId": "..." }`
- `POST /internal/media/extract-audio` (Phase 2 — Implemented)
  - Input: `{ "media_asset_id": "...", "bucket": "localization-media", "source_object_key": "...", "target_audio_key": "...", "sample_rate": 16000, "channels": 1 }`
  - Output: `{ "bucket": "localization-media", "extractedAudioKey": "...", "sampleRate": 16000, "channels": 1, "codec": "pcm_s16le", "durationSeconds": 60.2, "fileSizeBytes": 1926444, "requestId": "...", "jobId": "..." }`
- `GET /internal/media/jobs/{job_id}` (Phase 2 — Implemented)
  - Returns status, request correlation ID, error code/message, and result metadata for an internal media job.
- `POST /internal/transcription/jobs` (Phase 3 — Implemented)
  - Input: `{ "jobId": "UUID", "mediaAssetId": "UUID", "audioStorageKey": "organizations/.../extracted-audio/audio.wav", "bucket": "localization-media", "language": null, "organizationId": "UUID" }`
  - Response `202`: `{ "jobId": "...", "status": "QUEUED", "stage": "QUEUED", "requestId": "...", "duplicate": false }`
- `GET /internal/transcription/jobs/{job_id}` (Phase 3 — Implemented)
  - Returns execution status (`QUEUED`, `RUNNING`, `COMPLETED`, `FAILED`), stage (`LOADING_AUDIO`, `VALIDATING_AUDIO`, `LOADING_MODEL`, `DETECTING_LANGUAGE`, `TRANSCRIBING`, `COMPLETED`), error details, and retryability.
- `GET /internal/transcription/jobs/{job_id}/result` (Phase 3 — Implemented)
  - Returns `{ "detectedLanguage": "en", "languageName": "English", "languageConfidence": 0.99, "modelName": "faster-whisper-small", "modelVersion": "cpu:int8", "fullText": "...", "wordCount": 112, "durationSeconds": 60.0, "processingDurationMs": 17546, "segments": [...] }`.
- `POST /internal/translation/jobs` (Phase 4 — Implemented)
  - Input: `{ "jobId": "UUID", "organizationId": "UUID", "sourceTranscriptId": "UUID", "sourceLanguage": "en", "targetLanguage": "hi", "segments": [...], "glossary": {} }`
  - Response `202`: `{ "jobId": "...", "status": "QUEUED", "stage": "QUEUED", "requestId": "...", "duplicate": false }`
- `GET /internal/translation/jobs/{job_id}` (Phase 4 — Implemented)
  - Returns stage (`QUEUED`, `PREPARING_CONTEXT`, `TRANSLATING`, `VALIDATING_TRANSLATION`, `COMPLETED`, `FAILED`, `CANCELLED`), segment progress counts, and error details.
- `GET /internal/translation/jobs/{job_id}/result` (Phase 4 — Implemented)
  - Returns `provider`, `model`, `usageMetadata`, and ordered validated `segments` with `warnings` and `status`.
- `POST /internal/translation/jobs/{job_id}/cancel` (Phase 4 — Implemented)
  - Cooperatively cancels a queued or running translation job.

---

## 4. Enterprise Hardening APIs (`/api/v1` — Implemented)

- **Auth & Sessions**: `POST /auth/refresh`, `POST /auth/logout`, `POST /auth/switch-organization`, `POST /auth/forgot-password`, `POST /auth/reset-password`, `POST /auth/request-verification`, `POST /auth/verify-email`
- **Organizations, Members, Roles & Retention**: `GET/PATCH /organizations/current`, `GET/PUT /organizations/current/retention`, `POST /organizations/current/retention/purge`, `GET /organizations/current/members`, `PATCH /organizations/current/members/:memberId/role`, `DELETE /organizations/current/members/:memberId`, `GET/POST /organizations/current/roles`, `PATCH /organizations/current/roles/:roleId/permissions`, `GET/POST /organizations/current/invitations`, `DELETE /organizations/current/invitations/:invitationId`, `POST /organizations/invitations/accept`, `GET/POST/DELETE /projects/:id/members`
- **Glossary**: `GET/POST /glossary`, `PATCH/DELETE /glossary/:id`, `POST /glossary/import`, `GET /glossary/export`
- **Human Translation Review Studio**: `PATCH /translations/:id/segments/:segmentId`, `GET /translations/:id/segments/:segmentId/revisions`, `POST /translations/:id/segments/:segmentId/review`, `POST /translations/:id/review`, `GET/POST /translations/:id/comments`, `GET /translations/:id/compare`, `POST /translations/:id/rollback`
- **Usage, Audit, SSO Readiness & Observability**: `GET /usage`, `GET /usage/summary`, `GET /audit-logs`, `GET/PUT /sso/config`, `GET /metrics` (protected by `X-Internal-Token`), `GET /observability/summary` (`metrics:read`)
