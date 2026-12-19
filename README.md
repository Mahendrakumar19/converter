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
- **Sarvam AI**: Set `TRANSLATION_PROVIDER=sarvam` and `SARVAM_API_KEY=<key>` in the server-side `.env`, then restart the API and AI engine. The integration uses `sarvam-translate:v1` for English and the 22 scheduled Indian languages. [Sarvam API reference](https://docs.sarvam.ai/api-reference/text/translate-text)

For mixed Hindi-English speech, select **Hinglish (Hindi + English)** when starting transcription. With `SARVAM_API_KEY` set, the audio is sent to Saaras in code-mixed mode. English and the 22 scheduled Indian translation targets use Sarvam for this source, including Hindi localization with Mayura. Open **Corrected dubs** to review and render the translated lines for supported voice targets.

With `REVIEWED_DUBBING_PROVIDER=auto`, corrected dubs try ElevenLabs, then Sarvam when configured. Each fallback renders the full script with one provider. Configure `ELEVENLABS_API_KEY` with Text to Speech and Voices write access to create and delete the temporary voice clone. The default `eleven_v4` model covers Assamese and Marathi. Automatic video dubbing uses the separate Sarvam dubbing service.

- **Translation targets** include Assamese, Bengali, Bodo, Dogri, Gujarati, Hindi, Kannada, Kashmiri, Konkani, Maithili, Malayalam, Manipuri (Meitei), Marathi, Nepali, Odia, Punjabi, Sanskrit, Santali, Sindhi, Tamil, Telugu, Urdu, and the existing international options. Speech transcription uses the language set supported by faster-whisper.

> **Data Flow Note**: When `openai`, `gemini`, or `sarvam` is active, transcript text is sent over HTTPS to the selected provider. Sarvam receives target transcript segments individually and does not use the app's surrounding-context or glossary prompts. Keep provider keys in the server environment.

## Voice-preserving dubbing

Set `SARVAM_API_KEY` on the API server and restart it. After transcription completes, open **Dub in the original voice** on the video page. Choose the target language and speaker count and confirm permission to clone the voices and send the original media to Sarvam. Dubbing uses Sarvam independently of the selected text translation provider.

In **Automatic dubbing**, Sarvam receives the original video and detected source language and performs its own translation. [Sarvam dubbing workflow](https://docs.sarvam.ai/api/api-guides-tutorials/dubbing/overview)

In **Corrected dubs**, review the draft for each transcript segment and render the approved text. A completed Translation Studio version fills the draft when available. The reviewed renderer uses an original voice sample for single-speaker videos and fits the generated segments to their source timestamps. The MP4 contains the replacement voice track. The natural-pace WAV preserves the generated pace and can be longer. The app stores playable video and audio, downloadable subtitles, and the previous version while a new one renders. [Sarvam voice cloning endpoint](https://docs.sarvam.ai/api-reference/voice-cloning/clone)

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
