# Usage Metering & Billing Foundation

## Architecture

- Usage events are recorded idempotently into PostgreSQL `usage_records` using deterministic `idempotency_key` values (`usage:video_upload:{mediaAssetId}`, `usage:media_video_duration:{mediaAssetId}`, `usage:media_audio_duration:{mediaAssetId}`, `usage:transcription_minutes:{workflowId}`, `usage:tx_chars:{translationId}`, `usage:tx_in_tokens:{translationId}`, `usage:tx_out_tokens:{translationId}`).
- Because BullMQ jobs may retry on transient failures, `UsageService.recordIdempotent()` uses `upsert` with an empty `update: {}` so retries never double-count resource consumption.

## Metered Dimensions

| Resource Type | Operation | Unit | Emitted By |
|---|---|---|---|
| `STORAGE_BYTES` | `UPLOAD` | `BYTES` | `VideosService.completeUpload` |
| `VIDEO_DURATION_SECONDS` | `AUDIO_EXTRACTION` | `SECONDS` | `MediaIngestionProcessor` |
| `AUDIO_DURATION_SECONDS` | `AUDIO_EXTRACTION` | `SECONDS` | `MediaIngestionProcessor` |
| `TRANSCRIPTION_MINUTES` | `TRANSCRIPTION` | `MINUTES` | `TranscriptionProcessor` |
| `TRANSLATION_CHARACTERS` | `TRANSLATION` | `CHARACTERS` | `TranslationProcessor` |
| `TRANSLATION_INPUT_TOKENS` | `TRANSLATION` | `TOKENS` | `TranslationProcessor` |
| `TRANSLATION_OUTPUT_TOKENS` | `TRANSLATION` | `TOKENS` | `TranslationProcessor` |

## Honest Pricing Policy

- `estimated_cost_usd` and `actual_cost_usd` remain `NULL` unless authoritative provider pricing tables or invoice feeds are configured.
- No subscription billing gateway (e.g., Stripe) or automated invoicing is activated in this phase.
