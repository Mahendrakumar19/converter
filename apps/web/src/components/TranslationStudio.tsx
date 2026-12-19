'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  GitCompare,
  Globe,
  History,
  Info,
  Loader2,
  MessageSquare,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import {
  TranscriptSummaryItem,
  TranslationCommentItem,
  TranslationComparisonResponse,
  TranslationItem,
  TranslationRevisionItem,
  TranslationSegmentItem,
  apiClient,
  formatTimestamp,
} from '@/lib/api-client';

const TARGET_LANGUAGES = [
  { code: 'hi', label: 'Hindi (हिन्दी)' },
  { code: 'as', label: 'Assamese' },
  { code: 'bn', label: 'Bengali' },
  { code: 'brx', label: 'Bodo' },
  { code: 'doi', label: 'Dogri' },
  { code: 'gu', label: 'Gujarati' },
  { code: 'kn', label: 'Kannada' },
  { code: 'ks', label: 'Kashmiri' },
  { code: 'kok', label: 'Konkani' },
  { code: 'mai', label: 'Maithili' },
  { code: 'ml', label: 'Malayalam' },
  { code: 'mni', label: 'Manipuri (Meitei)' },
  { code: 'mr', label: 'Marathi' },
  { code: 'ne', label: 'Nepali' },
  { code: 'or', label: 'Odia' },
  { code: 'pa', label: 'Punjabi' },
  { code: 'sa', label: 'Sanskrit' },
  { code: 'sat', label: 'Santali' },
  { code: 'sd', label: 'Sindhi' },
  { code: 'ta', label: 'Tamil' },
  { code: 'te', label: 'Telugu' },
  { code: 'ur', label: 'Urdu' },
  { code: 'es', label: 'Spanish (Español)' },
  { code: 'fr', label: 'French (Français)' },
  { code: 'de', label: 'German (Deutsch)' },
  { code: 'ja', label: 'Japanese (日本語)' },
  { code: 'ko', label: 'Korean (한국어)' },
  { code: 'ar', label: 'Arabic (العربية)' },
  { code: 'pt', label: 'Portuguese (Português)' },
  { code: 'zh-cn', label: 'Chinese Simplified (简体中文)' },
  { code: 'en', label: 'English' },
];

const ACTIVE_TRANSLATION_STATUSES = new Set([
  'PENDING',
  'QUEUED',
  'LOADING_TRANSCRIPT',
  'PREPARING_CONTEXT',
  'TRANSLATING',
  'VALIDATING_TRANSLATION',
  'SAVING_TRANSLATION',
]);

interface TranslationStudioProps {
  token: string;
  transcript: TranscriptSummaryItem;
  currentTime?: number;
  permissions?: string[];
  onSeek: (timeSeconds: number) => void;
}

export function TranslationStudio({
  token,
  transcript,
  currentTime = 0,
  permissions,
  onSeek,
}: TranslationStudioProps) {
  const canCreate = !permissions || permissions.includes('translations:create');
  const canEdit = !permissions || permissions.includes('translations:edit');
  const canReview = !permissions || permissions.includes('translations:review');
  const canApprove = !permissions || permissions.includes('translations:approve');

  const [preferredTargetLanguage, setTargetLanguage] = useState('hi');
  const sourceLanguage = transcript.detectedLanguage.toLowerCase();
  const availableTargets = TARGET_LANGUAGES.filter(
    (language) => language.code !== sourceLanguage,
  );
  const targetLanguage =
    preferredTargetLanguage === sourceLanguage
      ? (sourceLanguage === 'en' ? 'hi' : 'en')
      : preferredTargetLanguage;
  const [translations, setTranslations] = useState<TranslationItem[]>([]);
  const [selectedTranslationId, setSelectedTranslationId] = useState<string | null>(
    null,
  );
  const [segments, setSegments] = useState<TranslationSegmentItem[]>([]);
  const [comments, setComments] = useState<TranslationCommentItem[]>([]);
  const [loadingTranslations, setLoadingTranslations] = useState(true);
  const [loadingSegments, setLoadingSegments] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [copied, setCopied] = useState(false);

  // Human Review Studio states
  const [editingSegId, setEditingSegId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [editComment, setEditComment] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const [historySegId, setHistorySegId] = useState<string | null>(null);
  const [revisionsData, setRevisionsData] = useState<{
    aiText: string;
    revisions: TranslationRevisionItem[];
  } | null>(null);

  const [reviewNotes, setReviewNotes] = useState('');
  const [newComment, setNewComment] = useState('');

  // Version Comparison state
  const [compareTargetId, setCompareTargetId] = useState<string>('');
  const [comparison, setComparison] =
    useState<TranslationComparisonResponse | null>(null);

  const selectedTranslation = useMemo(
    () => translations.find((t) => t.id === selectedTranslationId) ?? null,
    [translations, selectedTranslationId],
  );

  const loadTranslations = useCallback(async () => {
    if (!token || !transcript.id) return;
    try {
      const res = await apiClient.listTranslations(token, transcript.id);
      setTranslations(res.data);
      setSelectedTranslationId((prev) =>
        prev && res.data.some((t) => t.id === prev)
          ? prev
          : res.data[0]?.id ?? null,
      );
      setError(null);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load translations.',
      );
    } finally {
      setLoadingTranslations(false);
    }
  }, [token, transcript.id]);

  const loadSegments = useCallback(
    async (translationId: string) => {
      setLoadingSegments(true);
      try {
        const res = await apiClient.getTranslationSegments(token, translationId, {
          page: 1,
          limit: 200,
        });
        setSegments(res.data);
        if (typeof apiClient.listTranslationComments === 'function') {
          const commentsRes = await apiClient
            .listTranslationComments(token, translationId)
            .catch(() => ({ data: [] }));
          setComments(commentsRes.data);
        }
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Failed to load translated segments.',
        );
      } finally {
        setLoadingSegments(false);
      }
    },
    [token],
  );

  useEffect(() => {
    void loadTranslations();
  }, [loadTranslations]);

  useEffect(() => {
    setComparison(null);
    setCompareTargetId('');
    setEditingSegId(null);
    setHistorySegId(null);
    if (!selectedTranslationId) {
      setSegments([]);
      setComments([]);
      return;
    }
    void loadSegments(selectedTranslationId);
  }, [selectedTranslationId, selectedTranslation?.status, loadSegments]);

  useEffect(() => {
    const hasActive = translations.some((t) =>
      ACTIVE_TRANSLATION_STATUSES.has(t.status),
    );
    if (!hasActive) return;

    const timer = setInterval(() => {
      void loadTranslations();
    }, 2500);
    return () => clearInterval(timer);
  }, [translations, loadTranslations]);

  async function handleStartTranslation(forceNewVersion = false) {
    setSubmitting(true);
    setError(null);
    setActionNotice(null);
    try {
      const payload = forceNewVersion
        ? { targetLanguage, forceNewVersion: true }
        : { targetLanguage };
      const res = await apiClient.createTranslation(token, transcript.id, payload);
      await loadTranslations();
      setSelectedTranslationId(res.translation.id);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to start translation.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRetry() {
    if (!selectedTranslation) return;
    setError(null);
    try {
      await apiClient.retryTranslation(token, selectedTranslation.id);
      await loadTranslations();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to retry translation.',
      );
    }
  }

  async function handleCancel() {
    if (!selectedTranslation) return;
    setError(null);
    try {
      await apiClient.cancelTranslation(token, selectedTranslation.id);
      await loadTranslations();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to cancel translation.',
      );
    }
  }

  async function handleSaveSegmentEdit(segId: string) {
    if (!selectedTranslation || !editDraft.trim()) return;
    setSavingEdit(true);
    setError(null);
    try {
      await apiClient.editTranslationSegment(token, selectedTranslation.id, segId, {
        translatedText: editDraft.trim(),
        comment: editComment.trim() || undefined,
      });
      setEditingSegId(null);
      setEditComment('');
      setActionNotice('Segment edit saved cleanly; AI baseline preserved.');
      await loadTranslations();
      await loadSegments(selectedTranslation.id);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to save segment edit.',
      );
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleOpenHistory(segId: string) {
    if (!selectedTranslation) return;
    if (historySegId === segId) {
      setHistorySegId(null);
      setRevisionsData(null);
      return;
    }
    try {
      const res = await apiClient.getSegmentRevisions(
        token,
        selectedTranslation.id,
        segId,
      );
      setHistorySegId(segId);
      setRevisionsData({
        aiText: res.segment.aiTranslatedText,
        revisions: res.revisions,
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load segment history.',
      );
    }
  }

  async function handleReviewSegment(
    segId: string,
    reviewStatus: 'APPROVED' | 'NEEDS_REVISION',
  ) {
    if (!selectedTranslation) return;
    setError(null);
    try {
      await apiClient.reviewTranslationSegment(
        token,
        selectedTranslation.id,
        segId,
        {
          reviewStatus,
          flaggedReason:
            reviewStatus === 'NEEDS_REVISION' ? 'Flagged by reviewer' : undefined,
        },
      );
      await loadSegments(selectedTranslation.id);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to update segment review status.',
      );
    }
  }

  async function handleReviewTranslation(
    reviewStatus: 'IN_REVIEW' | 'APPROVED' | 'REJECTED' | 'NEEDS_REVISION',
  ) {
    if (!selectedTranslation) return;
    setError(null);
    setActionNotice(null);
    try {
      await apiClient.reviewTranslation(token, selectedTranslation.id, {
        reviewStatus,
        reviewNotes: reviewNotes.trim() || undefined,
      });
      setActionNotice(`Translation review status updated to ${reviewStatus}.`);
      setReviewNotes('');
      await loadTranslations();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to update review decision.',
      );
    }
  }

  async function handleAddComment(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedTranslation || !newComment.trim()) return;
    try {
      await apiClient.addTranslationComment(token, selectedTranslation.id, {
        body: newComment.trim(),
      });
      setNewComment('');
      await loadSegments(selectedTranslation.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to post comment.');
    }
  }

  async function handleRollbackVersion() {
    if (!selectedTranslation) return;
    setError(null);
    try {
      const res = await apiClient.rollbackTranslation(token, selectedTranslation.id);
      setActionNotice(
        `Created v${res.translation.version} cloned from v${res.restoredFromVersion}.`,
      );
      await loadTranslations();
      setSelectedTranslationId(res.translation.id);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to roll back translation.',
      );
    }
  }

  async function handleCompareVersions(otherId: string) {
    setCompareTargetId(otherId);
    if (!selectedTranslation || !otherId) {
      setComparison(null);
      return;
    }
    try {
      const res = await apiClient.compareTranslations(
        token,
        selectedTranslation.id,
        otherId,
      );
      setComparison(res);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to compare versions.',
      );
    }
  }

  const filteredSegments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return segments;
    return segments.filter(
      (s) =>
        s.translatedText.toLowerCase().includes(q) ||
        s.sourceText.toLowerCase().includes(q),
    );
  }, [segments, searchQuery]);

  async function handleCopyTranslated() {
    const text = segments
      .map((s) => s.translatedText)
      .filter(Boolean)
      .join(' ');
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API unavailable
    }
  }

  const compatibleOtherVersions = useMemo(
    () =>
      selectedTranslation
        ? translations.filter(
            (t) =>
              t.id !== selectedTranslation.id &&
              t.targetLanguage === selectedTranslation.targetLanguage &&
              t.status === 'COMPLETED',
          )
        : [],
    [translations, selectedTranslation],
  );

  const isSelectedActive =
    selectedTranslation !== null &&
    ACTIVE_TRANSLATION_STATUSES.has(selectedTranslation.status);

  const progressPct =
    selectedTranslation?.workflow?.progressPercentage ??
    (selectedTranslation?.status === 'COMPLETED' ? 100 : 0);

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <Globe className="h-4 w-4 text-indigo-400" />
            <h2 className="text-sm font-semibold text-foreground">
              AI Translation & Human Review Studio
            </h2>
            <span className="rounded-full border border-slate-700 bg-slate-800 px-2.5 py-0.5 text-xs text-slate-300">
              Source: {transcript.languageName} ({transcript.detectedLanguage})
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Context-aware localization with script validation, non-destructive edits, revision history, and reviewer approval.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Target language"
            value={targetLanguage}
            onChange={(e) => setTargetLanguage(e.target.value)}
            disabled={submitting || !canCreate}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-foreground focus:border-indigo-500 focus:outline-none"
          >
            {availableTargets.map((lang) => (
              <option key={lang.code} value={lang.code}>
                {lang.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={submitting || transcript.status !== 'COMPLETED' || !canCreate}
            onClick={() => void handleStartTranslation(false)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            {submitting ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Starting...
              </>
            ) : (
              'Translate Transcript'
            )}
          </button>

          {translations.some(
            (t) => t.targetLanguage === targetLanguage && t.status === 'COMPLETED',
          ) &&
            canCreate && (
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleStartTranslation(true)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
              >
                New Version
              </button>
            )}
        </div>
      </div>

      {actionNotice && (
        <div className="mt-3 rounded-lg border border-emerald-800 bg-emerald-950/60 px-3 py-2 text-xs text-emerald-200">
          {actionNotice}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="mt-3 flex items-center gap-2 rounded-lg border border-rose-800 bg-rose-950/60 px-3 py-2 text-xs text-rose-200"
        >
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
          <span>{error}</span>
        </div>
      )}

      {translations.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {translations.map((tl) => (
            <button
              key={tl.id}
              type="button"
              onClick={() => setSelectedTranslationId(tl.id)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                tl.id === selectedTranslationId
                  ? 'border-indigo-500 bg-indigo-950/60 text-indigo-200'
                  : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700'
              }`}
            >
              {tl.sourceLanguage.toUpperCase()} → {tl.targetLanguage.toUpperCase()} (v
              {tl.version}) • {tl.status}
              {tl.reviewStatus ? ` • ${tl.reviewStatus}` : ''}
            </button>
          ))}
        </div>
      )}

      {loadingTranslations ? (
        <div className="mt-4 rounded-lg border border-slate-800 bg-slate-950/50 p-6 text-center text-xs text-slate-400">
          Loading translations...
        </div>
      ) : !selectedTranslation ? (
        <div className="mt-4 rounded-lg border border-dashed border-slate-800 bg-slate-950/50 p-6 text-center text-xs text-slate-400">
          Select a target language (such as Hindi) and click &ldquo;Translate Transcript&rdquo; to begin.
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="rounded-lg border border-slate-800 bg-slate-950 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-semibold text-foreground">
                    {selectedTranslation.sourceLanguage.toUpperCase()} →{' '}
                    {selectedTranslation.targetLanguage.toUpperCase()} (v
                    {selectedTranslation.version})
                  </span>
                  <span className="rounded-full border border-indigo-800 bg-indigo-950/60 px-2 py-0.5 font-mono text-[11px] text-indigo-200">
                    {selectedTranslation.status}
                  </span>
                  {selectedTranslation.reviewStatus && (
                    <span
                      className={`rounded-full border px-2 py-0.5 font-mono text-[11px] ${
                        selectedTranslation.reviewStatus === 'APPROVED'
                          ? 'border-emerald-700 bg-emerald-950/70 text-emerald-300'
                          : selectedTranslation.reviewStatus === 'REJECTED' ||
                              selectedTranslation.reviewStatus === 'NEEDS_REVISION'
                            ? 'border-amber-700 bg-amber-950/70 text-amber-200'
                            : 'border-slate-700 bg-slate-900 text-slate-300'
                      }`}
                    >
                      {selectedTranslation.reviewStatus}
                    </span>
                  )}
                  <span className="font-mono text-slate-400">
                    {selectedTranslation.completedSegments} /{' '}
                    {selectedTranslation.totalSegments} segments
                  </span>
                  {selectedTranslation.failedSegments > 0 && (
                    <span className="text-rose-400">
                      ({selectedTranslation.failedSegments} failed)
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-400">
                  Provider:{' '}
                  <span className="font-mono text-slate-300">
                    {selectedTranslation.provider}
                  </span>{' '}
                  • Model:{' '}
                  <span className="font-mono text-slate-300">
                    {selectedTranslation.model}
                  </span>
                  {selectedTranslation.validationSummary &&
                    typeof selectedTranslation.validationSummary.errorCount ===
                      'number' && (
                      <span className="ml-2 font-mono">
                        • Quality Checks: {selectedTranslation.validationSummary.errorCount}{' '}
                        err / {selectedTranslation.validationSummary.warningCount ?? 0} warn /{' '}
                        {selectedTranslation.validationSummary.infoCount ?? 0} info
                      </span>
                    )}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {isSelectedActive && canCreate && (
                  <button
                    type="button"
                    onClick={() => void handleCancel()}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-800 bg-rose-950/50 px-3 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-900/50"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    Cancel
                  </button>
                )}

                {(selectedTranslation.status === 'FAILED' ||
                  selectedTranslation.status === 'CANCELLED' ||
                  selectedTranslation.failedSegments > 0) &&
                  canCreate && (
                    <button
                      type="button"
                      onClick={() => void handleRetry()}
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-700 bg-amber-950/50 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-900/50"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Retry Translation
                    </button>
                  )}

                {selectedTranslation.status === 'COMPLETED' && canCreate && (
                  <button
                    type="button"
                    onClick={() => void handleRollbackVersion()}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Clone / Rollback v{selectedTranslation.version}
                  </button>
                )}
              </div>
            </div>

            <div className="mt-3">
              <div className="mb-1 flex justify-between text-[11px] text-slate-400">
                <span>Progress</span>
                <span className="font-mono">{progressPct}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  role="progressbar"
                  aria-valuenow={progressPct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  className={`h-full transition-all ${
                    selectedTranslation.status === 'FAILED'
                      ? 'bg-rose-500'
                      : selectedTranslation.status === 'COMPLETED'
                        ? 'bg-emerald-500'
                        : 'bg-indigo-500'
                  }`}
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>

            {selectedTranslation.errorMessage && (
              <p className="mt-2 text-xs text-rose-300">
                {selectedTranslation.errorMessage}
              </p>
            )}

            {selectedTranslation.status === 'COMPLETED' &&
              (canReview || canApprove) && (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-3">
                  <input
                    type="text"
                    value={reviewNotes}
                    onChange={(e) => setReviewNotes(e.target.value)}
                    placeholder="Optional reviewer decision note..."
                    className="min-w-[220px] flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-foreground focus:border-indigo-500 focus:outline-none"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    {canReview && (
                      <button
                        type="button"
                        onClick={() =>
                          void handleReviewTranslation('NEEDS_REVISION')
                        }
                        className="rounded-lg border border-amber-700 bg-amber-950/60 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-900/60"
                      >
                        Request Revision
                      </button>
                    )}
                    {canApprove && (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleReviewTranslation('REJECTED')}
                          className="rounded-lg border border-rose-700 bg-rose-950/60 px-3 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-900/60"
                        >
                          Reject
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleReviewTranslation('APPROVED')}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
                        >
                          <ShieldCheck className="h-3.5 w-3.5" />
                          Approve Translation
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
              <input
                type="search"
                aria-label="Search translated text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search original or translated segments..."
                className="w-full rounded-lg border border-slate-700 bg-slate-950 py-1.5 pl-8 pr-3 text-xs text-foreground focus:border-indigo-500 focus:outline-none"
              />
            </div>

            {compatibleOtherVersions.length > 0 && (
              <div className="flex items-center gap-1.5">
                <GitCompare className="h-3.5 w-3.5 text-slate-400" />
                <select
                  aria-label="Compare translation versions"
                  value={compareTargetId}
                  onChange={(e) => void handleCompareVersions(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-foreground"
                >
                  <option value="">Compare with version...</option>
                  {compatibleOtherVersions.map((v) => (
                    <option key={v.id} value={v.id}>
                      v{v.version} ({v.reviewStatus ?? v.status})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <button
              type="button"
              onClick={() => void handleCopyTranslated()}
              disabled={segments.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  Copied Translation
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Copy Translated Text
                </>
              )}
            </button>
          </div>

          {comparison && (
            <div className="rounded-lg border border-indigo-800/70 bg-indigo-950/20 p-4 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-indigo-200">
                  Version Diff: v{comparison.versionA.version} vs v
                  {comparison.versionB.version} ({comparison.changedSegmentsCount}{' '}
                  segment differences)
                </span>
                <button
                  type="button"
                  onClick={() => setComparison(null)}
                  className="text-slate-400 hover:text-foreground"
                >
                  Close Diff
                </button>
              </div>
              <div className="mt-2 max-h-48 space-y-2 overflow-y-auto">
                {comparison.segments.map((row) => (
                  <div
                    key={row.segmentIndex}
                    className={`rounded border p-2 ${
                      row.differs
                        ? 'border-amber-700/70 bg-amber-950/20'
                        : 'border-slate-800 bg-slate-950/60'
                    }`}
                  >
                    <p className="font-mono text-[10px] text-slate-400">
                      #{row.segmentIndex + 1} ({formatTimestamp(row.startTime)})
                    </p>
                    <p className="text-slate-200">
                      v{comparison.versionA.version}: {row.versionAText}
                    </p>
                    <p className="text-slate-400">
                      v{comparison.versionB.version}: {row.versionBText}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {loadingSegments && segments.length === 0 ? (
            <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-6 text-center text-xs text-slate-400">
              Loading translated segments...
            </div>
          ) : filteredSegments.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-800 bg-slate-950/50 p-6 text-center text-xs text-slate-400">
              {segments.length === 0
                ? 'Translated segments will appear here once processing completes.'
                : 'No segments match your search filter.'}
            </div>
          ) : (
            <div className="max-h-[560px] overflow-y-auto rounded-lg border border-slate-800">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="sticky top-0 border-b border-slate-800 bg-slate-900 text-slate-400">
                  <tr>
                    <th className="w-28 px-3 py-2.5 font-medium">Timestamp</th>
                    <th className="w-1/3 px-3 py-2.5 font-medium">
                      Original ({selectedTranslation.sourceLanguage.toUpperCase()})
                    </th>
                    <th className="px-3 py-2.5 font-medium">
                      Localized & Review ({selectedTranslation.targetLanguage.toUpperCase()})
                    </th>
                    <th className="w-36 px-3 py-2.5 font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80 bg-slate-950/70">
                  {filteredSegments.map((seg) => {
                    const isActive =
                      currentTime >= seg.startTime && currentTime <= seg.endTime;
                    const isEditing = editingSegId === seg.id;
                    const wasEdited =
                      seg.aiTranslatedText &&
                      seg.aiTranslatedText !== seg.translatedText;
                    const issues = Array.isArray(seg.validationIssuesJson)
                      ? seg.validationIssuesJson
                      : [];

                    return (
                      <tr
                        key={seg.id}
                        className={isActive ? 'bg-indigo-950/30' : 'hover:bg-slate-900/40'}
                      >
                        <td className="px-3 py-3 align-top">
                          <button
                            type="button"
                            onClick={() => onSeek(seg.startTime)}
                            className="rounded border border-indigo-800/80 bg-indigo-950/60 px-2 py-0.5 font-mono text-[11px] text-indigo-300 hover:bg-indigo-900/60"
                          >
                            {formatTimestamp(seg.startTime)} –{' '}
                            {formatTimestamp(seg.endTime)}
                          </button>
                          {seg.reviewStatus && (
                            <p className="mt-1 font-mono text-[10px] text-slate-400">
                              {seg.reviewStatus}
                            </p>
                          )}
                        </td>
                        <td className="px-3 py-3 align-top leading-relaxed text-slate-300">
                          {seg.sourceText}
                        </td>
                        <td className="px-3 py-3 align-top leading-relaxed text-slate-100">
                          {isEditing ? (
                            <div className="space-y-2">
                              <textarea
                                rows={2}
                                aria-label="Edit segment translation"
                                value={editDraft}
                                onChange={(e) => setEditDraft(e.target.value)}
                                className="w-full rounded border border-indigo-500 bg-slate-900 px-2.5 py-1.5 text-xs text-foreground focus:outline-none"
                              />
                              <input
                                type="text"
                                value={editComment}
                                onChange={(e) => setEditComment(e.target.value)}
                                placeholder="Reason for manual edit (optional)..."
                                className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-foreground"
                              />
                              <div className="flex gap-2">
                                <button
                                  type="button"
                                  disabled={savingEdit}
                                  onClick={() => void handleSaveSegmentEdit(seg.id)}
                                  className="inline-flex items-center gap-1 rounded bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-indigo-500"
                                >
                                  <Save className="h-3 w-3" />
                                  Save Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingSegId(null)}
                                  className="rounded border border-slate-700 px-2.5 py-1 text-[11px] text-slate-300"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          ) : (
                            <>
                              <p>{seg.translatedText || '—'}</p>
                              {wasEdited && (
                                <p className="mt-1 rounded border border-slate-800 bg-slate-900/70 px-2 py-1 text-[11px] text-slate-400">
                                  Original AI: {seg.aiTranslatedText}
                                </p>
                              )}
                            </>
                          )}

                          {issues.length > 0 ? (
                            <div className="mt-1.5 space-y-1">
                              {issues.map((issue, idx) => (
                                <p
                                  key={idx}
                                  className={`flex items-center gap-1 text-[11px] ${
                                    issue.severity === 'ERROR'
                                      ? 'text-rose-400'
                                      : issue.severity === 'WARNING'
                                        ? 'text-amber-300'
                                        : 'text-sky-300'
                                  }`}
                                >
                                  {issue.severity === 'ERROR' ? (
                                    <AlertCircle className="h-3 w-3 shrink-0" />
                                  ) : issue.severity === 'WARNING' ? (
                                    <AlertTriangle className="h-3 w-3 shrink-0" />
                                  ) : (
                                    <Info className="h-3 w-3 shrink-0" />
                                  )}
                                  <span>
                                    [{issue.severity}] {issue.code}: {issue.message}
                                  </span>
                                </p>
                              ))}
                            </div>
                          ) : (
                            <>
                              {seg.status === 'FLAGGED' &&
                                Array.isArray(seg.warningsJson) &&
                                seg.warningsJson.length > 0 && (
                                  <p className="mt-1 flex items-center gap-1 text-[11px] text-amber-300">
                                    <AlertTriangle className="h-3 w-3 shrink-0" />
                                    {seg.warningsJson.join('; ')}
                                  </p>
                                )}
                              {seg.status === 'FAILED' && seg.errorMessage && (
                                <p className="mt-1 flex items-center gap-1 text-[11px] text-rose-400">
                                  <AlertCircle className="h-3 w-3 shrink-0" />
                                  {seg.errorMessage}
                                </p>
                              )}
                            </>
                          )}

                          {historySegId === seg.id && revisionsData && (
                            <div className="mt-2 rounded border border-slate-800 bg-slate-900/90 p-2 text-[11px]">
                              <p className="font-semibold text-slate-300">
                                Revision History (Original AI preserved):
                              </p>
                              <p className="mt-1 text-slate-400">
                                AI Baseline: {revisionsData.aiText || '—'}
                              </p>
                              {revisionsData.revisions.length === 0 ? (
                                <p className="mt-1 text-slate-500">No manual edits recorded yet.</p>
                              ) : (
                                <ul className="mt-1 space-y-1">
                                  {revisionsData.revisions.map((rev) => (
                                    <li key={rev.id} className="border-t border-slate-800 pt-1 text-slate-300">
                                      <span className="font-mono text-slate-400">
                                        {rev.editor?.fullName ?? 'Editor'} •{' '}
                                        {new Date(rev.createdAt).toLocaleString()}
                                      </span>
                                      : &ldquo;{rev.previousText}&rdquo; → &ldquo;{rev.newText}&rdquo;
                                      {rev.comment && (
                                        <span className="text-slate-400"> ({rev.comment})</span>
                                      )}
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3 align-top">
                          <div className="flex flex-col gap-1">
                            {canEdit &&
                              selectedTranslation.reviewStatus !== 'APPROVED' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingSegId(seg.id);
                                    setEditDraft(seg.translatedText || '');
                                  }}
                                  className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-800"
                                >
                                  <Edit3 className="h-3 w-3" />
                                  Edit
                                </button>
                              )}
                            {canApprove && seg.status !== 'FAILED' && (
                              <button
                                type="button"
                                onClick={() =>
                                  void handleReviewSegment(seg.id, 'APPROVED')
                                }
                                className="inline-flex items-center gap-1 rounded border border-emerald-800 bg-emerald-950/40 px-2 py-1 text-[11px] text-emerald-300 hover:bg-emerald-900/50"
                              >
                                <CheckCircle2 className="h-3 w-3" />
                                Approve
                              </button>
                            )}
                            {canReview && (
                              <button
                                type="button"
                                onClick={() =>
                                  void handleReviewSegment(seg.id, 'NEEDS_REVISION')
                                }
                                className="inline-flex items-center gap-1 rounded border border-amber-800 bg-amber-950/40 px-2 py-1 text-[11px] text-amber-200 hover:bg-amber-900/50"
                              >
                                <AlertTriangle className="h-3 w-3" />
                                Flag
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleOpenHistory(seg.id)}
                              className="inline-flex items-center gap-1 rounded border border-slate-800 bg-slate-950 px-2 py-1 text-[11px] text-slate-400 hover:text-foreground"
                            >
                              <History className="h-3 w-3" />
                              History ({seg._count?.revisions ?? 0})
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {selectedTranslation.status === 'COMPLETED' && (
            <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                <MessageSquare className="h-4 w-4 text-indigo-400" />
                Reviewer Discussion Thread ({comments.length})
              </div>
              {canReview && (
                <form
                  onSubmit={(e) => void handleAddComment(e)}
                  className="mt-2 flex gap-2"
                >
                  <input
                    type="text"
                    value={newComment}
                    onChange={(e) => setNewComment(e.target.value)}
                    placeholder="Add translation review comment..."
                    className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-foreground focus:border-indigo-500 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={!newComment.trim()}
                    className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
                  >
                    Post
                  </button>
                </form>
              )}
              {comments.length > 0 && (
                <ul className="mt-3 space-y-1.5 text-xs">
                  {comments.map((c) => (
                    <li
                      key={c.id}
                      className="rounded border border-slate-800 bg-slate-900/70 px-3 py-2 text-slate-200"
                    >
                      <span className="font-medium text-indigo-300">
                        {c.author?.fullName ?? 'Reviewer'}
                      </span>{' '}
                      <span className="text-[11px] text-slate-500">
                        • {new Date(c.createdAt).toLocaleString()}
                      </span>
                      <p className="mt-0.5 text-slate-300">{c.body}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
