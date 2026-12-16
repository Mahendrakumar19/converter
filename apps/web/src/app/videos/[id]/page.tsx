'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  FileAudio,
  Film,
  Loader2,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { ProcessingStatusBadge } from '@/components/ProcessingStatusBadge';
import { TranscriptViewer } from '@/components/TranscriptViewer';
import { TranslationStudio } from '@/components/TranslationStudio';
import {
  AuthUser,
  MediaAssetItem,
  TranscriptSegmentItem,
  TranscriptSummaryItem,
  WorkflowItem,
  apiClient,
  formatBytes,
  formatDuration,
} from '@/lib/api-client';

const ACTIVE_MEDIA_STATUSES = new Set([
  'PENDING',
  'UPLOADING',
  'UPLOADED',
  'VALIDATING',
  'EXTRACTING_AUDIO',
  'RETRYING',
]);

const ACTIVE_TRANSCRIPTION_STATUSES = new Set([
  'PENDING',
  'QUEUED',
  'DOWNLOADING_AUDIO',
  'DETECTING_LANGUAGE',
  'TRANSCRIBING',
  'SAVING_TRANSCRIPT',
  'RETRYING',
]);

const TASK_LABELS: Record<string, string> = {
  MEDIA_VALIDATION: 'FFprobe Media Validation',
  VIDEO_METADATA_EXTRACTION: 'Video Metadata Extraction',
  AUDIO_EXTRACTION: 'FFmpeg 16kHz Mono Audio Extraction',
  AUDIO_STORAGE: 'Audio Storage in MinIO',
  MEDIA_INGESTION_COMPLETED: 'Media Ingestion Completed',
  TRANSCRIPTION_REQUESTED: 'Transcription Requested',
  LOAD_AUDIO_FROM_MINIO: 'Load WAV Audio from MinIO',
  AUDIO_VALIDATION: 'WAV Audio Validation',
  LOAD_FASTER_WHISPER_MODEL: 'Load faster-whisper Model',
  LANGUAGE_DETECTION: 'Spoken Language Detection',
  SPEECH_RECOGNITION: 'Speech Recognition',
  SEGMENT_TIMESTAMP_GENERATION: 'Segment Timestamps',
  WORD_TIMESTAMP_GENERATION: 'Word Timestamps',
  TRANSCRIPT_PERSISTENCE: 'Save Transcript to PostgreSQL',
  TRANSCRIPTION_COMPLETED: 'Transcription Completed',
};

const SOURCE_LANGUAGE_OPTIONS = [
  { value: 'auto', label: 'Auto-Detect Language' },
  { value: 'en', label: 'English (en)' },
  { value: 'hi', label: 'Hindi (hi)' },
  { value: 'es', label: 'Spanish (es)' },
  { value: 'fr', label: 'French (fr)' },
  { value: 'de', label: 'German (de)' },
  { value: 'ja', label: 'Japanese (ja)' },
];

export default function VideoDetailPage() {
  const params = useParams<{ id: string }>();
  const videoId = params?.id;
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const [video, setVideo] = useState<MediaAssetItem | null>(null);
  const [transcriptionWorkflow, setTranscriptionWorkflow] =
    useState<WorkflowItem | null>(null);
  const [transcript, setTranscript] = useState<TranscriptSummaryItem | null>(
    null,
  );
  const [segments, setSegments] = useState<TranscriptSegmentItem[]>([]);
  const [selectedLanguage, setSelectedLanguage] = useState('auto');
  const [startingTranscription, setStartingTranscription] = useState(false);
  const [transcriptionError, setTranscriptionError] = useState<string | null>(
    null,
  );
  const [currentPlaybackTime, setCurrentPlaybackTime] = useState(0);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [userPermissions, setUserPermissions] = useState<string[] | undefined>(
    undefined,
  );
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchDetail = useCallback(async () => {
    const token = window.sessionStorage.getItem('loc_access_token');
    const savedUser = window.sessionStorage.getItem('loc_user');
    if (savedUser) {
      try {
        const parsed = JSON.parse(savedUser) as AuthUser;
        setUserPermissions(
          parsed.isSuperAdmin
            ? ['translations:create', 'translations:read', 'translations:edit', 'translations:review', 'translations:approve']
            : parsed.permissions,
        );
      } catch {
        // Ignore malformed storage entry
      }
    }
    if (!token || !videoId) {
      setError('Please sign in from the dashboard to view video details.');
      setLoading(false);
      return;
    }
    setAuthToken(token);

    try {
      const [videoData, transcriptionData] = await Promise.all([
        apiClient.getVideo(token, videoId),
        apiClient.getVideoTranscription(token, videoId),
      ]);
      setVideo(videoData);
      setTranscriptionWorkflow(transcriptionData.workflow);
      setTranscript(transcriptionData.transcript);

      if (transcriptionData.transcript?.id) {
        const segRes = await apiClient.getTranscriptSegments(
          token,
          transcriptionData.transcript.id,
          { page: 1, limit: 200 },
        );
        setSegments(segRes.data);
      }

      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load video.');
    } finally {
      setLoading(false);
    }
  }, [videoId]);

  useEffect(() => {
    void fetchDetail();
  }, [fetchDetail]);

  useEffect(() => {
    const mediaActive = video && ACTIVE_MEDIA_STATUSES.has(video.status);
    const txActive =
      transcriptionWorkflow &&
      ACTIVE_TRANSCRIPTION_STATUSES.has(transcriptionWorkflow.status);

    if (!mediaActive && !txActive) {
      return;
    }

    const timer = setInterval(() => {
      void fetchDetail();
    }, 2500);
    return () => clearInterval(timer);
  }, [video, transcriptionWorkflow, fetchDetail]);

  async function handleStartTranscription() {
    const token = window.sessionStorage.getItem('loc_access_token');
    if (!token || !videoId) return;

    setStartingTranscription(true);
    setTranscriptionError(null);
    try {
      const res = await apiClient.startTranscription(
        token,
        videoId,
        selectedLanguage,
      );
      setTranscriptionWorkflow(res.workflow);
      void fetchDetail();
    } catch (err) {
      setTranscriptionError(
        err instanceof Error ? err.message : 'Failed to start transcription.',
      );
    } finally {
      setStartingTranscription(false);
    }
  }

  function handleSeekVideo(timeSeconds: number) {
    setCurrentPlaybackTime(timeSeconds);
    if (videoRef.current) {
      videoRef.current.currentTime = timeSeconds;
      void videoRef.current.play().catch(() => undefined);
    }
  }

  const isTranscriptionRunning =
    transcriptionWorkflow !== null &&
    ACTIVE_TRANSCRIPTION_STATUSES.has(transcriptionWorkflow.status);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/80">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-xs font-medium text-indigo-300 hover:text-indigo-200"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Project Library
          </Link>
          {video && <ProcessingStatusBadge status={video.status} />}
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-6 py-8">
        {loading ? (
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-8 text-center text-sm text-slate-400">
            Loading media asset details...
          </div>
        ) : error ? (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-xl border border-rose-800 bg-rose-950/60 p-4 text-sm text-rose-200"
          >
            <AlertCircle className="h-5 w-5 shrink-0 text-rose-400" />
            <span>{error}</span>
          </div>
        ) : (
          video && (
            <>
              <div className="grid gap-6 lg:grid-cols-3">
                <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 lg:col-span-2">
                  <div className="flex items-center gap-2.5">
                    <Film className="h-5 w-5 text-indigo-400" />
                    <h1 className="truncate text-base font-semibold text-white">
                      {video.originalFilename}
                    </h1>
                  </div>

                  {video.videoPreviewUrl ? (
                    <video
                      ref={videoRef}
                      controls
                      src={video.videoPreviewUrl}
                      onTimeUpdate={(e) =>
                        setCurrentPlaybackTime(e.currentTarget.currentTime)
                      }
                      className="mt-4 aspect-video w-full rounded-lg border border-slate-800 bg-black"
                    />
                  ) : (
                    <div className="mt-4 flex aspect-video items-center justify-center rounded-lg border border-slate-800 bg-slate-950 text-xs text-slate-400">
                      Video preview will appear once upload completes.
                    </div>
                  )}

                  {video.errorMessage && (
                    <div
                      role="alert"
                      className="mt-4 flex items-center gap-2 rounded-lg border border-rose-800 bg-rose-950/60 px-3 py-2 text-xs text-rose-200"
                    >
                      <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
                      <span>{video.errorMessage}</span>
                    </div>
                  )}
                </section>

                <section className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/70 p-5">
                  <h2 className="text-sm font-semibold text-white">
                    Media Technical Metadata
                  </h2>
                  <dl className="space-y-2.5 text-xs">
                    <MetaRow label="Duration" value={formatDuration(video.durationSeconds)} />
                    <MetaRow
                      label="Resolution"
                      value={
                        video.width && video.height
                          ? `${video.width} × ${video.height}`
                          : 'Pending FFprobe'
                      }
                    />
                    <MetaRow
                      label="Frame Rate"
                      value={video.frameRate ? `${video.frameRate} fps` : '—'}
                    />
                    <MetaRow label="Video Codec" value={video.videoCodec ?? '—'} />
                    <MetaRow label="Audio Codec" value={video.audioCodec ?? '—'} />
                    <MetaRow
                      label="File Size"
                      value={formatBytes(video.fileSizeBytes)}
                    />
                    <MetaRow
                      label="Extracted Audio"
                      value={
                        video.extractedAudioStorageKey
                          ? `WAV (${video.audioSampleRate ?? 16000} Hz, ${video.audioChannels ?? 1} ch)`
                          : 'Pending'
                      }
                    />
                  </dl>

                  {video.extractedAudioUrl && (
                    <div className="pt-2">
                      <p className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-emerald-300">
                        <FileAudio className="h-4 w-4" />
                        Extracted Processing Audio
                      </p>
                      <audio
                        controls
                        src={video.extractedAudioUrl}
                        className="w-full"
                      />
                    </div>
                  )}
                </section>
              </div>

              <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h2 className="text-sm font-semibold text-white">
                      AI Speech Recognition (faster-whisper)
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-400">
                      Generates timestamped transcripts from the extracted 16 kHz WAV audio.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Source language override"
                      value={selectedLanguage}
                      disabled={isTranscriptionRunning || startingTranscription}
                      onChange={(e) => setSelectedLanguage(e.target.value)}
                      className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white focus:border-indigo-500 focus:outline-none"
                    >
                      {SOURCE_LANGUAGE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      disabled={
                        video.status !== 'COMPLETED' ||
                        startingTranscription ||
                        isTranscriptionRunning
                      }
                      onClick={() => void handleStartTranscription()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
                    >
                      {startingTranscription || isTranscriptionRunning ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          {transcriptionWorkflow?.status ?? 'Starting...'}
                        </>
                      ) : (
                        <>
                          <Sparkles className="h-3.5 w-3.5" />
                          Start Transcription
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {transcriptionError && (
                  <div
                    role="alert"
                    className="mt-3 flex items-center gap-2 rounded-lg border border-rose-800 bg-rose-950/60 px-3 py-2 text-xs text-rose-200"
                  >
                    <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
                    <span>{transcriptionError}</span>
                  </div>
                )}

                {transcriptionWorkflow && (
                  <div className="mt-4 space-y-3">
                    <div className="flex items-center justify-between text-xs text-slate-300">
                      <span>
                        Workflow Status:{' '}
                        <strong className="font-mono text-indigo-300">
                          {transcriptionWorkflow.status}
                        </strong>
                      </span>
                      <span className="font-mono">
                        {transcriptionWorkflow.progressPercentage}%
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
                      <div
                        className={`h-full transition-all ${
                          transcriptionWorkflow.status === 'FAILED'
                            ? 'bg-rose-500'
                            : transcriptionWorkflow.status === 'COMPLETED'
                              ? 'bg-emerald-500'
                              : 'bg-indigo-500'
                        }`}
                        style={{
                          width: `${transcriptionWorkflow.progressPercentage}%`,
                        }}
                      />
                    </div>
                    {transcriptionWorkflow.errorMessage && (
                      <p className="text-xs text-rose-300">
                        {transcriptionWorkflow.errorMessage}
                      </p>
                    )}
                    <div className="grid gap-2 md:grid-cols-5">
                      {transcriptionWorkflow.tasks.map((task) => (
                        <div
                          key={task.id}
                          className="rounded-lg border border-slate-800 bg-slate-950 p-2.5"
                        >
                          <div className="flex items-center justify-between">
                            <TaskIcon status={task.status} />
                            <span className="text-[10px] font-mono text-slate-400">
                              {task.status}
                            </span>
                          </div>
                          <p className="mt-1.5 text-[11px] font-medium text-slate-200">
                            {TASK_LABELS[task.taskType] ?? task.taskType}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </section>

              {transcript && (
                <TranscriptViewer
                  transcript={transcript}
                  segments={segments}
                  currentTime={currentPlaybackTime}
                  onSeek={handleSeekVideo}
                />
              )}

              {transcript && transcript.status === 'COMPLETED' && authToken && (
                <TranslationStudio
                  token={authToken}
                  transcript={transcript}
                  currentTime={currentPlaybackTime}
                  permissions={userPermissions}
                  onSeek={handleSeekVideo}
                />
              )}

              <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-white">
                    Media Ingestion Pipeline
                  </h2>
                  {video.latestWorkflow && (
                    <span className="text-xs font-mono text-slate-400">
                      Progress: {video.latestWorkflow.progressPercentage}%
                    </span>
                  )}
                </div>

                <div className="mt-4 grid gap-3 md:grid-cols-5">
                  {(video.latestWorkflow?.tasks ?? []).map((task) => (
                    <div
                      key={task.id}
                      className="rounded-lg border border-slate-800 bg-slate-950 p-3"
                    >
                      <div className="flex items-center justify-between">
                        <TaskIcon status={task.status} />
                        <span className="text-[11px] font-mono text-slate-400">
                          {task.status}
                        </span>
                      </div>
                      <p className="mt-2 text-xs font-medium text-slate-200">
                        {TASK_LABELS[task.taskType] ?? task.taskType}
                      </p>
                      {task.errorMessage && (
                        <p className="mt-1 truncate text-[11px] text-rose-400">
                          {task.errorMessage}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            </>
          )
        )}
      </main>
    </div>
  );
}

function MetaRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between border-b border-slate-800/80 pb-2">
      <dt className="text-slate-400">{label}</dt>
      <dd className="font-mono text-slate-200">{value}</dd>
    </div>
  );
}

function TaskIcon({ status }: { status: string }) {
  if (status === 'COMPLETED') {
    return <CheckCircle2 className="h-4 w-4 text-emerald-400" />;
  }
  if (status === 'RUNNING') {
    return <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />;
  }
  if (status === 'FAILED') {
    return <XCircle className="h-4 w-4 text-rose-400" />;
  }
  return <Clock className="h-4 w-4 text-slate-500" />;
}
