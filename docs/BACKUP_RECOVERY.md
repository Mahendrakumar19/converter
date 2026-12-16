# Backup & Disaster Recovery Procedure

## Scope

- **PostgreSQL 16 (`video_localization`)**: Authoritative multi-tenant metadata, RBAC, transcripts, translations, segment revisions, glossary terms, usage ledger, and audit logs.
- **Object Storage (RustFS / S3)**: Private buckets containing original uploaded MP4s and extracted 16 kHz mono WAVs.
- **Configuration**: Environment variables managed outside Git (`.env` / secret vault).

## Automated Backup Script (PostgreSQL Custom Format)

Run cleanly from the repository root using PowerShell:

```powershell
.\scripts\backup-postgres.ps1
```

What it does:
1. Exports a consistent snapshot via `pg_dump.exe -Fc --no-owner --no-acl` into `backups/postgres/video_localization_YYYYMMDD_HHMMSS.dump`.
2. Verifies archive integrity via `pg_restore.exe -l` and prints table-of-contents entry count and file size.

## Scratch & Production Restore Script

Test recovery safely into an isolated scratch database (`video_localization_dr_test`):

```powershell
.\scripts\restore-postgres.ps1 -BackupFile .\backups\postgres\video_localization_YYYYMMDD_HHMMSS.dump -TargetDatabase video_localization_dr_test
```

Safety guards:
- Refuses to target the primary `video_localization` database unless `-AllowPrimaryOverwrite` is explicitly passed.
- Runs post-restore verification queries checking restored organization, translation, and segment row counts.

## Database Migration Rollback

For incremental enterprise hardening changes (`0004_enterprise_hardening`):
- Forward migration: `apps/api/prisma/migrations/0004_enterprise_hardening/migration.sql`
- Rollback SQL: `apps/api/prisma/migrations/0004_enterprise_hardening/down.sql`

> **Note on Object Storage**: In single-node local development (`RustFS` filesystem volume under `%USERPROFILE%\.local\localization-infra\rustfs-data`), sync or snapshot that folder alongside PostgreSQL backups. For managed AWS S3 / Cloudflare R2 production deployments, enable S3 bucket versioning and cross-region replication.
