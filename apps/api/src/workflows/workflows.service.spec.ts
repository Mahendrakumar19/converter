import { Test, TestingModule } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MediaAsset, Transcript } from '@prisma/client';
import configuration from '../config/configuration';
import { PrismaService } from '../prisma/prisma.service';
import {
  MEDIA_INGESTION_QUEUE,
  TRANSCRIPTION_QUEUE,
  TRANSLATION_QUEUE,
} from './workflows.constants';
import { WorkflowsService } from './workflows.service';

describe('WorkflowsService', () => {
  let service: WorkflowsService;
  let prismaMock: {
    workflow: {
      findUnique: jest.Mock;
      create: jest.Mock;
      findUniqueOrThrow: jest.Mock;
      delete: jest.Mock;
      update: jest.Mock;
    };
    workflowTask: { createMany: jest.Mock; updateMany: jest.Mock };
    transcriptSegment: { count: jest.Mock };
    translation: {
      findFirst: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
    };
    $transaction: jest.Mock;
  };
  let ingestionQueueMock: { add: jest.Mock };
  let transcriptionQueueMock: { add: jest.Mock };
  let translationQueueMock: { add: jest.Mock; getJob: jest.Mock };

  beforeEach(async () => {
    prismaMock = {
      workflow: {
        findUnique: jest.fn(),
        create: jest.fn(),
        findUniqueOrThrow: jest.fn(),
        delete: jest.fn(),
        update: jest.fn(),
      },
      workflowTask: {
        createMany: jest.fn(),
        updateMany: jest.fn(),
      },
      transcriptSegment: {
        count: jest.fn().mockResolvedValue(7),
      },
      translation: {
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      $transaction: jest.fn(),
    };

    ingestionQueueMock = { add: jest.fn().mockResolvedValue({ id: 'wf-1' }) };
    transcriptionQueueMock = { add: jest.fn().mockResolvedValue({ id: 'tr-1' }) };
    translationQueueMock = {
      add: jest.fn().mockResolvedValue({ id: 'tl-1' }),
      getJob: jest.fn().mockResolvedValue(null),
    };

    const module: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [configuration],
        }),
      ],
      providers: [
        WorkflowsService,
        { provide: PrismaService, useValue: prismaMock },
        {
          provide: getQueueToken(MEDIA_INGESTION_QUEUE),
          useValue: ingestionQueueMock,
        },
        {
          provide: getQueueToken(TRANSCRIPTION_QUEUE),
          useValue: transcriptionQueueMock,
        },
        {
          provide: getQueueToken(TRANSLATION_QUEUE),
          useValue: translationQueueMock,
        },
      ],
    }).compile();

    service = module.get<WorkflowsService>(WorkflowsService);
  });

  it('creates workflow with 5 tasks and enqueues BullMQ job', async () => {
    prismaMock.workflow.findUnique.mockResolvedValue(null);
    const createdWorkflow = {
      id: 'wf-1',
      status: 'QUEUED',
      progressPercentage: 10,
      tasks: [{ taskType: 'MEDIA_VALIDATION' }],
    };

    prismaMock.$transaction.mockImplementation(
      async (fn: (tx: typeof prismaMock) => Promise<unknown>) =>
        fn({
          ...prismaMock,
          workflow: {
            ...prismaMock.workflow,
            create: jest.fn().mockResolvedValue({ id: 'wf-1' }),
            findUniqueOrThrow: jest.fn().mockResolvedValue(createdWorkflow),
          },
          workflowTask: {
            ...prismaMock.workflowTask,
            createMany: jest.fn().mockResolvedValue({ count: 5 }),
          },
        }),
    );

    const asset = {
      id: 'media-1',
      organizationId: 'org-1',
      projectId: 'proj-1',
      originalStorageKey: 'organizations/org-1/projects/proj-1/originals/a.mp4',
    } as MediaAsset;

    const workflow = await service.enqueueMediaIngestion(asset, 'corr-1');

    expect(workflow.id).toBe('wf-1');
    expect(ingestionQueueMock.add).toHaveBeenCalledTimes(1);
  });

  it('prevents duplicate job creation if workflow already exists', async () => {
    prismaMock.workflow.findUnique.mockResolvedValue({
      id: 'wf-existing',
      status: 'VALIDATING',
      tasks: [],
    });

    const asset = { id: 'media-1' } as MediaAsset;
    const workflow = await service.enqueueMediaIngestion(asset);

    expect(workflow.id).toBe('wf-existing');
    expect(ingestionQueueMock.add).not.toHaveBeenCalled();
  });

  it('rejects transcription when media ingestion is incomplete', async () => {
    const asset = {
      id: 'media-1',
      status: 'VALIDATING',
      extractedAudioStorageKey: null,
    } as MediaAsset;

    await expect(service.enqueueTranscription(asset)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('enqueues translation job and prevents duplicates for same transcript + language', async () => {
    prismaMock.translation.findFirst.mockResolvedValueOnce(null);
    const createdTranslation = {
      id: 'tl-1',
      version: 1,
      status: 'QUEUED',
      targetLanguage: 'hi',
    };
    const createdWorkflow = {
      id: 'wf-tl-1',
      status: 'QUEUED',
      progressPercentage: 5,
      tasks: [],
    };

    prismaMock.$transaction.mockImplementation(
      async (fn: (tx: typeof prismaMock) => Promise<unknown>) =>
        fn({
          ...prismaMock,
          workflow: {
            ...prismaMock.workflow,
            create: jest.fn().mockResolvedValue({ id: 'wf-tl-1' }),
            findUniqueOrThrow: jest.fn().mockResolvedValue(createdWorkflow),
          },
          workflowTask: {
            ...prismaMock.workflowTask,
            createMany: jest.fn().mockResolvedValue({ count: 7 }),
          },
          translation: {
            ...prismaMock.translation,
            create: jest.fn().mockResolvedValue(createdTranslation),
          },
        }),
    );

    const transcript = {
      id: 'tr-1',
      organizationId: 'org-1',
      projectId: 'proj-1',
      mediaAssetId: 'media-1',
      detectedLanguage: 'en',
      status: 'COMPLETED',
    } as Transcript;

    const first = await service.enqueueTranslation({
      transcript,
      targetLanguage: 'hi',
    });
    expect(first.duplicate).toBe(false);
    expect(translationQueueMock.add).toHaveBeenCalledTimes(1);

    prismaMock.translation.findFirst.mockResolvedValueOnce({
      ...createdTranslation,
      workflow: createdWorkflow,
    });
    const second = await service.enqueueTranslation({
      transcript,
      targetLanguage: 'hi',
    });
    expect(second.duplicate).toBe(true);
    expect(translationQueueMock.add).toHaveBeenCalledTimes(1);
  });

  it('retries failed translation and rejects retrying completed translation without failures', async () => {
    prismaMock.translation.findFirst.mockResolvedValueOnce({
      id: 'tl-1',
      organizationId: 'org-1',
      projectId: 'proj-1',
      sourceTranscriptId: 'tr-1',
      workflowId: 'wf-tl-1',
      status: 'COMPLETED',
      completedSegments: 7,
      failedSegments: 0,
    });

    await expect(service.retryTranslation('org-1', 'tl-1')).rejects.toThrow(
      ConflictException,
    );

    prismaMock.translation.findFirst.mockResolvedValueOnce({
      id: 'tl-1',
      organizationId: 'org-1',
      projectId: 'proj-1',
      sourceTranscriptId: 'tr-1',
      workflowId: 'wf-tl-1',
      status: 'FAILED',
      completedSegments: 0,
      failedSegments: 7,
    });
    prismaMock.$transaction.mockImplementation(
      async (fn: (tx: typeof prismaMock) => Promise<unknown>) =>
        fn({
          ...prismaMock,
          translation: {
            ...prismaMock.translation,
            update: jest.fn().mockResolvedValue({
              id: 'tl-1',
              sourceTranscriptId: 'tr-1',
              projectId: 'proj-1',
              status: 'QUEUED',
            }),
          },
          workflow: {
            ...prismaMock.workflow,
            update: jest.fn().mockResolvedValue({}),
            findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'wf-tl-1', tasks: [] }),
          },
          workflowTask: {
            ...prismaMock.workflowTask,
            updateMany: jest.fn().mockResolvedValue({}),
          },
        }),
    );

    const retried = await service.retryTranslation('org-1', 'tl-1');
    expect(retried.translation.status).toBe('QUEUED');
    expect(translationQueueMock.add).toHaveBeenCalledTimes(1);
  });

  it('cancels queued translation and removes BullMQ job', async () => {
    const removeMock = jest.fn().mockResolvedValue(undefined);
    translationQueueMock.getJob.mockResolvedValue({ remove: removeMock });
    prismaMock.translation.findFirst.mockResolvedValue({
      id: 'tl-1',
      organizationId: 'org-1',
      workflowId: 'wf-tl-1',
      version: 1,
      status: 'QUEUED',
    });
    prismaMock.$transaction.mockImplementation(
      async (fn: (tx: typeof prismaMock) => Promise<unknown>) =>
        fn({
          ...prismaMock,
          translation: {
            ...prismaMock.translation,
            update: jest.fn().mockResolvedValue({ id: 'tl-1', status: 'CANCELLED' }),
          },
          workflow: {
            ...prismaMock.workflow,
            update: jest.fn().mockResolvedValue({}),
          },
          workflowTask: {
            ...prismaMock.workflowTask,
            updateMany: jest.fn().mockResolvedValue({}),
          },
        }),
    );

    const cancelled = await service.cancelTranslation('org-1', 'tl-1');
    expect(cancelled.status).toBe('CANCELLED');
    expect(removeMock).toHaveBeenCalledTimes(1);
  });
});
