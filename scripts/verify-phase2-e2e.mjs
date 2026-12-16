/**
 * Phase 2 End-to-End Integration Verification Script
 * Usage: node scripts/verify-phase2-e2e.mjs <path-to-sample.mp4>
 * Requires running PostgreSQL, Redis, MinIO, NestJS API (:4000), and AI Engine (:8000).
 */
import { readFileSync, statSync } from 'fs';
import { basename } from 'path';

const API_BASE = process.env.API_BASE_URL ?? 'http://localhost:4000/api/v1';

async function main() {
  const filePath = process.argv[2];
  if (!filePath) {
    console.error('Usage: node scripts/verify-phase2-e2e.mjs <path-to-sample.mp4>');
    process.exit(1);
  }

  const stat = statSync(filePath);
  const fileBuffer = readFileSync(filePath);
  const filename = basename(filePath);

  console.log(`1. Registering / authenticating test organization...`);
  const uniqueEmail = `e2e-${Date.now()}@enterprise-demo.local`;
  const authRes = await fetch(`${API_BASE}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: uniqueEmail,
      fullName: 'E2E Verifier',
      password: 'E2EPassword123!',
      organizationName: `E2E Org ${Date.now()}`,
    }),
  });
  if (!authRes.ok) {
    throw new Error(`Auth failed: ${authRes.status} ${await authRes.text()}`);
  }
  const { accessToken } = await authRes.json();

  console.log('2. Creating project...');
  const projRes = await fetch(`${API_BASE}/projects`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ name: 'Phase 2 E2E Integration' }),
  });
  if (!projRes.ok) {
    throw new Error(`Project creation failed: ${projRes.status}`);
  }
  const project = await projRes.json();

  console.log('3. Initiating video upload...');
  const initRes = await fetch(`${API_BASE}/videos/upload/initiate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      projectId: project.id,
      filename,
      contentType: 'video/mp4',
      fileSizeBytes: stat.size,
    }),
  });
  if (!initRes.ok) {
    throw new Error(`Upload initiate failed: ${initRes.status} ${await initRes.text()}`);
  }
  const { mediaAssetId, uploadUrl, objectKey } = await initRes.json();
  console.log(`   mediaAssetId=${mediaAssetId}, objectKey=${objectKey}`);

  console.log('4. Uploading MP4 directly to MinIO presigned URL...');
  const putRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': 'video/mp4' },
    body: fileBuffer,
  });
  if (!putRes.ok) {
    throw new Error(`MinIO PUT failed: ${putRes.status}`);
  }

  console.log('5. Completing upload & triggering BullMQ workflow...');
  const completeRes = await fetch(`${API_BASE}/videos/upload/complete`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ mediaAssetId }),
  });
  if (!completeRes.ok) {
    throw new Error(`Upload complete failed: ${completeRes.status} ${await completeRes.text()}`);
  }

  console.log('6. Polling until FFprobe + FFmpeg extraction completes...');
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const detailRes = await fetch(`${API_BASE}/videos/${mediaAssetId}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const detail = await detailRes.json();
    console.log(`   [${attempt + 1}] status=${detail.status}`);

    if (detail.status === 'COMPLETED') {
      console.log('7. Media ingestion COMPLETED:', {
        durationSeconds: detail.durationSeconds,
        resolution: `${detail.width}x${detail.height}`,
        videoCodec: detail.videoCodec,
        audioCodec: detail.audioCodec,
        extractedAudioStorageKey: detail.extractedAudioStorageKey,
      });
      return;
    }

    if (detail.status === 'FAILED') {
      throw new Error(`Workflow failed: ${detail.errorMessage}`);
    }

    await new Promise((r) => setTimeout(r, 2000));
  }

  throw new Error('Timed out waiting for media ingestion workflow.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
