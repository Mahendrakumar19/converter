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
import { DubbingWorkspace } from '@/components/DubbingWorkspace';
import { StudioBrand } from '@/components/StudioBrand';
import { ThemeToggle } from '@/components/ThemeToggle';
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
  { value: 'hinglish', label: 'Hinglish (Hindi + English)' },
  { value: 'en', label: 'English (en)' },
  { value: 'hi', label: 'Hindi (hi)' },
  { value: 'as', label: 'Assamese (as)' },
  { value: 'bn', label: 'Bengali (bn)' },
  { value: 'gu', label: 'Gujarati (gu)' },
  { value: 'kn', label: 'Kannada (kn)' },
  { value: 'ml', label: 'Malayalam (ml)' },
  { value: 'mr', label: 'Marathi (mr)' },
  { value: 'ne', label: 'Nepali (ne)' },
  { value: 'pa', label: 'Punjabi (pa)' },
  { value: 'sa', label: 'Sanskrit (sa)' },
  { value: 'sd', label: 'Sindhi (sd)' },
  { value: 'ta', label: 'Tamil (ta)' },
  { value: 'te', label: 'Telugu (te)' },
  { value: 'ur', label: 'Urdu (ur)' },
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
            ? [
                'translations:create',
                'translations:read',
                'translations:edit',
                'translations:review',
                'translations:approve',
              ]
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
  const waitingForDecodeProgress =
    transcriptionWorkflow?.status === 'TRANSCRIBING' &&
    transcriptionWorkflow.progressPercentage <= 75;

  return (
    <div className="min-h-screen text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/80">
        <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-7">
          <Link href="/" aria-label="VoxScale home">
            <StudioBrand />
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <ThemeToggle />
            <Link href="/" className="studio-button">
              <ArrowLeft className="h-4 w-4" />
              Back to library
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1280px] space-y-5 px-4 py-5 sm:px-7 sm:py-7">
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
              <section className="studio-hero rounded-2xl border border-indigo-800/60 p-5 sm:p-7">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-indigo-950 text-indigo-300">
                    <Film size={18} aria-hidden="true" />
                  </span>
                  <ProcessingStatusBadge status={video.status} />
                </div>
                <h1 className="mt-3 break-words text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
                  {video.originalFilename}
                </h1>
                <nav
                  aria-label="On this video"
                  className="mt-4 flex flex-wrap gap-2"
                >
                  <a className="studio-button" href="#source-preview">
                    Preview
                  </a>
                  <a className="studio-button" href="#transcription">
                    Transcription
                  </a>
                  {transcript?.status === 'COMPLETED' && authToken && (
                    <>
                      <a className="studio-button" href="#translation">
                        Translation
                      </a>
                      <a className="studio-button-primary" href="#dubbing">
                        Dubbing
                      </a>
                    </>
                  )}
                </nav>
              </section>
              <div
                id="source-preview"
                className="grid scroll-mt-4 gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(250px,1fr)]"
              >
                <section className="studio-panel min-w-0 overflow-hidden p-3 sm:p-4">
                  <h2 className="px-1 pb-3 text-sm font-semibold text-foreground">
                    Source preview
                  </h2>
                  {video.videoPreviewUrl ? (
                    <video
                      ref={videoRef}
                      controls
                      src={video.videoPreviewUrl}
                      onTimeUpdate={(e) =>
                        setCurrentPlaybackTime(e.currentTarget.currentTime)
                      }
                      className="aspect-video w-full rounded-xl bg-black"
                    />
                  ) : (
                    <div className="flex aspect-video items-center justify-center rounded-xl bg-slate-950 px-4 text-center text-sm text-slate-400">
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

                <section className="studio-panel min-w-0 space-y-4 p-4 sm:p-5">
                  <h2 className="text-base font-semibold tracking-tight text-foreground">
                    Video details
                  </h2>
                  <dl className="divide-y divide-slate-800 text-sm [&>div]:py-2">
                    <MetaRow
                      label="Duration"
                      value={formatDuration(video.durationSeconds)}
                    />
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
                    <MetaRow
                      label="Video Codec"
                      value={video.videoCodec ?? '—'}
                    />
                    <MetaRow
                      label="Audio Codec"
                      value={video.audioCodec ?? '—'}
                    />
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
                        Original audio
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

              <section
                id="transcription"
                className="studio-panel scroll-mt-4 p-4 sm:p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h2 className="text-lg font-semibold tracking-tight text-foreground">
                      Transcription
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-400">
                      Generate a timestamped transcript from the original audio.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Source language override"
                      value={selectedLanguage}
                      disabled={isTranscriptionRunning || startingTranscription}
                      onChange={(e) => setSelectedLanguage(e.target.value)}
                      className="studio-field w-auto"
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
                      className="studio-button-primary"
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
                        {waitingForDecodeProgress
                          ? 'Decoding audio…'
                          : `${transcriptionWorkflow.progressPercentage}%`}
                      </span>
                    </div>
                    <div
                      role="progressbar"
                      aria-label="Transcription progress"
                      aria-valuenow={waitingForDecodeProgress ? undefined : transcriptionWorkflow.progressPercentage}
                      className="h-2 w-full overflow-hidden rounded-full bg-slate-800"
                    >
                      <div
                        className={`h-full transition-all ${waitingForDecodeProgress ? 'motion-safe:animate-pulse' : ''} ${
                          transcriptionWorkflow.status === 'FAILED'
                            ? 'bg-rose-500'
                            : transcriptionWorkflow.status === 'COMPLETED'
                              ? 'bg-emerald-500'
                              : 'bg-indigo-500'
                        }`}
                        style={{
                          width: waitingForDecodeProgress ? '100%' : `${transcriptionWorkflow.progressPercentage}%`,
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
                <div id="translation" className="scroll-mt-4">
                  <TranslationStudio
                    token={authToken}
                    transcript={transcript}
                    currentTime={currentPlaybackTime}
                    permissions={userPermissions}
                    onSeek={handleSeekVideo}
                  />
                </div>
              )}

              {transcript?.status === 'COMPLETED' && authToken && (
                <div id="dubbing" className="scroll-mt-4">
                  <DubbingWorkspace
                    token={authToken}
                    videoId={video.id}
                    source={transcript.detectedLanguage}
                    mayCreate={
                      !userPermissions ||
                      userPermissions.includes('translations:create')
                    }
                    originalAudio={video.extractedAudioUrl}
                  />
                </div>
              )}

              <section className="studio-panel p-4 sm:p-5">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-foreground">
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
