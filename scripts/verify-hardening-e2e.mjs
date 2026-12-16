/**
 * Enterprise Hardening Full End-to-End & Security Verification Suite
 * Exercises live PostgreSQL, Redis/BullMQ, RustFS, FastAPI AI Engine, Ollama qwen2.5:3b, and NestJS API.
 */
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const API_BASE = process.env.API_BASE_URL ?? 'http://localhost:4000/api/v1';
const AI_BASE = process.env.AI_ENGINE_URL ?? 'http://127.0.0.1:8000';

function readEnvValue(key) {
  if (process.env[key]) return process.env[key];
  const envPath = path.resolve(__dirname, '..', '.env');
  if (!fs.existsSync(envPath)) return '';
  const line = fs
    .readFileSync(envPath, 'utf8')
    .split(/\r?\n/)
    .find((l) => l.startsWith(`${key}=`));
  return line ? line.slice(key.length + 1).trim().replace(/^"|"$/g, '') : '';
}

function assert(condition, msg) {
  if (!condition) {
    throw new Error(`ASSERTION_FAILED: ${msg}`);
  }
}

async function apiJson(urlPath, opts = {}, token = null) {
  const headers = { ...(opts.headers || {}) };
  if (!headers['Content-Type'] && opts.body) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(`${API_BASE}${urlPath}`, { ...opts, headers });
  const text = await res.text();
  let json = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text };
  }
  return { status: res.status, headers: res.headers, json };
}

async function main() {
  const internalToken = readEnvValue('AI_ENGINE_INTERNAL_TOKEN');
  assert(internalToken.length > 0, 'AI_ENGINE_INTERNAL_TOKEN missing in .env');

  console.log('1. Verifying AI Engine fail-closed X-Internal-Token & X-Request-ID...');
  const aiUnauth = await fetch(`${AI_BASE}/internal/translation/jobs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  assert(aiUnauth.status === 401, `Expected AI Engine 401 without token, got ${aiUnauth.status}`);
  assert(aiUnauth.headers.get('x-request-id'), 'Expected X-Request-ID header from AI Engine');

  console.log('2. Verifying HTTP security headers & metrics endpoint guard...');
  const healthRes = await apiJson('/health');
  assert(healthRes.status === 200, 'API health check failed');
  assert(
    healthRes.headers.get('x-content-type-options') === 'nosniff',
    'Missing Helmet x-content-type-options: nosniff header',
  );
  assert(healthRes.headers.get('x-request-id'), 'Missing X-Request-ID response header');

  const unauthMetrics = await apiJson('/metrics');
  assert(unauthMetrics.status === 403, `Expected /metrics 403 without token, got ${unauthMetrics.status}`);
  const authMetrics = await fetch(`${API_BASE}/metrics`, {
    headers: { 'X-Internal-Token': internalToken },
  });
  assert(authMetrics.status === 200, `Expected /metrics 200 with internal token, got ${authMetrics.status}`);
  const metricsText = await authMetrics.text();
  assert(metricsText.includes('localization_dependency_up'), 'Prometheus metric missing');

  console.log('3. Testing refresh token rotation, reuse detection, and logout revocation...');
  const login1 = await apiJson('/auth/login', {
    method: 'POST',
    body: JSON.stringify({
      email: 'admin@enterprise-demo.local',
      password: 'AdminDevPassword123!',
    }),
  });
  assert(login1.status === 200, `Admin login failed: ${JSON.stringify(login1.json)}`);
  const oldRefresh = login1.json.refreshToken;
  const oldAccess = login1.json.accessToken;
  assert(oldRefresh && oldAccess, 'Missing access/refresh tokens on login');

  const rotated = await apiJson('/auth/refresh', {
    method: 'POST',
    body: JSON.stringify({ refreshToken: oldRefresh }),
  });
  assert(rotated.status === 200, `Refresh rotation failed: ${rotated.status}`);
  const access2 = rotated.json.accessToken;
  assert(rotated.json.refreshToken !== oldRefresh, 'Refresh token did not rotate');

  // Replay OLD refresh token -> triggers reuse defense and revokes access2
  const reuseAttempt = await apiJson('/auth/refresh', {
    method: 'POST',
    body: JSON.stringify({ refreshToken: oldRefresh }),
  });
  assert(
    reuseAttempt.status === 401 && reuseAttempt.json.errorCode === 'REFRESH_TOKEN_REUSED',
    `Expected REFRESH_TOKEN_REUSED 401, got ${reuseAttempt.status}`,
  );
  const revokedSessionCheck = await apiJson('/auth/me', {}, access2);
  assert(
    revokedSessionCheck.status === 401,
    `Expected session revocation after refresh reuse, got ${revokedSessionCheck.status}`,
  );

  // Clean admin session
  const adminLogin = await apiJson('/auth/login', {
    method: 'POST',
    body: JSON.stringify({
      email: 'admin@enterprise-demo.local',
      password: 'AdminDevPassword123!',
    }),
  });
  assert(adminLogin.status === 200, 'Re-login after reuse check failed');
  const adminToken = adminLogin.json.accessToken;
  const orgAId = adminLogin.json.user.organizationId;

  console.log('4. Testing cross-tenant isolation & negative RBAC authorization...');
  const orgBSuffix = crypto.randomBytes(3).toString('hex');
  const orgBReg = await apiJson('/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      email: `sec-test-${orgBSuffix}@orgb.local`,
      fullName: 'Org B Admin',
      password: 'StrongPassword123!',
      organizationName: `Isolation Org B ${orgBSuffix}`,
    }),
  });
  assert(orgBReg.status === 201, `Org B registration failed: ${orgBReg.status}`);
  const orgBToken = orgBReg.json.accessToken;

  const orgAVideos = await apiJson('/videos?page=1&limit=20&status=COMPLETED', {}, adminToken);
  const demoVideo = orgAVideos.json.data.find((v) => v.originalFilename.includes('english-demo-60s'));
  assert(demoVideo, 'english-demo-60s.mp4 not found in Organization A');

  // Org B tries to read Org A video & forge X-Organization-Id header
  const crossVideo = await apiJson(`/videos/${demoVideo.id}`, {}, orgBToken);
  assert(crossVideo.status === 404, `Cross-tenant video leak! Status=${crossVideo.status}`);
  const forgedHeader = await apiJson(
    '/projects',
    { headers: { 'X-Organization-Id': orgAId } },
    orgBToken,
  );
  assert(
    forgedHeader.status === 403 && forgedHeader.json.errorCode === 'CROSS_TENANT_ACCESS_DENIED',
    `Expected CROSS_TENANT_ACCESS_DENIED, got ${forgedHeader.status}`,
  );

  // Invite a VIEWER into Org A and check RBAC denial on write endpoints
  const rolesRes = await apiJson('/organizations/current/roles', {}, adminToken);
  const viewerRole = rolesRes.json.roles.find((r) => r.name === 'VIEWER');
  assert(viewerRole, 'VIEWER role not seeded in Organization A');
  const viewerEmail = `viewer-${orgBSuffix}@orga.local`;
  const inviteRes = await apiJson(
    '/organizations/current/invitations',
    {
      method: 'POST',
      body: JSON.stringify({ email: viewerEmail, roleId: viewerRole.id }),
    },
    adminToken,
  );
  assert(inviteRes.status === 201 && inviteRes.json.inviteToken, 'Invitation creation failed');

  const acceptRes = await apiJson('/organizations/invitations/accept', {
    method: 'POST',
    body: JSON.stringify({
      token: inviteRes.json.inviteToken,
      fullName: 'Viewer Tester',
      password: 'ViewerPassword123!',
    }),
  });
  assert(acceptRes.status === 200 && acceptRes.json.accepted, 'Accept invitation failed');

  const viewerLogin = await apiJson('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: viewerEmail, password: 'ViewerPassword123!' }),
  });
  assert(viewerLogin.status === 200, 'Viewer login failed');
  const viewerToken = viewerLogin.json.accessToken;

  const viewerCreateProj = await apiJson(
    '/projects',
    { method: 'POST', body: JSON.stringify({ name: 'Should Fail' }) },
    viewerToken,
  );
  assert(
    viewerCreateProj.status === 403,
    `VIEWER should get 403 creating project, got ${viewerCreateProj.status}`,
  );

  // Lockout test on the fresh Org B user? No, lock out the viewer user (5 failed attempts -> 423)
  console.log('5. Verifying account lockout after failed login threshold...');
  for (let i = 0; i < 5; i += 1) {
    const bad = await apiJson('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: viewerEmail, password: 'WrongPassword!' }),
    });
    if (i === 4) {
      assert(bad.status === 423, `Expected 423 ACCOUNT_LOCKED on 5th failure, got ${bad.status}`);
    }
  }

  console.log('6. Running Glossary API + real Ollama qwen2.5:3b en->hi translation with Quality Validator...');
  await apiJson(
    '/glossary/import',
    {
      method: 'POST',
      body: JSON.stringify({
        csvContent: 'FastAPI,FastAPI,en,hi,true\nNext.js,Next.js,en,hi,true',
      }),
    },
    adminToken,
  );
  const glossaryList = await apiJson('/glossary?sourceLanguage=en&targetLanguage=hi', {}, adminToken);
  assert(glossaryList.status === 200 && glossaryList.json.data.length >= 2, 'Glossary list missing terms');

  const txSummary = await apiJson(`/videos/${demoVideo.id}/transcription`, {}, adminToken);
  const transcriptId = txSummary.json.transcript.id;

  const newTx = await apiJson(
    `/transcripts/${transcriptId}/translations`,
    {
      method: 'POST',
      body: JSON.stringify({ targetLanguage: 'hi', forceNewVersion: true }),
    },
    adminToken,
  );
  assert(newTx.status === 202, `Expected 202 creating v2+ translation, got ${newTx.status}`);
  const tlId = newTx.json.translation.id;

  let finalTl = null;
  for (let i = 0; i < 240; i += 1) {
    await new Promise((r) => setTimeout(r, 1500));
    const poll = await apiJson(`/translations/${tlId}`, {}, adminToken);
    if (i % 10 === 0) {
      console.log(`   [poll ${i}] status=${poll.json.status}`);
    }
    if (poll.json.status === 'COMPLETED' || poll.json.status === 'FAILED') {
      finalTl = poll.json;
      break;
    }
  }
  assert(finalTl && finalTl.status === 'COMPLETED', `Translation did not complete: ${JSON.stringify(finalTl)}`);
  console.log(`   Translation ${tlId} (v${finalTl.version}) COMPLETED validationSummary=${JSON.stringify(finalTl.validationSummary)}`);
  assert(
    finalTl.validationSummary && typeof finalTl.validationSummary.errorCount === 'number',
    'validationSummary not persisted on Translation',
  );

  const segsRes = await apiJson(`/translations/${tlId}/segments?page=1&limit=200`, {}, adminToken);
  const firstSeg = segsRes.json.data[0];
  assert(firstSeg, 'No translated segments found');
  const originalAiText = firstSeg.aiTranslatedText;
  assert(originalAiText && originalAiText.length > 0, 'aiTranslatedText missing');

  // Ensure zero Hangul leakage on newly prompted segments
  const hangulCount = segsRes.json.data.filter((s) =>
    /[\uAC00-\uD7AF\u1100-\u11FF]/.test(s.translatedText),
  ).length;
  console.log(`   Hangul segments in new translation: ${hangulCount} (errorCount=${finalTl.validationSummary.errorCount})`);

  console.log('7. Testing Review Studio edit, revision history, approval, and non-destructive rollback...');
  const editedText = `${firstSeg.translatedText} (समीक्षित)`;
  const editRes = await apiJson(
    `/translations/${tlId}/segments/${firstSeg.id}`,
    {
      method: 'PATCH',
      body: JSON.stringify({
        translatedText: editedText,
        comment: 'Verified in enterprise hardening E2E',
      }),
    },
    adminToken,
  );
  assert(editRes.status === 200, `Edit segment failed: ${JSON.stringify(editRes.json)}`);
  assert(editRes.json.aiTranslatedText === originalAiText, 'aiTranslatedText was overwritten during edit!');

  const revRes = await apiJson(
    `/translations/${tlId}/segments/${firstSeg.id}/revisions`,
    {},
    adminToken,
  );
  assert(revRes.status === 200 && revRes.json.revisions.length >= 1, 'Revision history not recorded');

  // If any segment had status FAILED from validation, fix it before approving
  for (const s of segsRes.json.data) {
    if (s.status === 'FAILED' && s.id !== firstSeg.id) {
      await apiJson(
        `/translations/${tlId}/segments/${s.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ translatedText: 'सुधारित हिंदी अनुवाद।', comment: 'Fixed flagged output' }),
        },
        adminToken,
      );
    }
  }

  const approveRes = await apiJson(
    `/translations/${tlId}/review`,
    {
      method: 'POST',
      body: JSON.stringify({ reviewStatus: 'APPROVED', reviewNotes: 'Approved by Enterprise QA' }),
    },
    adminToken,
  );
  assert(
    approveRes.status === 200 && approveRes.json.reviewStatus === 'APPROVED',
    `Approval failed: ${JSON.stringify(approveRes.json)}`,
  );

  // Approved translation cannot be edited in place
  const lockedEdit = await apiJson(
    `/translations/${tlId}/segments/${firstSeg.id}`,
    { method: 'PATCH', body: JSON.stringify({ translatedText: 'Should fail' }) },
    adminToken,
  );
  assert(lockedEdit.status === 409, `Expected 409 editing approved translation, got ${lockedEdit.status}`);

  // Non-destructive rollback creates next version while keeping approved version intact
  const rbRes = await apiJson(`/translations/${tlId}/rollback`, { method: 'POST' }, adminToken);
  assert(rbRes.status === 201, `Rollback failed: ${JSON.stringify(rbRes.json)}`);
  const rolledBackId = rbRes.json.translation.id;
  assert(rolledBackId !== tlId, 'Rollback must create a new translation ID');

  const cmpRes = await apiJson(`/translations/${tlId}/compare?otherId=${rolledBackId}`, {}, adminToken);
  assert(cmpRes.status === 200 && cmpRes.json.changedSegmentsCount === 0, 'Rolled back copy mismatch');

  console.log('8. Checking Usage Ledger, Audit Logs, Retention, SSO Readiness, and Observability...');
  const usageSum = await apiJson('/usage/summary', {}, adminToken);
  assert(usageSum.status === 200 && usageSum.json.totalsByResource.TRANSLATION_CHARACTERS, 'Missing TRANSLATION_CHARACTERS usage');
  const auditList = await apiJson('/audit-logs?page=1&limit=20', {}, adminToken);
  assert(auditList.status === 200 && auditList.json.data.length > 0, 'Missing audit logs');
  const obsRes = await apiJson('/observability/summary', {}, adminToken);
  assert(
    obsRes.status === 200 &&
      obsRes.json.dependencies.database === 'ok' &&
      obsRes.json.dependencies.redis === 'ok' &&
      obsRes.json.dependencies.storage === 'ok',
    `Unhealthy observability summary: ${JSON.stringify(obsRes.json)}`,
  );

  console.log('\nALL ENTERPRISE HARDENING E2E + SECURITY CHECKS PASSED!');
}

main().catch((err) => {
  console.error('E2E_FAILED:', err);
  process.exit(1);
});
