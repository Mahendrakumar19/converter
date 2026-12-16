# Enterprise Security Architecture

## Authentication & Session Security

- **Access & Refresh Tokens**: Short-lived JWT access tokens (`15m` default) carry a database session ID (`sid`), verified against PostgreSQL `user_sessions` on every authenticated request via `JwtStrategy`. Opaque high-entropy refresh tokens are SHA-256 hashed at rest in `user_sessions`.
- **Refresh Rotation & Reuse Defense**: `POST /api/v1/auth/refresh` atomically revokes the consumed session and issues a rotated refresh token. Replaying any previously rotated/revoked refresh token immediately revokes all active sessions for that user and writes an `AUTH_REFRESH_REUSE_DETECTED` audit record.
- **Brute-Force Account Lockout & Throttling**: Repeated failed logins (`AUTH_LOCKOUT_THRESHOLD=5`) lock the account for `AUTH_LOCKOUT_MINUTES=15` (HTTP `423`). Sensitive auth routes apply stricter `@Throttle` limits (`register`, `login`, `forgot-password`).
- **Password Reset & Email Verification**: Single-use SHA-256 hashed tokens stored in `auth_tokens` (`30m` expiry). Password reset revokes all active user sessions. No external SMTP provider is bundled; dev token emission is controlled strictly by `AUTH_EXPOSE_DEV_TOKENS=true` and is forcibly disabled when `NODE_ENV=production`.

## Authorization & Multi-Tenant Isolation

- **Database-Backed RBAC**: `PermissionsGuard` (`@RequirePermissions(...)`) enforces fine-grained permissions resolved live from `organization_members` -> `roles` -> `role_permissions` -> `permissions` (roles: `ORGANIZATION_OWNER`, `ORGANIZATION_ADMIN`, `PROJECT_MANAGER`, `TRANSLATOR`, `REVIEWER`, `MEMBER`, `VIEWER`, `Organization Admin`, plus custom roles).
- **Strict Tenant Isolation**: `TenantGuard` rejects mismatched `X-Organization-Id` headers (`403 CROSS_TENANT_ACCESS_DENIED`), and every service query scopes reads/writes/deletes by authenticated `user.organizationId`. Cross-tenant resource lookups return `404` or `403`.

## HTTP, Storage & Internal Service Hardening

- **HTTP Controls**: `helmet()` security headers, `1 MB` JSON/URL-encoded request body limits (`main.ts`), `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true })`, sanitized production `500` error envelopes, and Swagger disabled by default in production (`SWAGGER_ENABLED=false`).
- **Startup Secret Check**: `validateProductionSecrets()` fails fast in `NODE_ENV=production` if `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `AI_ENGINE_INTERNAL_TOKEN`, or `S3_SECRET_KEY` remain default or empty.
- **Internal AI Engine Auth**: FastAPI `verify_internal_token()` uses `hmac.compare_digest` and fails closed (`503 INTERNAL_AUTH_NOT_CONFIGURED`) outside `APP_ENV=test` if `AI_ENGINE_INTERNAL_TOKEN` is unset.
- **Private Object Storage**: RustFS/S3 objects are tenant-scoped (`organizations/{orgId}/projects/{projectId}/...`) and served strictly through short-lived presigned URLs (`S3_PRESIGN_EXPIRY_SECONDS=900`).

## External AI Provider Data Flow Notice

- Depending on `TRANSLATION_PROVIDER`, source transcript text segments, adjacent context lines, and active glossary terms may be transmitted over HTTPS to external providers (`openai` or `gemini`), or processed completely locally when `TRANSLATION_PROVIDER=ollama` (`http://127.0.0.1:11434`).
- `faster-whisper` ASR executes locally in Python with no external audio upload.
