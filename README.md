# Enterprise AI Video Localization & Dubbing SaaS Platform

Production-oriented, multi-tenant platform that ingests source video and generates localized, dubbed, and subtitled versions across 20–50 languages.

## Repository Structure

```text
Video_convert/
├── apps/
│   ├── web/                   # Next.js 15 + TypeScript + Tailwind CSS dashboard & Translation Studio
│   ├── api/                   # NestJS REST API (/api/v1), Auth/RBAC, Prisma, BullMQ orchestrator
│   └── ai-engine/             # Python 3.12 + FastAPI + FFprobe/FFmpeg + faster-whisper + Translation Engine
├── docs/
│   ├── ARCHITECTURE.md        # Service boundaries, communication, storage, transcription & translation
│   ├── ER_DIAGRAM.md          # Normalized PostgreSQL ER diagram & migration tracker
│   └── API_CONTRACTS.md       # /api/v1 REST & internal AI Engine contracts
├── infra/
│   └── postgres/init.sql      # PostgreSQL extensions initialization
├── scripts/
│   ├── verify-phase2-e2e.mjs  # Phase 2 media ingestion E2E verification
│   ├── verify-phase3-e2e.mjs  # Phase 2 + Phase 3 real English MP4 E2E verification
│   └── verify-phase4-e2e.mjs  # Phase 4 English -> Hindi translation E2E verification
├── docker-compose.yml         # Local stack: Postgres, Redis, MinIO, AI Engine, API, Web
├── docker-compose.prod.yml    # Production override hiding internal Postgres/Redis/AI ports
├── .env.example               # Environment variable template
├── DEVELOPMENT.md             # Phased implementation checklist & milestone tracker
└── package.json               # Monorepo workspaces & scripts
```

## Phase 3: faster-whisper Configuration

`apps/ai-engine/requirements-ml.txt` installs `faster-whisper==1.1.0`, `av==13.1.0`, and `requests==2.32.3` into `apps/ai-engine/.venv` (Python 3.12).

- **CPU baseline (safe default)**: `WHISPER_MODEL_SIZE=small`, `WHISPER_DEVICE=cpu`, `WHISPER_COMPUTE_TYPE=int8`
- **GPU execution**: Set `WHISPER_DEVICE=cuda` and `WHISPER_COMPUTE_TYPE=float16` when compatible CUDA/cuDNN libraries are installed (4 GB VRAM such as GTX 1650 is best paired with `tiny`, `base`, or `small`).

## Phase 4: Translation Provider Configuration

Set `TRANSLATION_PROVIDER` and `TRANSLATION_MODEL` in `.env`:
- **Local Ollama (default verified locally)**: `TRANSLATION_PROVIDER=ollama`, `TRANSLATION_MODEL=qwen2.5:3b`, `OLLAMA_BASE_URL=http://127.0.0.1:11434`
- **OpenAI**: `TRANSLATION_PROVIDER=openai`, `TRANSLATION_MODEL=gpt-4o-mini`, `OPENAI_API_KEY=<key>`
- **Google Gemini**: `TRANSLATION_PROVIDER=gemini`, `TRANSLATION_MODEL=gemini-2.5-flash`, `GEMINI_API_KEY=<key>`
- **Supported Language Codes**: `en` → `hi` (Hindi verified end-to-end; `es`, `fr`, `de`, `ja`, `ko`, `ar`, `pt`, `zh-cn` configured in schema/UI, pending per-language quality testing).

> **Data Flow Note**: When `openai` or `gemini` is active, transcript segment text is sent over HTTPS to that provider's API using server-side credentials. Never expose provider keys to `apps/web` or logs.

## Quick Start & Tests

1. Copy `.env.example` to `.env` and configure secrets.
2. **With Docker**:
   ```bash
   docker compose up --build -d postgres redis minio minio-init
   npm run prisma:migrate
   npm run prisma:seed
   docker compose up --build -d ai-engine api web
   ```
3. **E2E Verification & Disaster Recovery**:
   - `node scripts/verify-phase3-e2e.mjs path/to/english-sample.mp4`
   - `node scripts/verify-phase4-e2e.mjs`
   - `node scripts/verify-hardening-e2e.mjs` (Enterprise Hardening security, negative RBAC/tenant isolation, real Ollama + glossary, review/approval/rollback, usage & observability)
   - `.\scripts\backup-postgres.ps1` & `.\scripts\restore-postgres.ps1` (PostgreSQL backup & scratch DR restore)
4. **Tests & Builds**:
   - Backend: `npm --workspace=apps/api run test` & `npm --workspace=apps/api run lint` & `npm --workspace=apps/api run build`
   - Frontend: `npm --workspace=apps/web run test` & `npm --workspace=apps/web run build`
   - AI Engine (unit): `apps/ai-engine/.venv/Scripts/pytest.exe -v apps/ai-engine/tests/test_health.py apps/ai-engine/tests/test_media_ingestion.py apps/ai-engine/tests/test_transcription.py apps/ai-engine/tests/test_translation.py apps/ai-engine/tests/test_hardening_ai.py`
   - AI Engine (real Ollama integration): `apps/ai-engine/.venv/Scripts/pytest.exe -v apps/ai-engine/tests/test_translation_real.py`
5. **Enterprise Documentation**: See [docs/ENTERPRISE_SECURITY.md](docs/ENTERPRISE_SECURITY.md), [docs/ENTERPRISE_READINESS.md](docs/ENTERPRISE_READINESS.md), [docs/DATA_RETENTION.md](docs/DATA_RETENTION.md), [docs/BACKUP_RECOVERY.md](docs/BACKUP_RECOVERY.md), and [docs/USAGE_BILLING.md](docs/USAGE_BILLING.md).
