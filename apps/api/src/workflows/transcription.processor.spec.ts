import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { Job, UnrecoverableError } from 'bullmq';
import configuration from '../config/configuration';
import { PrismaService } from '../prisma/prisma.service';
import { TranscriptionProcessor } from './transcription.processor';
import { TranscriptionJobPayload } from './workflows.constants';

describe('TranscriptionProcessor', () => {
  let processor: TranscriptionProcessor;
  let prismaMock: {
    mediaAsset: { findFirst: jest.Mock };
    transcript: {
      findUnique: jest.Mock;
      delete: jest.Mock;
      create: jest.Mock;
    };
    transcriptSegment: { createMany: jest.Mock };
    workflow: { update: jest.Mock };
    workflowTask: { updateMany: jest.Mock };
    $transaction: jest.Mock;
  };

  beforeEach(async () => {
    prismaMock = {
      mediaAsset: { findFirst: jest.fn() },
      transcript: {
        findUnique: jest.fn().mockResolvedValue(null),
        delete: jest.fn(),
        create: jest.fn().mockResolvedValue({ id: 'tr-db-1' }),
      },
      transcriptSegment: { createMany: jest.fn() },
      workflow: { update: jest.fn().mockResolvedValue({}) },
      workflowTask: { updateMany: jest.fn().mockResolvedValue({}) },
      $transaction: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [configuration],
        }),
      ],
      providers: [
        TranscriptionProcessor,
        { provide: PrismaService, useValue: prismaMock },
      ],
    }).compile();

    processor = module.get<TranscriptionProcessor>(TranscriptionProcessor);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('persists transcript and ordered segments from AI Engine result', async () => {
    prismaMock.mediaAsset.findFirst.mockResolvedValue({
      id: 'media-1',
      organizationId: 'org-1',
      storageBucket: 'localization-media',
      extractedAudioStorageKey: 'organizations/org-1/projects/p/extracted-audio/a.wav',
    });

    prismaMock.$transaction.mockImplementation(
      async (input: unknown) => {
        if (typeof input === 'function') {
          return (input as (tx: typeof prismaMock) => Promise<unknown>)(prismaMock);
        }
        return Promise.all(input as Promise<unknown>[]);
      },
    );

    const fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ jobId: 'wf-1', status: 'QUEUED' }), {
          status: 202,
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({
          jobId: 'wf-1', status: 'RUNNING', stage: 'TRANSCRIBING', decodedPercent: 50,
        }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            jobId: 'wf-1',
            status: 'COMPLETED',
            stage: 'COMPLETED',
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            jobId: 'wf-1',
            mediaAssetId: 'media-1',
            organizationId: 'org-1',
            detectedLanguage: 'en',
            languageName: 'English',
            languageConfidence: 0.98,
            languageWarning: null,
            modelName: 'faster-whisper-small',
            modelVersion: 'cpu:int8',
            durationSeconds: 60.0,
            processingDurationMs: 4200,
            fullText: 'Hello world.',
            wordCount: 2,
            segments: [
              {
                segmentIndex: 0,
                startTime: 0.1,
                endTime: 1.2,
                text: 'Hello world.',
                confidence: -0.15,
                words: [{ word: 'Hello', start: 0.1, end: 0.6, probability: 0.99 }],
              },
            ],
          }),
          { status: 200 },
        ),
      );

    const job = {
      attemptsMade: 0,
      data: {
        workflowId: 'wf-1',
        mediaAssetId: 'media-1',
        organizationId: 'org-1',
        projectId: 'proj-1',
        language: null,
        correlationId: 'corr-1',
      },
    } as Job<TranscriptionJobPayload>;

    await processor.process(job);

    expect(fetchSpy).toHaveBeenCalledTimes(4);
    expect(prismaMock.workflow.update).toHaveBeenCalledWith({
      where: { id: 'wf-1' },
      data: { progressPercentage: 82 },
    });
    expect(prismaMock.transcript.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          detectedLanguage: 'en',
          modelName: 'faster-whisper-small',
          fullText: 'Hello world.',
        }),
      }),
    );
    expect(prismaMock.transcriptSegment.createMany).toHaveBeenCalledTimes(1);
  });

  it('throws UnrecoverableError on non-retryable AI Engine failure and marks FAILED', async () => {
    prismaMock.mediaAsset.findFirst.mockResolvedValue({
      id: 'media-1',
      organizationId: 'org-1',
      storageBucket: 'localization-media',
      extractedAudioStorageKey: 'organizations/org-1/projects/p/extracted-audio/a.wav',
    });

    jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ jobId: 'wf-1', status: 'QUEUED' }), {
          status: 202,
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            jobId: 'wf-1',
            status: 'FAILED',
            stage: 'FAILED',
            errorCode: 'EMPTY_AUDIO_FILE',
            errorMessage: 'Audio file is empty.',
            retryable: false,
          }),
          { status: 200 },
        ),
      );

    const job = {
      attemptsMade: 0,
      opts: { attempts: 3 },
      data: {
        workflowId: 'wf-1',
        mediaAssetId: 'media-1',
        organizationId: 'org-1',
        projectId: 'proj-1',
        correlationId: 'corr-1',
      },
    } as Job<TranscriptionJobPayload>;

    await expect(processor.process(job)).rejects.toThrow(UnrecoverableError);

    prismaMock.$transaction.mockResolvedValue([]);
    await processor.onFailed(job, new UnrecoverableError('Audio file is empty.'));
    expect(prismaMock.workflow.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'FAILED' }),
      }),
    );
  });
});
