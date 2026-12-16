import { NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { WorkflowsService } from '../workflows/workflows.service';
import { TranscriptionsService } from './transcriptions.service';

describe('TranscriptionsService', () => {
  let service: TranscriptionsService;
  let prismaMock: {
    mediaAsset: { findFirst: jest.Mock };
    transcript: { findFirst: jest.Mock };
    transcriptSegment: { findMany: jest.Mock; count: jest.Mock };
    workflow: { findFirst: jest.Mock };
    $transaction: jest.Mock;
  };
  let workflowsMock: { enqueueTranscription: jest.Mock };
  let auditMock: { record: jest.Mock };

  beforeEach(async () => {
    prismaMock = {
      mediaAsset: { findFirst: jest.fn() },
      transcript: { findFirst: jest.fn() },
      transcriptSegment: { findMany: jest.fn(), count: jest.fn() },
      workflow: { findFirst: jest.fn() },
      $transaction: jest.fn(),
    };
    workflowsMock = {
      enqueueTranscription: jest.fn().mockResolvedValue({
        workflow: { id: 'wf-tr-1', status: 'QUEUED' },
        duplicate: false,
      }),
    };
    auditMock = { record: jest.fn().mockResolvedValue(undefined) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TranscriptionsService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: WorkflowsService, useValue: workflowsMock },
        { provide: AuditService, useValue: auditMock },
      ],
    }).compile();

    service = module.get<TranscriptionsService>(TranscriptionsService);
  });

  it('enforces tenant isolation when starting transcription', async () => {
    prismaMock.mediaAsset.findFirst.mockResolvedValue(null);

    await expect(
      service.startForVideo('org-2', 'user-2', 'media-1', {}),
    ).rejects.toThrow(NotFoundException);
  });

  it('starts transcription and records audit log', async () => {
    prismaMock.mediaAsset.findFirst.mockResolvedValue({
      id: 'media-1',
      organizationId: 'org-1',
      status: 'COMPLETED',
      extractedAudioStorageKey: 'organizations/org-1/projects/p/extracted-audio/a.wav',
    });

    const result = await service.startForVideo(
      'org-1',
      'user-1',
      'media-1',
      { language: 'en' },
      '127.0.0.1',
    );

    expect(result.workflow.id).toBe('wf-tr-1');
    expect(result.duplicate).toBe(false);
    expect(auditMock.record).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'org-1',
        action: 'TRANSCRIPTION_REQUESTED',
      }),
    );
  });

  it('returns paginated transcript segments scoped to organization', async () => {
    prismaMock.transcript.findFirst.mockResolvedValue({ id: 'tr-1' });
    prismaMock.$transaction.mockResolvedValue([
      [{ id: 'seg-1', segmentIndex: 0, startTime: 0.1, endTime: 1.5, text: 'Hello' }],
      1,
    ]);

    const res = await service.getTranscriptSegments('org-1', 'tr-1', {
      page: '1',
      limit: '50',
      q: 'Hello',
    });

    expect(res.data).toHaveLength(1);
    expect(res.meta.total).toBe(1);
  });
});
