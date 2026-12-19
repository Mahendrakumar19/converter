'use client';

import { useEffect, useState } from 'react';
import { apiClient, type DubJob } from '@/lib/api-client';

type Catalog = Awaited<ReturnType<typeof apiClient.listDubs>>;
const EXPORT_LABELS: Record<string, string> = {
  video: 'Video',
  audio: 'Audio',
  srt: 'Subtitles',
};

export function DubbingStudio({
  token,
  videoId,
  source,
  mayCreate,
  originalAudio,
}: {
  token: string;
  videoId: string;
  source: string;
  mayCreate: boolean;
  originalAudio?: string | null;
}) {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [language, setLanguage] = useState('hi');
  const [speakerCount, setSpeakerCount] = useState(1);
  const [consent, setConsent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [detail, setDetail] = useState<DubJob | null>(null);
  const [error, setError] = useState('');
  const targets =
    catalog?.targets.filter(
      ({ code }) => code !== source.toLowerCase().split('-')[0],
    ) ?? [];
  const target = targets.some(({ code }) => code === language)
    ? language
    : targets[0]?.code;
  const selectedId = catalog?.jobs.find((job) => job.target === target)?.id;
  const job =
    detail && detail.id === selectedId
      ? detail
      : catalog?.jobs.find((item) => item.id === selectedId);

  useEffect(() => {
    let active = true;
    apiClient
      .listDubs(token, videoId)
      .then((data) => {
        if (active) setCatalog(data);
      })
      .catch((err: Error) => {
        if (active) setError(err.message);
      });
    return () => {
      active = false;
    };
  }, [token, videoId]);

  useEffect(() => {
    if (!selectedId || !catalog?.configured || submitting) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh(id: string) {
      try {
        const result = await apiClient.getDub(token, videoId, id);
        if (!active) return;
        setDetail(result);
        setError('');
        if (['COMPLETED', 'FAILED', 'STARTING'].includes(result.status)) return;
      } catch (err) {
        if (!active) return;
        setError(
          err instanceof Error
            ? err.message
            : 'Could not read dubbing progress.',
        );
      }
      timer = setTimeout(() => void refresh(id), 10_000);
    }
    void refresh(selectedId);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [catalog?.configured, selectedId, token, videoId, submitting]);

  async function create() {
    if (!target) return;
    setSubmitting(true);
    setError('');
    try {
      const result = await apiClient.createDub(token, videoId, {
        target,
        speakerCount,
        consent,
      });
      setDetail(result);
      setCatalog(
        (current) =>
          current && {
            ...current,
            jobs: [
              ...current.jobs.filter((item) => item.id !== result.id),
              result,
            ],
          },
      );
    } catch (err) {
      const refreshed = await apiClient
        .listDubs(token, videoId)
        .catch(() => null);
      if (refreshed) setCatalog(refreshed);
      setError(err instanceof Error ? err.message : 'Could not start dubbing.');
    } finally {
      setSubmitting(false);
    }
  }

  const dubbedAudio = job?.downloads?.find(
    ({ format }) => format === 'audio',
  )?.url;
  const availableToStart = !job || ['FAILED', 'STARTING'].includes(job.status);

  return (
    <section className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/70 p-5">
      <h2 className="text-sm font-semibold text-foreground">
        Dub in the original voice
      </h2>
      {catalog && !catalog.configured && (
        <p className="text-sm text-amber-300">
          Set SARVAM_API_KEY on the server to enable voice dubbing.
        </p>
      )}
      {catalog?.configured && (
        <>
          <div className="flex flex-wrap items-end gap-4">
            <label className="text-sm text-slate-300">
              Dubbing language
              <select
                className="mt-1 block rounded-md border border-slate-700 bg-slate-950 p-2"
                value={target ?? ''}
                onChange={(event) => setLanguage(event.target.value)}
              >
                {targets.map(({ code, label }) => (
                  <option key={code} value={code}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            {mayCreate && availableToStart && (
              <label className="text-sm text-slate-300">
                Speakers in the original
                <input
                  className="mt-1 block w-24 rounded-md border border-slate-700 bg-slate-950 p-2"
                  type="number"
                  min="1"
                  step="1"
                  value={Number.isNaN(speakerCount) ? '' : speakerCount}
                  onChange={(event) =>
                    setSpeakerCount(event.target.valueAsNumber)
                  }
                />
              </label>
            )}
          </div>
          {mayCreate && availableToStart && (
            <>
              <label className="flex items-start gap-2 text-sm text-slate-300">
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={(event) => setConsent(event.target.checked)}
                />
                <span>
                  I have permission to clone the speakers’ voices and send this
                  video to Sarvam.
                </span>
              </label>
              <button
                type="button"
                onClick={() => void create()}
                disabled={
                  !target ||
                  !consent ||
                  submitting ||
                  !Number.isInteger(speakerCount) ||
                  speakerCount < 1
                }
                className="rounded-md bg-indigo-600 px-4 py-2 text-sm text-white disabled:opacity-50"
              >
                {submitting
                  ? 'Sending original video…'
                  : job?.status === 'STARTING'
                    ? 'Resume dubbing'
                    : 'Generate dubbed video'}
              </button>
            </>
          )}
          {job && (
            <p role="status" className="text-sm text-slate-300">
              {job.status.toLowerCase()}
              {typeof job.progress === 'number' ? ` · ${job.progress}%` : ''}
            </p>
          )}
          {dubbedAudio && (
            <div className="flex flex-wrap gap-4 text-sm text-slate-300">
              {originalAudio && (
                <div>
                  Original audio
                  <audio controls preload="none" src={originalAudio} />
                </div>
              )}
              <div>
                Dubbed audio
                <audio controls preload="none" src={dubbedAudio} />
              </div>
            </div>
          )}
          {!!job?.downloads?.length && (
            <div className="flex flex-wrap gap-4">
              {job.downloads.map(({ format, url }) => (
                <a
                  key={format}
                  className="text-sm text-indigo-300 underline"
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                >
                  Download {EXPORT_LABELS[format] ?? format}
                </a>
              ))}
            </div>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-300">
          {error}
        </p>
      )}
    </section>
  );
}
