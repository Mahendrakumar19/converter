'use client';

import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Languages,
  Search,
} from 'lucide-react';
import {
  TranscriptSegmentItem,
  TranscriptSummaryItem,
  formatTimestamp,
} from '@/lib/api-client';

interface TranscriptViewerProps {
  transcript: TranscriptSummaryItem;
  segments: TranscriptSegmentItem[];
  currentTime?: number;
  onSeek: (timeSeconds: number) => void;
}

export function TranscriptViewer({
  transcript,
  segments,
  currentTime = 0,
  onSeek,
}: TranscriptViewerProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [showWordTimestamps, setShowWordTimestamps] = useState(false);
  const [copied, setCopied] = useState(false);

  const filteredSegments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return segments;
    return segments.filter((seg) => seg.text.toLowerCase().includes(q));
  }, [segments, searchQuery]);

  async function handleCopyTranscript() {
    if (!transcript.fullText) return;
    try {
      await navigator.clipboard.writeText(transcript.fullText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API unavailable in non-HTTPS contexts
    }
  }

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Languages className="h-4 w-4 text-indigo-400" />
            <h2 className="text-sm font-semibold text-foreground">
              Transcript Viewer
            </h2>
            <span className="rounded-full border border-indigo-800 bg-indigo-950/60 px-2.5 py-0.5 text-xs font-medium text-indigo-200">
              {transcript.languageName} ({transcript.detectedLanguage})
            </span>
            {transcript.languageConfidence !== null && (
              <span className="text-xs font-mono text-slate-400">
                {Math.round(transcript.languageConfidence * 100)}% confidence
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Model: <span className="font-mono text-slate-300">{transcript.modelName}</span> ({transcript.modelVersion})
            {transcript.processingDurationMs !== null && (
              <>
                {' '}• Completed in{' '}
                <span className="font-mono text-slate-300">
                  {(transcript.processingDurationMs / 1000).toFixed(2)}s
                </span>
              </>
            )}
            {' '}• {transcript.wordCount} words
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowWordTimestamps((prev) => !prev)}
            className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            {showWordTimestamps ? 'Hide Word Timestamps' : 'Show Word Timestamps'}
          </button>

          <button
            type="button"
            onClick={() => void handleCopyTranscript()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-400" />
                Copied
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                Copy Transcript
              </>
            )}
          </button>
        </div>
      </div>

      {transcript.languageWarning && (
        <div
          role="status"
          className="mt-3 flex items-center gap-2 rounded-lg border border-amber-800 bg-amber-950/50 px-3 py-2 text-xs text-amber-200"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
          <span>{transcript.languageWarning}</span>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
          <input
            type="search"
            aria-label="Search within transcript"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search within transcript..."
            className="w-full rounded-lg border border-slate-700 bg-slate-950 py-1.5 pl-8 pr-3 text-xs text-foreground focus:border-indigo-500 focus:outline-none"
          />
        </div>
        <span className="text-xs text-slate-400">
          Showing {filteredSegments.length} of {segments.length} segments
        </span>
      </div>

      {filteredSegments.length === 0 ? (
        <div className="mt-4 rounded-lg border border-dashed border-slate-800 bg-slate-950/50 p-6 text-center text-xs text-slate-400">
          {segments.length === 0
            ? 'No speech segments were detected in this audio.'
            : 'No transcript segments match your search query.'}
        </div>
      ) : (
        <div className="mt-4 max-h-[420px] space-y-2.5 overflow-y-auto pr-1">
          {filteredSegments.map((seg) => {
            const isActive =
              currentTime >= seg.startTime && currentTime <= seg.endTime;

            return (
              <div
                key={seg.id}
                className={`rounded-lg border p-3 transition ${
                  isActive
                    ? 'border-indigo-500 bg-indigo-950/30'
                    : 'border-slate-800 bg-slate-950/70 hover:border-slate-700'
                }`}
              >
                <div className="flex items-start gap-3">
                  <button
                    type="button"
                    onClick={() => onSeek(seg.startTime)}
                    className="shrink-0 rounded border border-indigo-800/80 bg-indigo-950/60 px-2 py-0.5 font-mono text-[11px] font-medium text-indigo-300 hover:bg-indigo-900/60"
                  >
                    {formatTimestamp(seg.startTime)} – {formatTimestamp(seg.endTime)}
                  </button>
                  <p className="text-sm leading-relaxed text-slate-100">
                    {seg.text}
                  </p>
                </div>

                {showWordTimestamps &&
                  Array.isArray(seg.wordsJson) &&
                  seg.wordsJson.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-slate-800/70 pt-2">
                      {seg.wordsJson.map((word, idx) => (
                        <button
                          key={`${seg.id}-w-${idx}`}
                          type="button"
                          onClick={() => onSeek(word.start)}
                          title={`${formatTimestamp(word.start)} - ${formatTimestamp(word.end)}${word.probability == null ? '' : ` (${Math.round(word.probability * 100)}%)`}`}
                          className="rounded border border-slate-800 bg-slate-900 px-1.5 py-0.5 text-[11px] text-slate-300 hover:border-indigo-700 hover:text-foreground"
                        >
                          {word.word}{' '}
                          <span className="font-mono text-[10px] text-slate-500">
                            {formatTimestamp(word.start)}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
              </div>
            );
          })}
        </div>
      )}

      {transcript.fullText && (
        <div className="mt-4 border-t border-slate-800 pt-3">
          <p className="text-xs font-medium text-slate-400">Full Transcript</p>
          <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed text-slate-300">
            {transcript.fullText}
          </p>
        </div>
      )}
    </section>
  );
}
