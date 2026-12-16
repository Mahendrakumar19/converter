/**
 * Phase 2 + Phase 3 End-to-End Integration Verification Script
 * Usage: node scripts/verify-phase3-e2e.mjs <path-to-english-sample.mp4>
 */
import { readFileSync, statSync } from 'fs';
import { basename } from 'path';

const API_BASE = process.env.API_BASE_URL ?? 'http://localhost:4000/api/v1';

async function main() {
  const filePath = process.argv[2];
  if (!filePath) {
    console.error('Usage: node scripts/verify-phase3-e2e.mjs <path-to-sample.mp4>');
    process.exit(1);
  }

  const stat = statSync(filePath);
  const fileBuffer = readFileSync(filePath);
  const filename = basename(filePath);

  console.log('1. Authenticating seeded enterprise user...');
  const loginRes = await fetch(`${API_BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'admin@enterprise-demo.local',
      password: 'AdminDevPassword123!',
    }),
  });
  if (!loginRes.ok) {
    throw new Error(`Login failed: ${loginRes.status} ${await loginRes.text()}`);
  }
  const { accessToken, user } = await loginRes.json();
  console.log(`   Authenticated org=${user.organizationName}`);

  console.log('2. Fetching or creating project...');
  const projListRes = await fetch(`${API_BASE}/projects`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const projList = await projListRes.json();
  const project = projList.data[0];
  if (!project) {
    throw new Error('No seeded project found.');
  }
  console.log(`   Using project=${project.name} (${project.id})`);

  console.log(`3. Initiating Phase 2 upload for ${filename} (${stat.size} bytes)...`);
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

  console.log('4. Uploading MP4 directly to S3/MinIO presigned URL...');
  const putRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': 'video/mp4' },
    body: fileBuffer,
  });
  if (!putRes.ok) {
    throw new Error(`S3 PUT failed: ${putRes.status} ${await putRes.text()}`);
  }

  console.log('5. Completing upload & polling Phase 2 FFprobe + FFmpeg extraction...');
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

  let videoDetail = null;
  for (let i = 0; i < 60; i += 1) {
    const res = await fetch(`${API_BASE}/videos/${mediaAssetId}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    videoDetail = await res.json();
    console.log(`   [Phase 2 poll ${i + 1}] status=${videoDetail.status}`);
    if (videoDetail.status === 'COMPLETED') break;
    if (videoDetail.status === 'FAILED') {
      throw new Error(`Phase 2 failed: ${videoDetail.errorMessage}`);
    }
    await new Promise((r) => setTimeout(r, 2000));
  }

  if (videoDetail?.status !== 'COMPLETED') {
    throw new Error('Phase 2 media ingestion timed out.');
  }

  console.log('   Phase 2 COMPLETED:', {
    durationSeconds: videoDetail.durationSeconds,
    resolution: `${videoDetail.width}x${videoDetail.height}`,
    frameRate: videoDetail.frameRate,
    videoCodec: videoDetail.videoCodec,
    audioCodec: videoDetail.audioCodec,
    extractedAudioStorageKey: videoDetail.extractedAudioStorageKey,
    audioSampleRate: videoDetail.audioSampleRate,
    audioChannels: videoDetail.audioChannels,
  });

  console.log('6. Starting Phase 3 faster-whisper transcription...');
  const startTxRes = await fetch(`${API_BASE}/videos/${mediaAssetId}/transcribe`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({}),
  });
  if (startTxRes.status !== 202) {
    throw new Error(`Start transcription failed: ${startTxRes.status} ${await startTxRes.text()}`);
  }
  const startTxPayload = await startTxRes.json();
  console.log(`   Transcription workflow=${startTxPayload.workflow.id} status=${startTxPayload.workflow.status}`);

  console.log('7. Verifying duplicate job prevention...');
  const dupTxRes = await fetch(`${API_BASE}/videos/${mediaAssetId}/transcribe`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({}),
  });
  const dupTxPayload = await dupTxRes.json();
  if (!dupTxPayload.duplicate || dupTxPayload.workflow.id !== startTxPayload.workflow.id) {
    throw new Error('Duplicate transcription prevention failed!');
  }
  console.log('   Duplicate transcription prevented (returned existing workflow).');

  console.log('8. Polling Phase 3 transcription until COMPLETED...');
  let txStatus = null;
  for (let i = 0; i < 180; i += 1) {
    const res = await fetch(`${API_BASE}/videos/${mediaAssetId}/transcription`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    txStatus = await res.json();
    console.log(
      `   [Phase 3 poll ${i + 1}] workflowStatus=${txStatus.workflow?.status} progress=${txStatus.workflow?.progressPercentage}%`,
    );
    if (txStatus.workflow?.status === 'COMPLETED') break;
    if (txStatus.workflow?.status === 'FAILED') {
      throw new Error(`Phase 3 failed: ${txStatus.workflow?.errorMessage}`);
    }
    await new Promise((r) => setTimeout(r, 2500));
  }

  if (txStatus?.workflow?.status !== 'COMPLETED' || !txStatus.transcript) {
    throw new Error('Phase 3 transcription timed out or missing transcript.');
  }

  const transcriptId = txStatus.transcript.id;
  const segRes = await fetch(`${API_BASE}/transcripts/${transcriptId}/segments?page=1&limit=100`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const segData = await segRes.json();

  console.log('9. Verifying cross-tenant isolation...');
  const otherAuthRes = await fetch(`${API_BASE}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: `isolation-${Date.now()}@other-org.local`,
      fullName: 'Other Tenant User',
      password: 'OtherPassword123!',
      organizationName: `Other Tenant ${Date.now()}`,
    }),
  });
  const otherAuth = await otherAuthRes.json();
  const forbiddenVideo = await fetch(`${API_BASE}/videos/${mediaAssetId}`, {
    headers: { Authorization: `Bearer ${otherAuth.accessToken}` },
  });
  const forbiddenTranscript = await fetch(`${API_BASE}/transcripts/${transcriptId}`, {
    headers: { Authorization: `Bearer ${otherAuth.accessToken}` },
  });
  if (forbiddenVideo.status !== 404 || forbiddenTranscript.status !== 404) {
    throw new Error(
      `Tenant isolation leak! videoStatus=${forbiddenVideo.status}, transcriptStatus=${forbiddenTranscript.status}`,
    );
  }
  console.log('   Cross-tenant isolation verified (404 for foreign organization).');

  console.log('10. PHASE 2 + PHASE 3 E2E VERIFICATION SUCCEEDED:');
  console.log({
    mediaAssetId,
    transcriptId,
    detectedLanguage: txStatus.transcript.detectedLanguage,
    languageName: txStatus.transcript.languageName,
    languageConfidence: txStatus.transcript.languageConfidence,
    modelName: txStatus.transcript.modelName,
    modelVersion: txStatus.transcript.modelVersion,
    durationSeconds: txStatus.transcript.durationSeconds,
    processingDurationMs: txStatus.transcript.processingDurationMs,
    wordCount: txStatus.transcript.wordCount,
    segmentCount: segData.data.length,
    sampleSegments: segData.data.slice(0, 3).map((s) => ({
      index: s.segmentIndex,
      start: s.startTime,
      end: s.endTime,
      text: s.text,
      wordsCount: Array.isArray(s.wordsJson) ? s.wordsJson.length : 0,
    })),
    fullText: txStatus.transcript.fullText,
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
