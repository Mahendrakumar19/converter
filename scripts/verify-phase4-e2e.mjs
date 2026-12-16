/**
 * Phase 4 End-to-End Verification Script (English Transcript -> Hindi Translation)
 * Uses the previously verified 60-second English MP4 transcript in PostgreSQL.
 */
const API_BASE = process.env.API_BASE_URL ?? 'http://localhost:4000/api/v1';

async function main() {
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
  const { accessToken } = await loginRes.json();

  console.log('2. Finding completed 60s English MP4 transcript...');
  const videosRes = await fetch(`${API_BASE}/videos?page=1&limit=20&status=COMPLETED`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const videosPayload = await videosRes.json();
  const targetVideo = videosPayload.data.find((v) =>
    v.originalFilename.includes('english-demo-60s'),
  );
  if (!targetVideo) {
    throw new Error('Previously verified english-demo-60s.mp4 not found.');
  }

  const txRes = await fetch(`${API_BASE}/videos/${targetVideo.id}/transcription`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const txPayload = await txRes.json();
  const transcript = txPayload.transcript;
  if (!transcript || transcript.status !== 'COMPLETED') {
    throw new Error('Completed source transcript not found.');
  }
  console.log(
    `   Found transcript=${transcript.id} (${transcript.detectedLanguage}, ${transcript.segmentCount} segments)`,
  );

  const srcSegRes = await fetch(
    `${API_BASE}/transcripts/${transcript.id}/segments?page=1&limit=200`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );
  const srcSegPayload = await srcSegRes.json();

  console.log('3. Starting English -> Hindi (en -> hi) translation...');
  const createRes = await fetch(
    `${API_BASE}/transcripts/${transcript.id}/translations`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ targetLanguage: 'hi' }),
    },
  );
  if (createRes.status !== 202) {
    throw new Error(
      `Create translation failed: ${createRes.status} ${await createRes.text()}`,
    );
  }
  const created = await createRes.json();
  const translationId = created.translation.id;
  console.log(
    `   translationId=${translationId} status=${created.translation.status} duplicate=${created.duplicate}`,
  );

  console.log('4. Verifying duplicate request protection...');
  const dupRes = await fetch(
    `${API_BASE}/transcripts/${transcript.id}/translations`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ targetLanguage: 'hi' }),
    },
  );
  const dupPayload = await dupRes.json();
  if (!dupPayload.duplicate || dupPayload.translation.id !== translationId) {
    throw new Error('Duplicate translation protection failed!');
  }
  console.log('   Duplicate request prevented cleanly.');

  console.log('5. Polling translation workflow until COMPLETED...');
  let detail = null;
  for (let i = 0; i < 120; i += 1) {
    const res = await fetch(`${API_BASE}/translations/${translationId}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    detail = await res.json();
    console.log(
      `   [poll ${i + 1}] status=${detail.status} progress=${detail.workflow?.progressPercentage ?? 0}% (${detail.completedSegments}/${detail.totalSegments})`,
    );
    if (detail.status === 'COMPLETED') break;
    if (detail.status === 'FAILED' || detail.status === 'CANCELLED') {
      throw new Error(`Translation failed: ${detail.errorMessage}`);
    }
    await new Promise((r) => setTimeout(r, 2000));
  }

  if (detail?.status !== 'COMPLETED') {
    throw new Error('Translation timed out.');
  }

  console.log('6. Verifying translated segments, ordering, and unchanged timestamps...');
  const segRes = await fetch(
    `${API_BASE}/translations/${translationId}/segments?page=1&limit=200`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );
  const segPayload = await segRes.json();
  if (segPayload.data.length !== srcSegPayload.data.length) {
    throw new Error(
      `Segment count mismatch: source=${srcSegPayload.data.length}, translated=${segPayload.data.length}`,
    );
  }

  for (let i = 0; i < srcSegPayload.data.length; i += 1) {
    const src = srcSegPayload.data[i];
    const tgt = segPayload.data[i];
    if (
      src.segmentIndex !== tgt.segmentIndex ||
      src.startTime !== tgt.startTime ||
      src.endTime !== tgt.endTime
    ) {
      throw new Error(`Timestamp/order mismatch at index ${i}`);
    }
    if (!tgt.translatedText || tgt.translatedText.trim().length === 0) {
      throw new Error(`Empty translatedText at segment ${i}`);
    }
  }
  console.log('   All 7 segments ordered with unchanged timestamps.');

  console.log('7. Verifying cross-tenant isolation...');
  const otherAuthRes = await fetch(`${API_BASE}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: `tl-isolation-${Date.now()}@other-org.local`,
      fullName: 'Foreign Org User',
      password: 'OtherPassword123!',
      organizationName: `Other Org ${Date.now()}`,
    }),
  });
  const otherAuth = await otherAuthRes.json();
  const foreignGet = await fetch(`${API_BASE}/translations/${translationId}`, {
    headers: { Authorization: `Bearer ${otherAuth.accessToken}` },
  });
  const foreignSegs = await fetch(
    `${API_BASE}/translations/${translationId}/segments`,
    { headers: { Authorization: `Bearer ${otherAuth.accessToken}` } },
  );
  if (foreignGet.status !== 404 || foreignSegs.status !== 404) {
    throw new Error(
      `Tenant isolation leak! status=${foreignGet.status}/${foreignSegs.status}`,
    );
  }
  console.log('   Cross-tenant isolation verified (404 for foreign organization).');

  console.log('8. PHASE 4 FULL E2E VERIFICATION SUCCEEDED:');
  console.log({
    videoId: targetVideo.id,
    transcriptId: transcript.id,
    translationId,
    provider: detail.provider,
    model: detail.model,
    totalSegments: detail.totalSegments,
    completedSegments: detail.completedSegments,
    failedSegments: detail.failedSegments,
    usageMetadata: detail.usageMetadata,
    segments: segPayload.data.map((s) => ({
      index: s.segmentIndex,
      start: s.startTime,
      end: s.endTime,
      status: s.status,
      source: s.sourceText,
      hindi: s.translatedText,
    })),
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
