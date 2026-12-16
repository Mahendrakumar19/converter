import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TranscriptViewer } from '@/components/TranscriptViewer';
import { TranscriptSegmentItem, TranscriptSummaryItem } from '@/lib/api-client';

const SAMPLE_TRANSCRIPT: TranscriptSummaryItem = {
  id: 'tr-1',
  organizationId: 'org-1',
  projectId: 'proj-1',
  mediaAssetId: 'media-1',
  workflowId: 'wf-1',
  languageCode: 'en',
  detectedLanguage: 'en',
  languageName: 'English',
  languageConfidence: 0.98,
  languageWarning: null,
  modelName: 'faster-whisper-small',
  modelVersion: 'cpu:int8',
  status: 'COMPLETED',
  fullText: 'Welcome to localization. Speech recognition works.',
  wordCount: 6,
  durationSeconds: 12.5,
  processingDurationMs: 2400,
  segmentCount: 2,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

const SAMPLE_SEGMENTS: TranscriptSegmentItem[] = [
  {
    id: 'seg-1',
    transcriptId: 'tr-1',
    segmentIndex: 0,
    startTime: 0.5,
    endTime: 3.2,
    text: 'Welcome to localization.',
    confidence: -0.15,
    wordsJson: [
      { word: 'Welcome', start: 0.5, end: 1.0, probability: 0.99 },
      { word: 'localization.', start: 1.5, end: 3.2, probability: 0.95 },
    ],
  },
  {
    id: 'seg-2',
    transcriptId: 'tr-1',
    segmentIndex: 1,
    startTime: 3.5,
    endTime: 6.0,
    text: 'Speech recognition works.',
    confidence: -0.12,
    wordsJson: [],
  },
];

describe('TranscriptViewer', () => {
  it('renders detected language, model metadata, and segments', () => {
    render(
      <TranscriptViewer
        transcript={SAMPLE_TRANSCRIPT}
        segments={SAMPLE_SEGMENTS}
        onSeek={vi.fn()}
      />,
    );

    expect(screen.getByText(/English \(en\)/i)).toBeInTheDocument();
    expect(screen.getByText(/98% confidence/i)).toBeInTheDocument();
    expect(screen.getByText(/faster-whisper-small/i)).toBeInTheDocument();
    expect(screen.getByText('Welcome to localization.')).toBeInTheDocument();
    expect(screen.getByText('Speech recognition works.')).toBeInTheDocument();
  });

  it('seeks video when clicking a segment timestamp or word timestamp', () => {
    const onSeek = vi.fn();
    render(
      <TranscriptViewer
        transcript={SAMPLE_TRANSCRIPT}
        segments={SAMPLE_SEGMENTS}
        onSeek={onSeek}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /0:03.5/i }));
    expect(onSeek).toHaveBeenCalledWith(3.5);

    fireEvent.click(
      screen.getByRole('button', { name: /Show Word Timestamps/i }),
    );
    fireEvent.click(screen.getByRole('button', { name: /Welcome/i }));
    expect(onSeek).toHaveBeenCalledWith(0.5);
  });

  it('filters segments when searching within transcript', () => {
    render(
      <TranscriptViewer
        transcript={SAMPLE_TRANSCRIPT}
        segments={SAMPLE_SEGMENTS}
        onSeek={vi.fn()}
      />,
    );

    const searchInput = screen.getByLabelText(/Search within transcript/i);
    fireEvent.change(searchInput, { target: { value: 'recognition' } });

    expect(
      screen.queryByText('Welcome to localization.'),
    ).not.toBeInTheDocument();
    expect(screen.getByText('Speech recognition works.')).toBeInTheDocument();
  });
});
