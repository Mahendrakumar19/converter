# Database Architecture & ER Diagram (PostgreSQL)

## Design Principles

- **Normalized Relational Schema**: All metadata, workflow state, transcripts, segments, translations, voice consent, outputs, QA reports, usage, and audit trails live in PostgreSQL.
- **Zero Media Blobs in DB**: Video, WAV audio, stems, SRT/VTT files, and rendered MP4s are stored in S3-compatible object storage; PostgreSQL stores `storage_bucket`, `storage_key`, `checksum_sha256`, `size_bytes`, and MIME types.
- **Tenant Isolation**: Every tenant-scoped entity includes `organization_id` (`UUID`, foreign key to `organizations.id`) with composite indexes `(organization_id, created_at)` or `(organization_id, id)`.
- **Auditability & Soft Deletion**: Enterprise records retain `created_at`, `updated_at`, and `deleted_at` where retention policies apply.

---

## Entity-Relationship Diagram

```mermaid
erDiagram
    organizations ||--o{ organization_members : "has"
    users ||--o{ organization_members : "belongs to"
    roles ||--o{ organization_members : "assigned"
    roles ||--o{ role_permissions : "grants"
    permissions ||--o{ role_permissions : "mapped"

    organizations ||--o{ projects : "owns"
    users ||--o{ projects : "creates"
    projects ||--o{ media_assets : "contains"
    media_assets ||--o{ workflows : "triggers"
    workflows ||--o{ workflow_tasks : "executes"

    media_assets ||--o{ transcripts : "has"
    languages ||--o{ transcripts : "detected_in"
    transcripts ||--o{ transcript_segments : "splits_into"

    projects ||--o{ speakers : "identifies"
    speakers ||--o{ transcript_segments : "speaks"
    organizations ||--o{ voice_profiles : "owns"
    speakers ||--o| voice_profiles : "maps_to"
    voice_profiles }o--|| languages : "supports"

    transcripts ||--o{ translations : "translated_into"
    languages ||--o{ translations : "target_language"
    translations ||--o{ translation_segments : "contains"
    transcript_segments ||--o{ translation_segments : "source_of"

    translation_segments ||--o{ generated_audio : "synthesizes"
    voice_profiles ||--o{ generated_audio : "voiced_by"
    translations ||--o{ subtitles : "generates"

    workflows ||--o{ render_jobs : "produces"
    languages ||--o{ render_jobs : "renders_for"
    render_jobs ||--o{ output_assets : "outputs"
    render_jobs ||--o| quality_reports : "evaluated_by"

    organizations ||--o{ usage_records : "metered_in"
    organizations ||--o{ audit_logs : "records"
    users ||--o{ audit_logs : "performs"

    organizations {
        uuid id PK
        string name
        string slug UK
        string plan_tier
        string status
        jsonb settings
        timestamp created_at
        timestamp updated_at
    }

    users {
        uuid id PK
        string email UK
        string full_name
        string password_hash
        string oidc_subject
        boolean is_super_admin
        string status
        timestamp created_at
        timestamp updated_at
    }

    roles {
        uuid id PK
        uuid organization_id FK
        string name
        string description
        boolean is_system
    }

    permissions {
        uuid id PK
        string code UK
        string resource
        string action
    }

    role_permissions {
        uuid role_id FK
        uuid permission_id FK
    }

    organization_members {
        uuid id PK
        uuid organization_id FK
        uuid user_id FK
        uuid role_id FK
        timestamp joined_at
    }

    projects {
        uuid id PK
        uuid organization_id FK
        uuid created_by FK
        string name
        text description
        string default_source_language
        jsonb glossary
        string status
        timestamp created_at
        timestamp updated_at
    }

    media_assets {
        uuid id PK
        uuid organization_id FK
        uuid project_id FK
        uuid uploaded_by FK
        string original_filename
        string mime_type
        bigint file_size_bytes
        float duration_seconds
        int width
        int height
        float fps
        string audio_codec
        string video_codec
        string storage_bucket
        string storage_key
        string extracted_audio_key
        string checksum_sha256
        string status
        jsonb metadata
        timestamp created_at
    }

    languages {
        string code PK
        string name
        string native_name
        boolean is_rtl
        boolean supports_asr
        boolean supports_translation
        boolean supports_tts
        boolean is_active
    }

    workflows {
        uuid id PK
        uuid organization_id FK
        uuid project_id FK
        uuid media_asset_id FK
        string source_language_code
        jsonb target_language_codes
        string status
        int progress_percent
        string current_stage
        text error_message
        string idempotency_key UK
        timestamp started_at
        timestamp completed_at
        timestamp created_at
    }

    workflow_tasks {
        uuid id PK
        uuid organization_id FK
        uuid workflow_id FK
        string stage
        string target_language_code
        string status
        int attempt_count
        int max_attempts
        jsonb input_payload
        jsonb output_payload
        text error_message
        timestamp started_at
        timestamp completed_at
    }

    transcripts {
        uuid id PK
        uuid organization_id FK
        uuid media_asset_id FK
        uuid workflow_id FK
        string language_code FK
        float language_confidence
        string model_name
        text full_text
        int word_count
        string status
        timestamp created_at
    }

    transcript_segments {
        uuid id PK
        uuid organization_id FK
        uuid transcript_id FK
        uuid speaker_id FK
        int segment_index
        float start_time_sec
        float end_time_sec
        text text
        float confidence
        jsonb words_json
    }

    speakers {
        uuid id PK
        uuid organization_id FK
        uuid project_id FK
        string label
        string display_name
        string gender_hint
        jsonb embedding_ref
        timestamp created_at
    }

    voice_profiles {
        uuid id PK
        uuid organization_id FK
        uuid speaker_id FK
        string language_code FK
        string provider
        string provider_voice_id
        string display_name
        boolean is_cloned
        boolean consent_verified
        string consent_document_key
        uuid consent_verified_by
        timestamp consent_verified_at
        timestamp created_at
    }

    translations {
        uuid id PK
        uuid organization_id FK
        uuid transcript_id FK
        uuid workflow_id FK
        string target_language_code FK
        string provider
        string status
        uuid reviewed_by
        timestamp reviewed_at
        timestamp created_at
    }

    translation_segments {
        uuid id PK
        uuid organization_id FK
        uuid translation_id FK
        uuid transcript_segment_id FK
        int segment_index
        text source_text
        text translated_text
        text edited_text
        boolean is_approved
    }

    generated_audio {
        uuid id PK
        uuid organization_id FK
        uuid translation_segment_id FK
        uuid voice_profile_id FK
        string storage_key
        float target_duration_sec
        float actual_duration_sec
        float speed_ratio
        string status
        timestamp created_at
    }

    subtitles {
        uuid id PK
        uuid organization_id FK
        uuid translation_id FK
        string language_code
        string format
        string storage_key
        timestamp created_at
    }

    render_jobs {
        uuid id PK
        uuid organization_id FK
        uuid workflow_id FK
        string target_language_code FK
        boolean lip_sync_enabled
        boolean preserve_bgm
        string status
        text error_message
        timestamp started_at
        timestamp completed_at
    }

    output_assets {
        uuid id PK
        uuid organization_id FK
        uuid render_job_id FK
        string asset_type
        string format
        string storage_bucket
        string storage_key
        bigint file_size_bytes
        float duration_seconds
        timestamp created_at
    }

    quality_reports {
        uuid id PK
        uuid organization_id FK
        uuid render_job_id FK
        float overall_score
        int missing_segments_count
        int clipping_events_count
        int overlap_events_count
        boolean subtitle_sync_ok
        boolean video_integrity_ok
        string approval_status
        uuid approved_by
        jsonb findings_json
        timestamp created_at
    }

    usage_records {
        uuid id PK
        uuid organization_id FK
        uuid workflow_id FK
        string metric_type
        float quantity
        string unit
        decimal estimated_cost_usd
        timestamp recorded_at
    }

    audit_logs {
        uuid id PK
        uuid organization_id FK
        uuid user_id FK
        string action
        string resource_type
        uuid resource_id
        string ip_address
        jsonb metadata
        timestamp created_at
    }
```

---

## Core Table Coverage Check

### Phase 2–4 Implemented Migrations (`apps/api/prisma/migrations/`)
- `0001_phase2_core_media_ingestion/migration.sql`: `organizations`, `users`, `roles`, `permissions`, `role_permissions`, `organization_members`, `languages`, `projects`, `media_assets`, `workflows`, `workflow_tasks`, `audit_logs`
- `0002_phase3_transcription/migration.sql`: `transcripts`, `transcript_segments`, `TranscriptStatus` enum, and transcription `WorkflowStatus` states (`DOWNLOADING_AUDIO`, `DETECTING_LANGUAGE`, `TRANSCRIBING`, `SAVING_TRANSCRIPT`)
- `0003_phase4_translation/migration.sql`: `translations`, `translation_segments`, `TranslationStatus` & `TranslationSegmentStatus` enums, and translation `WorkflowStatus` states (`LOADING_TRANSCRIPT`, `PREPARING_CONTEXT`, `TRANSLATING`, `VALIDATING_TRANSLATION`, `SAVING_TRANSLATION`, `CANCELLED`)
- `0004_enterprise_hardening/migration.sql`: `user_sessions`, `auth_tokens`, `organization_invitations`, `project_members`, `glossary_entries`, `translation_segment_revisions`, `translation_comments`, `usage_records`, `ReviewStatus` enum, `organizations.retention_days` / `sso_config`, `users` lockout & email verification columns, `translations` review/validation columns, and `translation_segments.ai_translated_text` backfilled from existing segments.
- Rollback scripts available in each migration folder (`down.sql`).

### Full 22-Table Target ER Scope
1. `organizations`
2. `users`
3. `roles` (+ `role_permissions` & `organization_members` for normalized RBAC)
4. `permissions`
5. `projects`
6. `media_assets`
7. `languages`
8. `workflows`
9. `workflow_tasks`
10. `transcripts` (Implemented in Phase 3)
11. `transcript_segments` (Implemented in Phase 3 — `words_json` stores word-level timestamps; no speaker IDs until Phase 7)
12. `speakers` (Phase 7)
13. `voice_profiles` (Phase 5)
14. `translations` (Implemented in Phase 4 — versioned per `(source_transcript_id, target_language, version)`)
15. `translation_segments` (Implemented in Phase 4 — preserves immutable `start_time`/`end_time` and `warnings_json`)
16. `generated_audio` (Phase 5)
17. `subtitles` (Phase 6)
18. `render_jobs` (Phase 6)
19. `output_assets` (Phase 6)
20. `quality_reports` (Phase 7)
21. `usage_records` (Phase 7)
22. `audit_logs`
