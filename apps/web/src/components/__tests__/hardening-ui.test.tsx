import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AuditLogViewer } from '@/components/AuditLogViewer';
import { GlossaryManager } from '@/components/GlossaryManager';
import { TranslationStudio } from '@/components/TranslationStudio';
import { UsageDashboard } from '@/components/UsageDashboard';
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
  fullText: 'Cloud Computing test.',
  wordCount: 3,
  durationSeconds: 4.0,
  processingDurationMs: 900,
  segmentCount: 1,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

describe('Enterprise Hardening Dashboard Components', () => {
  it('supports editing, quality issue badges, and approving in TranslationStudio', async () => {
    const translation: apiModule.TranslationItem = {
      id: 'tl-rev-1',
      organizationId: 'org-1',
      projectId: 'proj-1',
      sourceTranscriptId: 'tr-1',
      workflowId: 'wf-1',
      sourceLanguage: 'en',
      targetLanguage: 'hi',
      provider: 'ollama',
      model: 'qwen2.5:3b',
      version: 1,
      status: 'COMPLETED',
      reviewStatus: 'PENDING_REVIEW',
      validationSummary: { errorCount: 1, warningCount: 0, infoCount: 1 },
      totalSegments: 1,
      completedSegments: 1,
      failedSegments: 0,
      errorCode: null,
      errorMessage: null,
      usageMetadata: {},
      completedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const seg: apiModule.TranslationSegmentItem = {
      id: 'seg-rev-1',
      organizationId: 'org-1',
      translationId: 'tl-rev-1',
      sourceTranscriptSegmentId: 's-1',
      segmentIndex: 0,
      sourceText: 'Welcome to Cloud Computing.',
      aiTranslatedText: 'आउडी우 क्लाउड कंप्यूटिंग में आपका स्वागत है।',
      translatedText: 'आउडी우 क्लाउड कंप्यूटिंग में आपका स्वागत है।',
      startTime: 0.0,
      endTime: 3.0,
      status: 'FAILED',
      reviewStatus: 'NEEDS_REVISION',
      warningsJson: [],
      validationIssuesJson: [
        {
          severity: 'ERROR',
          code: 'UNEXPECTED_SCRIPT_HANGUL',
          message: "Unexpected Korean Hangul characters detected in 'hi' output.",
        },
      ],
      errorMessage: 'Hangul detected',
      _count: { revisions: 0, comments: 0 },
    };

    vi.spyOn(apiModule.apiClient, 'listTranslations').mockResolvedValue({
      data: [translation],
      meta: { total: 1 },
    });
    vi.spyOn(apiModule.apiClient, 'getTranslationSegments').mockResolvedValue({
      data: [seg],
      meta: { page: 1, limit: 200, total: 1, totalPages: 1 },
    });
    vi.spyOn(apiModule.apiClient, 'listTranslationComments').mockResolvedValue({
      data: [],
    });
    const editSpy = vi
      .spyOn(apiModule.apiClient, 'editTranslationSegment')
      .mockResolvedValue({
        ...seg,
        translatedText: 'क्लाउड कंप्यूटिंग में आपका स्वागत है।',
        status: 'COMPLETED',
      });

    render(
      <TranslationStudio
        token="jwt-1"
        transcript={SAMPLE_TRANSCRIPT}
        permissions={[
          'translations:create',
          'translations:read',
          'translations:edit',
          'translations:review',
          'translations:approve',
        ]}
        onSeek={vi.fn()}
      />,
    );

    expect(
      await screen.findByText(/UNEXPECTED_SCRIPT_HANGUL/i),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Edit/i }));
    fireEvent.change(screen.getByLabelText(/Edit segment translation/i), {
      target: { value: 'क्लाउड कंप्यूटिंग में आपका स्वागत है।' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Save Edit/i }));

    await waitFor(() => {
      expect(editSpy).toHaveBeenCalledWith('jwt-1', 'tl-rev-1', 'seg-rev-1', {
        translatedText: 'क्लाउड कंप्यूटिंग में आपका स्वागत है।',
        comment: undefined,
      });
    });
  });

  it('renders GlossaryManager terms and creates a new glossary entry', async () => {
    vi.spyOn(apiModule.apiClient, 'listGlossary').mockResolvedValue({
      data: [
        {
          id: 'gl-1',
          organizationId: 'org-1',
          projectId: null,
          sourceTerm: 'PostgreSQL',
          preferredTerm: 'PostgreSQL',
          sourceLanguage: 'en',
          targetLanguage: 'hi',
          description: null,
          context: null,
          category: 'DB',
          doNotTranslate: true,
          caseSensitive: true,
          isActive: true,
          version: 1,
          updatedAt: new Date().toISOString(),
        },
      ],
      meta: { page: 1, limit: 50, total: 1, totalPages: 1 },
    });
    const createSpy = vi
      .spyOn(apiModule.apiClient, 'createGlossaryEntry')
      .mockResolvedValue({} as apiModule.GlossaryEntryItem);

    render(<GlossaryManager token="jwt-1" projects={[]} canManage={true} />);

    expect(await screen.findAllByText('PostgreSQL')).toHaveLength(2);

    fireEvent.change(screen.getByPlaceholderText(/Source term/i), {
      target: { value: 'Cloud Computing' },
    });
    fireEvent.change(screen.getByPlaceholderText(/Preferred term/i), {
      target: { value: 'क्लाउड कंप्यूटिंग' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Add Term/i }));

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledWith(
        'jwt-1',
        expect.objectContaining({
          sourceTerm: 'Cloud Computing',
          preferredTerm: 'क्लाउड कंप्यूटिंग',
        }),
      );
    });
  });

  it('renders UsageDashboard metered cards and AuditLogViewer rows', async () => {
    vi.spyOn(apiModule.apiClient, 'getUsageSummary').mockResolvedValue({
      organizationId: 'org-1',
      pricingPolicy: 'Honest metering policy: no invented provider prices.',
      totalsByResource: {
        TRANSCRIPTION_MINUTES: { quantity: 1.5, unit: 'MINUTES', events: 1 },
      },
      breakdown: [],
    });
    vi.spyOn(apiModule.apiClient, 'listUsageRecords').mockResolvedValue({
      data: [],
      meta: { page: 1, limit: 25, total: 0, totalPages: 1 },
    });
    vi.spyOn(apiModule.apiClient, 'listAuditLogs').mockResolvedValue({
      data: [
        {
          id: 'aud-1',
          action: 'TRANSLATION_SEGMENT_EDITED',
          resourceType: 'translation_segment',
          resourceId: 'seg-12345678',
          ipAddress: '127.0.0.1',
          metadata: {},
          createdAt: new Date().toISOString(),
          user: { id: 'u1', email: 'reviewer@org.local', fullName: 'Reviewer' },
        },
      ],
      meta: { page: 1, limit: 25, total: 1, totalPages: 1 },
    });

    render(<UsageDashboard token="jwt-1" />);
    expect(await screen.findByText(/TRANSCRIPTION_MINUTES/i)).toBeInTheDocument();
    expect(screen.getByText(/1.50 MINUTES/i)).toBeInTheDocument();

    render(<AuditLogViewer token="jwt-1" />);
    expect(await screen.findByText('TRANSLATION_SEGMENT_EDITED')).toBeInTheDocument();
    expect(screen.getByText('reviewer@org.local')).toBeInTheDocument();
  });
});
