import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { Job, UnrecoverableError } from 'bullmq';
import configuration from '../config/configuration';
import { PrismaService } from '../prisma/prisma.service';
import { TranslationProcessor } from './translation.processor';
import { TranslationJobPayload } from './workflows.constants';

describe('TranslationProcessor', () => {
  let processor: TranslationProcessor;
  let prismaMock: {
    translation: {
      findFirst: jest.Mock;
      findUnique: jest.Mock;
      update: jest.Mock;
    };
    transcript: { findFirst: jest.Mock };
    translationSegment: {
      findMany: jest.Mock;
      upsert: jest.Mock;
      count: jest.Mock;
    };
    workflow: { update: jest.Mock };
    workflowTask: { updateMany: jest.Mock };
    $transaction: jest.Mock;
  };

  beforeEach(async () => {
    prismaMock = {
      translation: {
        findFirst: jest.fn(),
        findUnique: jest.fn().mockResolvedValue({ status: 'TRANSLATING' }),
        update: jest.fn().mockResolvedValue({}),
      },
      transcript: { findFirst: jest.fn() },
      translationSegment: {
        findMany: jest.fn().mockResolvedValue([]),
        upsert: jest.fn().mockResolvedValue({}),
        count: jest
          .fn()
          .mockResolvedValueOnce(1)
          .mockResolvedValueOnce(0)
          .mockResolvedValueOnce(1),
      },
      workflow: { update: jest.fn().mockResolvedValue({}) },
      workflowTask: { updateMany: jest.fn().mockResolvedValue({}) },
      $transaction: jest.fn(async (input: unknown) => {
        if (typeof input === 'function') {
          return (input as (tx: typeof prismaMock) => Promise<unknown>)(
            prismaMock,
          );
        }
        return Promise.all(input as Promise<unknown>[]);
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [configuration],
        }),
      ],
      providers: [
        TranslationProcessor,
        { provide: PrismaService, useValue: prismaMock },
      ],
    }).compile();

    processor = module.get<TranslationProcessor>(TranslationProcessor);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('persists translated segments preserving authoritative source timestamps', async () => {
    prismaMock.translation.findFirst.mockResolvedValue({
      id: 'tl-1',
      organizationId: 'org-1',
      sourceLanguage: 'en',
      targetLanguage: 'hi',
      status: 'QUEUED',
      failedSegments: 0,
    });

    prismaMock.transcript.findFirst.mockResolvedValue({
      id: 'tr-1',
      organizationId: 'org-1',
      status: 'COMPLETED',
      project: { glossary: {} },
      segments: [
        {
          id: 'seg-db-0',
          segmentIndex: 0,
          text: 'Welcome to localization.',
          startTime: 0.25,
          endTime: 3.1,
        },
      ],
    });

    jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ jobId: 'tl-1', status: 'QUEUED' }), {
          status: 202,
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            jobId: 'tl-1',
            status: 'COMPLETED',
            stage: 'COMPLETED',
            totalSegments: 1,
            completedSegments: 1,
            failedSegments: 0,
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            jobId: 'tl-1',
            provider: 'ollama',
            model: 'qwen2.5:3b',
            sourceLanguage: 'en',
            targetLanguage: 'hi',
            totalSegments: 1,
            completedSegments: 1,
            failedSegments: 0,
            usageMetadata: { inputTokens: 20, outputTokens: 15 },
            segments: [
              {
                sourceTranscriptSegmentId: 'seg-db-0',
                segmentIndex: 0,
                sourceText: 'Welcome to localization.',
                translatedText: 'लोकलाइजेशन में आपका स्वागत है।',
                startTime: 999, // even if altered, authoritative source timestamps must win
                endTime: 999,
                status: 'COMPLETED',
                warnings: [],
                errorMessage: null,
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
        translationId: 'tl-1',
        transcriptId: 'tr-1',
        organizationId: 'org-1',
        projectId: 'proj-1',
        correlationId: 'corr-tl-1',
      },
    } as Job<TranslationJobPayload>;

    await processor.process(job);

    expect(prismaMock.translationSegment.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          startTime: 0.25,
          endTime: 3.1,
          translatedText: 'लोकलाइजेशन में आपका स्वागत है।',
        }),
      }),
    );
    expect(prismaMock.translation.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'COMPLETED' }),
      }),
    );
  });

  it('marks translation FAILED on UnrecoverableError', async () => {
    prismaMock.translation.findFirst.mockResolvedValue({
      id: 'tl-1',
      organizationId: 'org-1',
      sourceLanguage: 'en',
      targetLanguage: 'hi',
      status: 'QUEUED',
      failedSegments: 0,
    });
    prismaMock.transcript.findFirst.mockResolvedValue(null);

    const job = {
      attemptsMade: 0,
      opts: { attempts: 3 },
      data: {
        workflowId: 'wf-1',
        translationId: 'tl-1',
        transcriptId: 'tr-1',
        organizationId: 'org-1',
        projectId: 'proj-1',
        correlationId: 'corr-tl-fail',
      },
    } as Job<TranslationJobPayload>;

    await expect(processor.process(job)).rejects.toThrow(UnrecoverableError);

    await processor.onFailed(
      job,
      new UnrecoverableError('Source transcript unavailable.'),
    );
    expect(prismaMock.translation.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'FAILED' }),
      }),
    );
  });
});
