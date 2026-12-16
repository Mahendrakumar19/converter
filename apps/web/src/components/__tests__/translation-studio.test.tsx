import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TranslationStudio } from '@/components/TranslationStudio';
import * as apiModule from '@/lib/api-client';

const SAMPLE_TRANSCRIPT: apiModule.TranscriptSummaryItem = {
  id: 'tr-1',
  organizationId: 'org-1',
  projectId: 'proj-1',
  mediaAssetId: 'media-1',
  workflowId: 'wf-1',
  languageCode: 'en',
  detectedLanguage: 'en',
  languageName: 'English',
  languageConfidence: 0.99,
  languageWarning: null,
  modelName: 'faster-whisper-small',
  modelVersion: 'cpu:int8',
  status: 'COMPLETED',
  fullText: 'Welcome to our platform.',
  wordCount: 4,
  durationSeconds: 4.0,
  processingDurationMs: 1200,
  segmentCount: 2,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

const SAMPLE_TRANSLATION: apiModule.TranslationItem = {
  id: 'tl-1',
  organizationId: 'org-1',
  projectId: 'proj-1',
  sourceTranscriptId: 'tr-1',
  workflowId: 'wf-tl-1',
  sourceLanguage: 'en',
  targetLanguage: 'hi',
  provider: 'ollama',
  model: 'qwen2.5:3b',
  version: 1,
  status: 'COMPLETED',
  totalSegments: 2,
  completedSegments: 2,
  failedSegments: 0,
  errorCode: null,
  errorMessage: null,
  usageMetadata: {},
  completedAt: new Date().toISOString(),
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  workflow: {
    id: 'wf-tl-1',
    status: 'COMPLETED',
    progressPercentage: 100,
    errorCode: null,
    errorMessage: null,
    startedAt: null,
    completedAt: null,
    tasks: [],
  },
};

const SAMPLE_SEGMENTS: apiModule.TranslationSegmentItem[] = [
  {
    id: 'ts-1',
    organizationId: 'org-1',
    translationId: 'tl-1',
    sourceTranscriptSegmentId: 's-1',
    segmentIndex: 0,
    sourceText: 'Welcome to our platform.',
    translatedText: 'हमारे प्लेटफॉर्म में आपका स्वागत है।',
    startTime: 0.0,
    endTime: 2.0,
    status: 'COMPLETED',
    warningsJson: [],
    errorMessage: null,
  },
  {
    id: 'ts-2',
    organizationId: 'org-1',
    translationId: 'tl-1',
    sourceTranscriptSegmentId: 's-2',
    segmentIndex: 1,
    sourceText: 'Audio extraction finished.',
    translatedText: 'ऑडियो एक्सट्रैक्शन पूरा हो गया है।',
    startTime: 2.2,
    endTime: 4.0,
    status: 'COMPLETED',
    warningsJson: [],
    errorMessage: null,
  },
];

describe('TranslationStudio', () => {
  it('submits target language translation and displays side-by-side comparison', async () => {
    vi.spyOn(apiModule.apiClient, 'listTranslations')
      .mockResolvedValueOnce({ data: [], meta: { total: 0 } })
      .mockResolvedValueOnce({ data: [SAMPLE_TRANSLATION], meta: { total: 1 } });

    const createSpy = vi
      .spyOn(apiModule.apiClient, 'createTranslation')
      .mockResolvedValue({
        translation: SAMPLE_TRANSLATION,
        workflow: SAMPLE_TRANSLATION.workflow!,
        duplicate: false,
      });

    vi.spyOn(apiModule.apiClient, 'getTranslationSegments').mockResolvedValue({
      data: SAMPLE_SEGMENTS,
      meta: { page: 1, limit: 200, total: 2, totalPages: 1 },
    });

    const onSeek = vi.fn();
    render(
      <TranslationStudio
        token="jwt-token"
        transcript={SAMPLE_TRANSCRIPT}
        onSeek={onSeek}
      />,
    );

    const select = await screen.findByLabelText(/Target language/i);
    fireEvent.change(select, { target: { value: 'hi' } });
    fireEvent.click(
      screen.getByRole('button', { name: /Translate Transcript/i }),
    );

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledWith('jwt-token', 'tr-1', {
        targetLanguage: 'hi',
      });
    });

    expect(
      await screen.findByText('हमारे प्लेटफॉर्म में आपका स्वागत है।'),
    ).toBeInTheDocument();
    expect(screen.getByText('Welcome to our platform.')).toBeInTheDocument();

    // Test search filtering
    fireEvent.change(screen.getByLabelText(/Search translated text/i), {
      target: { value: 'ऑडियो' },
    });
    expect(
      screen.queryByText('Welcome to our platform.'),
    ).not.toBeInTheDocument();
    expect(screen.getByText('Audio extraction finished.')).toBeInTheDocument();

    // Test timestamp click-to-seek
    fireEvent.click(screen.getByRole('button', { name: /0:02.2/i }));
    expect(onSeek).toHaveBeenCalledWith(2.2);
  });

  it('displays failure state and triggers retry', async () => {
    const failedTranslation: apiModule.TranslationItem = {
      ...SAMPLE_TRANSLATION,
      status: 'FAILED',
      completedSegments: 0,
      failedSegments: 2,
      errorMessage: 'Provider timeout',
      workflow: {
        ...SAMPLE_TRANSLATION.workflow!,
        status: 'FAILED',
        progressPercentage: 40,
      },
    };

    vi.spyOn(apiModule.apiClient, 'listTranslations').mockResolvedValue({
      data: [failedTranslation],
      meta: { total: 1 },
    });
    vi.spyOn(apiModule.apiClient, 'getTranslationSegments').mockResolvedValue({
      data: [],
      meta: { page: 1, limit: 200, total: 0, totalPages: 1 },
    });
    const retrySpy = vi
      .spyOn(apiModule.apiClient, 'retryTranslation')
      .mockResolvedValue({
        translation: { ...failedTranslation, status: 'QUEUED' },
        workflow: failedTranslation.workflow!,
      });

    render(
      <TranslationStudio
        token="jwt-token"
        transcript={SAMPLE_TRANSCRIPT}
        onSeek={vi.fn()}
      />,
    );

    expect(await screen.findByText('Provider timeout')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Retry Translation/i }));

    await waitFor(() => {
      expect(retrySpy).toHaveBeenCalledWith('jwt-token', 'tl-1');
    });
  });
});
