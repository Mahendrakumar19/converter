'use client';

import { useEffect, useState, type ComponentProps } from 'react';
import { AudioLines, Download, Film, Languages } from 'lucide-react';
import { AiKeysPanel } from '@/components/AiKeysPanel';
import { DubbingStudio } from '@/components/DubbingStudio';
import {
  apiClient,
  type ReviewedDubLine,
  type ReviewedDubState,
} from '@/lib/api-client';

const LABELS: Record<string, string> = {
  video: 'MP4 video',
  audio: 'Fitted WAV',
  natural: 'Natural-pace WAV',
  srt: 'SRT subtitles',
};

export function DubbingWorkspace(props: ComponentProps<typeof DubbingStudio>) {
  const [mode, setMode] = useState<'reviewed' | 'automatic'>('reviewed');
  const mixedSource = props.source === 'hinglish';
  const modes = mixedSource
    ? (['reviewed'] as const)
    : (['reviewed', 'automatic'] as const);
  const activeMode = mixedSource ? 'reviewed' : mode;
  return (
    <section className="studio-panel overflow-hidden">
      <div className="p-4 pb-0 sm:px-5">
        <AiKeysPanel token={props.token} />
      </div>
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-slate-950/45 p-4 sm:px-5">
        <h2 className="flex items-center gap-2.5 text-lg font-semibold tracking-tight text-foreground">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-indigo-950 text-indigo-300">
            <AudioLines className="h-4 w-4" aria-hidden="true" />
          </span>
          Dubbing Studio
        </h2>
        <div
          className="flex max-w-full flex-wrap rounded-lg border border-slate-700 bg-slate-900 p-1"
          aria-label="Dubbing mode"
        >
          {modes.map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={activeMode === item}
              onClick={() => setMode(item)}
              className={`rounded-md px-3 py-2 text-sm ${activeMode === item ? 'bg-indigo-950 font-semibold text-indigo-200' : 'text-slate-300 hover:bg-slate-800'}`}
            >
              {item === 'reviewed' ? 'Corrected dubs' : 'Automatic dubbing'}
            </button>
          ))}
        </div>
      </header>
      <div className="p-4 sm:p-5">
        {activeMode === 'reviewed' ? (
          <ReviewedDubs {...props} />
        ) : (
          <DubbingStudio {...props} />
        )}
      </div>
    </section>
  );
}

function ReviewedDubs({
  token,
  videoId,
  source,
  mayCreate,
  originalAudio,
}: ComponentProps<typeof DubbingStudio>) {
  const [targets, setTargets] = useState<
    Array<{ code: string; label: string }>
  >([]);
  const [configured, setConfigured] = useState(false);
  const [preferred, setPreferred] = useState('hi');
  const [state, setState] = useState<ReviewedDubState>();
  const [lines, setLines] = useState<ReviewedDubLine[]>([]);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const locale = source.toLowerCase().split('-')[0];
  const target = preferred === locale ? 'en' : preferred;
  const rendering =
    state?.latest?.status === 'QUEUED' || state?.latest?.status === 'RENDERING';

  useEffect(() => {
    let active = true;
    apiClient
      .listDubs(token, videoId)
      .then((catalog) => {
        if (!active) return;
        setTargets(catalog.targets.filter(({ code }) => code !== locale));
        setConfigured(catalog.reviewedConfigured ?? catalog.configured);
      })
      .catch((err: Error) => {
        if (active) setError(err.message);
      });
    return () => {
      active = false;
    };
  }, [locale, token, videoId]);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setState(undefined);
    async function load() {
      try {
        const result = await apiClient.reviewedDub(token, videoId, target);
        if (!active) return;
        setState(result);
        if (['QUEUED', 'RENDERING'].includes(result.latest?.status ?? '')) {
          timer = setTimeout(() => void load(), 4000);
        }
      } catch (err) {
        if (active)
          setError(
            err instanceof Error ? err.message : 'Could not load this dub.',
          );
      }
    }
    void load();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [token, videoId, target, revision]);

  async function edit() {
    setBusy(true);
    setError('');
    try {
      setLines(await apiClient.reviewedDubDraft(token, videoId, target));
      setEditing(true);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not load the transcript.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function render() {
    setBusy(true);
    setError('');
    try {
      await apiClient.renderReviewedDub(token, videoId, target, lines);
      setEditing(false);
      setConsent(false);
      setRevision((value) => value + 1);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not queue this dub.',
      );
    } finally {
      setBusy(false);
    }
  }

  const files = state?.downloads ?? [];
  const video = files.find(({ format }) => format === 'video');
  const audio = files.find(({ format }) => format === 'audio');
  const srt = files.find(({ format }) => format === 'srt');

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <label className="text-sm text-slate-300">
          <span className="flex items-center gap-2">
            <Languages className="h-4 w-4 text-indigo-300" /> Dubbing language
          </span>
          <select
            className="studio-field mt-2 w-auto min-w-44"
            value={target}
            disabled={busy}
            onChange={(event) => {
              setPreferred(event.target.value);
              setEditing(false);
              setConsent(false);
              setError('');
            }}
          >
            {targets.map(({ code, label }) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {mayCreate && configured && !editing && (
          <button
            type="button"
            disabled={busy || rendering}
            onClick={() => void edit()}
            className="studio-button-primary"
          >
            {video ? 'Render new version' : 'Review text and render'}
          </button>
        )}
      </div>
      {rendering && (
        <p
          role="status"
          className="rounded-lg bg-indigo-950 p-3 text-sm text-indigo-100"
        >
          Rendering reviewed speech and fitting it to the original timeline…
        </p>
      )}
      {state?.latest?.error && (
        <p role="alert" className="text-sm text-red-300">
          {state.latest.error}
        </p>
      )}
      {video ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <div className="overflow-hidden rounded-xl border border-slate-800 bg-black">
            <video
              aria-label="Corrected dubbed video"
              key={video.url}
              controls
              preload="metadata"
              src={video.url}
              className="aspect-video w-full"
            />
          </div>
          <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4 text-sm text-slate-300">
            <h3 className="font-semibold text-foreground">Compare audio</h3>
            {originalAudio && (
              <div>
                Original
                <audio
                  aria-label="Original audio"
                  controls
                  preload="none"
                  src={originalAudio}
                  className="mt-1 w-full"
                />
              </div>
            )}
            {audio && (
              <div>
                Corrected
                <audio
                  aria-label="Corrected audio"
                  controls
                  preload="none"
                  src={audio.url}
                  className="mt-1 w-full"
                />
              </div>
            )}
            <div className="flex flex-wrap gap-2 pt-1">
              {files.map((file) => (
                <a
                  key={file.format}
                  className="studio-button"
                  href={file.downloadUrl}
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  {LABELS[file.format]}
                </a>
              ))}
            </div>
          </div>
        </div>
      ) : (
        !rendering &&
        !editing && (
          <p className="flex items-center gap-2 rounded-lg border border-dashed border-slate-700 p-4 text-sm text-slate-300">
            <Film className="h-4 w-4 shrink-0 text-indigo-300" />
            {configured
              ? 'No corrected export for this language yet. Review a translation before rendering.'
              : 'Configure a reviewed dubbing provider on the server to generate corrected versions.'}
          </p>
        )
      )}
      {srt && (
        <a
          href={srt.url}
          target="_blank"
          rel="noreferrer"
          className="text-sm text-indigo-300 underline"
        >
          Open subtitles
        </a>
      )}
      {editing && (
        <div className="space-y-4 rounded-xl border border-slate-700 bg-slate-950/60 p-4">
          <p className="text-sm text-slate-300">
            Edit each spoken line. A completed translation fills the draft when
            available. The fitted voice can speak faster to stay on the original
            timeline.
          </p>
          <div className="max-h-96 space-y-4 overflow-auto pr-2">
            {lines.map((line, index) => (
              <label key={line.id} className="block text-sm text-slate-300">
                <span>
                  {line.start.toFixed(2)}–{line.end.toFixed(2)}s · {line.source}
                </span>
                <textarea
                  aria-label={`Reviewed segment ${index + 1}`}
                  rows={2}
                  maxLength={1000}
                  value={line.text}
                  onChange={(event) =>
                    setLines((previous) =>
                      previous.map((draft) =>
                        draft.id === line.id
                          ? { ...draft, text: event.target.value }
                          : draft,
                      ),
                    )
                  }
                  className="mt-1 block w-full rounded-lg border border-slate-700 bg-slate-900 p-2.5 text-foreground"
                />
              </label>
            ))}
          </div>
          <label className="flex items-start gap-2 text-sm text-slate-300">
            <input
              type="checkbox"
              checked={consent}
              onChange={(event) => setConsent(event.target.checked)}
            />
            This video has one speaker, and I have permission to send their
            voice sample to Sarvam.
          </label>
          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => void render()}
              disabled={
                busy ||
                !consent ||
                !lines.length ||
                lines.some((line) => !line.text.trim())
              }
              className="rounded-lg bg-indigo-600 px-4 py-2 text-sm text-white disabled:opacity-50"
            >
              Render approved text
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setEditing(false)}
              className="rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-200"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}
