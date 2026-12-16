'use client';

import { useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileVideo,
  RotateCcw,
  UploadCloud,
  X,
} from 'lucide-react';
import {
  ApiClientError,
  apiClient,
  formatBytes,
  uploadFileWithProgress,
} from '@/lib/api-client';

const ALLOWED_EXTENSIONS = ['mp4', 'mov', 'mkv'];
const MAX_SIZE_BYTES = 2048 * 1024 * 1024; // 2 GB

interface VideoUploaderProps {
  token: string;
  projectId: string | null;
  onUploadCompleted: (mediaAssetId: string) => void;
}

type UploadPhase =
  | 'idle'
  | 'initiating'
  | 'uploading'
  | 'completing'
  | 'done'
  | 'error'
  | 'canceled';

export function VideoUploader({
  token,
  projectId,
  onUploadCompleted,
}: VideoUploaderProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<(() => void) | null>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [phase, setPhase] = useState<UploadPhase>('idle');
  const [progress, setProgress] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  function validateFile(file: File): string | null {
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    if (!ALLOWED_EXTENSIONS.includes(ext)) {
      return `Unsupported file type '.${ext}'. Supported formats: ${ALLOWED_EXTENSIONS.join(', ').toUpperCase()}.`;
    }
    if (file.size <= 0) {
      return 'Selected video file is empty.';
    }
    if (file.size > MAX_SIZE_BYTES) {
      return `File size (${formatBytes(file.size)}) exceeds the 2 GB upload limit.`;
    }
    return null;
  }

  function handleFileSelected(file: File | undefined | null) {
    if (!file) return;
    const validationError = validateFile(file);
    if (validationError) {
      setSelectedFile(null);
      setPhase('error');
      setErrorMessage(validationError);
      return;
    }
    setSelectedFile(file);
    setPhase('idle');
    setProgress(0);
    setErrorMessage(null);
  }

  async function startUpload(fileToUpload?: File) {
    const file = fileToUpload ?? selectedFile;
    if (!file) return;
    if (!projectId) {
      setPhase('error');
      setErrorMessage('Select or create a project before uploading a video.');
      return;
    }

    const validationError = validateFile(file);
    if (validationError) {
      setPhase('error');
      setErrorMessage(validationError);
      return;
    }

    setErrorMessage(null);
    setProgress(0);
    setPhase('initiating');

    try {
      const init = await apiClient.initiateVideoUpload(token, {
        projectId,
        filename: file.name,
        contentType: file.type || 'video/mp4',
        fileSizeBytes: file.size,
      });

      setPhase('uploading');
      const uploadTask = uploadFileWithProgress(
        init.uploadUrl,
        file,
        (pct) => setProgress(pct),
      );
      abortRef.current = uploadTask.abort;
      await uploadTask.promise;
      abortRef.current = null;

      setPhase('completing');
      await apiClient.completeVideoUpload(token, init.mediaAssetId);

      setPhase('done');
      onUploadCompleted(init.mediaAssetId);
    } catch (err) {
      abortRef.current = null;
      if (err instanceof Error && err.message === 'UPLOAD_CANCELED') {
        setPhase('canceled');
        setErrorMessage('Upload canceled by user.');
        return;
      }
      setPhase('error');
      if (err instanceof ApiClientError) {
        setErrorMessage(err.message);
      } else if (err instanceof Error) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage('Unexpected error while uploading video.');
      }
    }
  }

  function handleCancel() {
    abortRef.current?.();
  }

  const isBusy =
    phase === 'initiating' || phase === 'uploading' || phase === 'completing';

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-sm font-semibold text-white">
            Video Upload Center
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Direct-to-storage presigned upload (MP4, MOV, MKV up to 2 GB).
          </p>
        </div>
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          handleFileSelected(e.dataTransfer.files?.[0]);
        }}
        className={`mt-4 flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-8 text-center transition ${
          dragActive
            ? 'border-indigo-500 bg-indigo-950/30'
            : 'border-slate-700 bg-slate-950/60 hover:border-slate-600'
        }`}
      >
        <UploadCloud className="h-8 w-8 text-indigo-400" />
        <p className="mt-2 text-sm font-medium text-slate-200">
          Drag and drop your source video here
        </p>
        <p className="mt-1 text-xs text-slate-400">
          or browse from your computer
        </p>

        <input
          ref={fileInputRef}
          data-testid="video-file-input"
          type="file"
          accept=".mp4,.mov,.mkv,video/mp4,video/quicktime,video/x-matroska"
          className="hidden"
          onChange={(e) => handleFileSelected(e.target.files?.[0])}
        />

        <button
          type="button"
          disabled={isBusy}
          onClick={() => fileInputRef.current?.click()}
          className="mt-4 rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-medium text-white transition hover:bg-slate-700 disabled:opacity-50"
        >
          Browse Files
        </button>
      </div>

      {selectedFile && (
        <div className="mt-4 rounded-lg border border-slate-800 bg-slate-950 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <FileVideo className="h-5 w-5 text-indigo-400" />
              <div>
                <p className="text-sm font-medium text-white">
                  {selectedFile.name}
                </p>
                <p className="text-xs text-slate-400">
                  {formatBytes(selectedFile.size)}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {isBusy && phase === 'uploading' && (
                <button
                  type="button"
                  onClick={handleCancel}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-800 bg-rose-950/60 px-3 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-900/60"
                >
                  <X className="h-3.5 w-3.5" />
                  Cancel
                </button>
              )}

              {!isBusy && phase !== 'done' && (
                <button
                  type="button"
                  onClick={() => void startUpload()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
                >
                  {phase === 'error' || phase === 'canceled' ? (
                    <>
                      <RotateCcw className="h-3.5 w-3.5" />
                      Retry Upload
                    </>
                  ) : (
                    'Upload & Process'
                  )}
                </button>
              )}
            </div>
          </div>

          {(isBusy || phase === 'done') && (
            <div className="mt-3">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>
                  {phase === 'initiating' && 'Initiating secure upload...'}
                  {phase === 'uploading' && `Uploading to storage (${progress}%)`}
                  {phase === 'completing' && 'Verifying object & starting pipeline...'}
                  {phase === 'done' && 'Upload completed — media processing queued'}
                </span>
                <span>{progress}%</span>
              </div>
              <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  role="progressbar"
                  aria-valuenow={progress}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  className={`h-full transition-all ${
                    phase === 'done' ? 'bg-emerald-500' : 'bg-indigo-500'
                  }`}
                  style={{ width: `${progress}%` }}
                />
              </div>
            </div>
          )}
        </div>
      )}

      {phase === 'done' && (
        <div className="mt-3 flex items-center gap-2 rounded-lg border border-emerald-800 bg-emerald-950/40 px-3 py-2 text-xs text-emerald-200">
          <CheckCircle2 className="h-4 w-4 text-emerald-400" />
          Video uploaded and queued for FFprobe validation and FFmpeg audio extraction.
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="mt-3 flex items-center gap-2 rounded-lg border border-rose-800 bg-rose-950/60 px-3 py-2 text-xs text-rose-200"
        >
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
          <span>{errorMessage}</span>
        </div>
      )}
    </section>
  );
}
