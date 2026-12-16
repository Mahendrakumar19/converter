# Enterprise AI Video Localization & Dubbing Platform — Architecture

## 1. System Overview

The platform is a multi-tenant, asynchronous, enterprise SaaS system designed to ingest source videos and produce localized, dubbed, and subtitled outputs across 20–50 languages.

It maintains strict separation of concerns across three primary runtime tiers plus shared data/storage infrastructure:

1. **Frontend Application (`apps/web`)**: Next.js (App Router), TypeScript, Tailwind CSS. Renders the enterprise studio, project workspace, transcript/translation/subtitle editors, QA dashboard, and real-time job progress via WebSockets.
2. **Backend API & Orchestrator (`apps/api`)**: Node.js + NestJS + TypeScript. Owns authentication (JWT/OIDC-ready), RBAC, multi-tenant isolation, REST API (`/api/v1`), WebSocket gateway, job queuing (BullMQ on Redis), metadata persistence (PostgreSQL), and signed object storage URLs (S3/MinIO).
3. **AI Processing Engine (`apps/ai-engine`)**: Python 3.12 + FastAPI. Stateless, GPU/CPU-capable media and AI execution service handling FFmpeg/FFprobe media extraction, `faster-whisper` ASR, speaker diarization, translation adapters, TTS/voice cloning adapters, audio synchronization, FFmpeg rendering, and QA checks.

> **Key Architectural Rule**: No heavy media or AI processing ever runs inside HTTP request handlers. All long-running tasks execute asynchronously through Redis/BullMQ workers with idempotency keys, retries, checkpoints, and WebSocket progress events.

---

## 2. Service Boundaries & Responsibilities

| Service | Responsibility | Forbidden |
| --- | --- | --- |
| `apps/web` | UI, state management, direct-to-S3 presigned uploads, WebSocket progress subscriptions | Direct DB access, direct AI Engine calls, storing secrets |
| `apps/api` | Auth/RBAC, tenant isolation, REST `/api/v1`, WebSocket gateway, PostgreSQL migrations, BullMQ orchestration, billing/audit | Running FFmpeg or ML inference in Node processes |
| `apps/ai-engine` | FFmpeg/FFprobe, `faster-whisper`, diarization, translation/TTS provider adapters, audio sync, video render, QA verification | Managing user sessions, RBAC, or billing state |
| `postgres` | Normalized transactional metadata, multi-tenant records, job state, audit logs | Storing raw video/audio blobs |
| `redis` | BullMQ queues, rate-limiting counters, WebSocket pub/sub adapter, transient cache | Primary persistent storage |
| `minio` (S3) | Encrypted object storage for raw videos, extracted WAVs, TTS stems, subtitles, final MP4s | Unauthenticated public buckets |

---

## 3. Inter-Service Communication

```mermaid
flowchart LR
    User["Enterprise User / Browser"] -->|"HTTPS / WSS"| Web["Next.js Frontend (apps/web)"]
    Web -->|"REST /api/v1 + JWT"| API["NestJS API (apps/api)"]
    Web <-->|"WebSocket (Socket.IO)"| API
    Web -->|"Presigned PUT/GET"| S3["S3 / MinIO Object Storage"]

    API -->|"SQL (Prisma)"| PG["PostgreSQL"]
    API -->|"Enqueue / Consume Jobs"| Redis["Redis (BullMQ)"]

    API -->|"BullMQ Worker -> Internal HTTP + Service Secret"| AI["FastAPI AI Engine (apps/ai-engine)"]
    AI -->|"Read / Write Media Artifacts"| S3
    AI -->|"Progress Callback / Response"| API
```

### Synchronous vs. Asynchronous Flows (Phase 2 Media Ingestion)

- **Synchronous (Fast Control Plane)**:
  - Auth (`POST /api/v1/auth/register`, `POST /api/v1/auth/login`), project CRUD, upload initiation/completion, status polling, presigned URL generation.
  - Health checks: `GET /api/v1/health` and `GET /api/v1/health/ready` (checks PostgreSQL, Redis, MinIO, and AI Engine).
- **Asynchronous Media Ingestion Flow**:
  1. Browser calls `POST /api/v1/videos/upload/initiate` with filename, content type, size, and `projectId`.
  2. NestJS validates limits, creates a `PENDING`/`UPLOADING` `media_assets` record with a randomized tenant-scoped key (`organizations/{orgId}/projects/{projectId}/originals/{uuid}.{ext}`), and returns a short-lived presigned PUT URL (`S3_PUBLIC_ENDPOINT`).
  3. Browser uploads the video bytes directly to private MinIO storage via `XMLHttpRequest` (no large video buffers in NestJS memory).
  4. Browser calls `POST /api/v1/videos/upload/complete`; NestJS verifies object existence and exact byte size via S3 `HeadObject`, updates status to `UPLOADED`, creates a `workflows` + 5 `workflow_tasks` record transactionally (with deterministic `idempotency_key`), and enqueues a BullMQ job (`media-ingestion`).
  5. BullMQ worker calls AI Engine `POST /internal/media/validate` (`FFprobe` metadata & stream validation) and `POST /internal/media/extract-audio` (`FFmpeg` 16 kHz mono PCM16 WAV extraction stored at `organizations/{orgId}/projects/{projectId}/extracted-audio/{mediaAssetId}-processing.wav`).
  6. NestJS updates PostgreSQL `media_assets`, `workflows`, and `workflow_tasks` (`COMPLETED` / `FAILED` / `RETRYING`).

- **Asynchronous Transcription Flow (Phase 3 — faster-whisper)**:
  1. Client triggers `POST /api/v1/videos/:id/transcribe` (optional source language override; defaults to auto-detect).
  2. NestJS verifies `mediaAsset.status === 'COMPLETED'` and `extractedAudioStorageKey` exists, creates a deterministic `TRANSCRIPTION` workflow + 10 `workflow_tasks` (`idempotencyKey = transcription:{mediaAssetId}:{language|auto}`), and enqueues a BullMQ `transcription` job (`concurrency: 1` to protect RAM/VRAM).
  3. BullMQ worker dispatches `POST /internal/transcription/jobs` to `apps/ai-engine` and polls `GET /internal/transcription/jobs/{job_id}` until completion.
  4. AI Engine streams the 16 kHz WAV from S3/MinIO to a temporary workspace, validates WAV headers, loads/reuses a cached `faster-whisper` `WhisperModel` (`WHISPER_MODEL_SIZE=small`, `WHISPER_DEVICE=cpu|cuda`, `WHISPER_COMPUTE_TYPE=int8|float16`), detects the spoken language + confidence, generates ordered segment & word-level timestamps, and guarantees temp cleanup.
  5. NestJS retrieves `GET /internal/transcription/jobs/{job_id}/result` and persists `transcripts` and `transcript_segments` transactionally in PostgreSQL without inventing speaker IDs.

- **Asynchronous Translation Flow (Phase 4 — Provider-Independent AI Translation)**:
  1. Client selects a target language (e.g., `hi`) and triggers `POST /api/v1/transcripts/:id/translations`.
  2. NestJS verifies organization ownership, RBAC role permissions, and `transcript.status === 'COMPLETED'`, enforces duplicate protection on `(sourceTranscriptId, targetLanguage, version)`, creates `Translation` + `Workflow` (`TRANSLATION`) + 7 `WorkflowTask`s, and enqueues a BullMQ `translation` job.
  3. `TranslationProcessor` loads the immutable source `Transcript` & ordered `TranscriptSegment`s and submits `POST /internal/translation/jobs` to `apps/ai-engine`.
  4. AI Engine `TranslationProviderFactory` instantiates the configured provider (`ollama`, `openai`, `gemini`, or test-only `mock`) behind `TranslationProvider`. `TranslationService` batches segments with a configurable surrounding context window (`TRANSLATION_CONTEXT_WINDOW`), validates output script/completeness/length anomalies, preserves exact source `startTime`/`endTime`, and tracks token/latency usage.
  5. NestJS persists `TranslationSegment` rows transactionally (`SAVING_TRANSLATION` → `COMPLETED`) without altering source transcripts. Note: When using external cloud providers (`openai` or `gemini`), transcript text is transmitted over HTTPS to the configured provider API using server-side credentials only (never exposed to the client or logs).

### Object Storage Organization (Private MinIO Buckets)

```text
organizations/
  {organizationId}/
    projects/
      {projectId}/
        originals/
        extracted-audio/
        thumbnails/
        subtitles/
        outputs/
```
All buckets remain strictly private (`mc anonymous set none`). Presigned URLs expire after `S3_PRESIGN_EXPIRY_SECONDS` (default 900s) and are never logged.

---

## 4. Multi-Tenant Isolation Model

- Every tenant-owned table carries `organization_id` (`UUID`, indexed).
- NestJS extracts `organization_id` from the verified JWT or API key (`X-API-Key`) via a global Tenant Guard and passes scoped query filters (`WHERE organization_id = $1`) in every repository/service call.
- Object storage keys are prefixed by tenant and project:
  `orgs/{organization_id}/projects/{project_id}/assets/{media_asset_id}/...`
- Cross-tenant access is denied at the guard layer and logged to `audit_logs`.

---

## 5. Provider Abstraction (Anti-Vendor Lock-In)

The AI Engine defines clean abstract interfaces for external capabilities:
- `ASRProvider` -> `FasterWhisperProvider` (local GPU/CPU, Phase 3)
- `DiarizationProvider` -> `PyannoteProvider` / `NeMoProvider` (Phase 7)
- `TranslationProvider` -> `OpenAIProvider`, `GeminiProvider`, `NMTProvider` (Phase 4)
- `TTSProvider` -> `ElevenLabsProvider`, `AzureTTSProvider`, `LocalTTSProvider` (Phase 5)
- `LipSyncProvider` -> optional adapter (Phase 7)

---

## 6. Required External API Keys & Dependencies

| Phase | Component | Dependency / Key | Required Now (Phase 1–3)? |
| --- | --- | --- | --- |
| Phase 1–3 | Core Runtime | Node.js 20+, Python 3.12, PostgreSQL 16, Redis 7, MinIO/S3, FFmpeg & FFprobe | **Yes** |
| Phase 3 | Speech-to-Text | `faster-whisper` (local open-weight model, GPU CUDA or CPU int8) | **Yes (No API key needed)** |
| Phase 4 | Translation | `OPENAI_API_KEY` or `GEMINI_API_KEY` (or self-hosted NMT endpoint) | No (Phase 4) |
| Phase 5 | Voice Generation / Cloning | `ELEVENLABS_API_KEY` or `AZURE_SPEECH_KEY` + `AZURE_SPEECH_REGION` | No (Phase 5) |
| Phase 7 | Speaker Diarization | `HF_TOKEN` (Hugging Face token for `pyannote/speaker-diarization-3.1`) | No (Phase 7) |
| Phase 7 | Lip Sync (Optional) | SyncLabs / HeyGen / self-hosted Wav2Lip endpoint key | No (Phase 7) |
| Phase 1+ | Internal Security | `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `AI_ENGINE_INTERNAL_TOKEN`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` | **Yes (Local dev defaults in `.env.example`)** |

---

## 7. Enterprise Hardening Controls (Implemented)

- **Session & RBAC Security**: Stateful `user_sessions` (refresh rotation + reuse revocation), account lockout, `PermissionsGuard` (`role_permissions`), `helmet()`, `1 MB` payload limits, sanitized production error responses, and fail-closed `hmac.compare_digest` internal AI auth.
- **Review Studio & Glossary**: Org/project terminology `glossary_entries` injected into AI Engine prompts, `TranslationQualityValidator` classifying `ERROR`/`WARNING`/`INFO` issues, immutable `ai_translated_text` baseline + `translation_segment_revisions`, and non-destructive version rollback.
- **Observability & Metering**: End-to-end `X-Request-ID` structured JSON logging, idempotent `usage_records`, `/api/v1/metrics` Prometheus endpoint + `infra/monitoring/alerts.yml`, and PostgreSQL `pg_dump`/`pg_restore` DR scripts.
- **Readiness-Only Boundaries**: `sso_config` validates and stores SAML/OIDC/Google/Entra metadata without live IdP assertion exchange; usage metering stores real quantities without inventing pricing or integrating Stripe.

---

## 8. Future Scale Path (Phase 8 — Deferred)

- Replace single BullMQ pipeline with **Apache Kafka** event streams + **Temporal** workflow orchestration for cross-region durable execution.
- Split `apps/ai-engine` into dedicated GPU worker pools on **Kubernetes** with KEDA autoscaling on queue depth.
- Full multi-cluster **OpenTelemetry** tracing stack and managed cloud KMS / external SMTP.
