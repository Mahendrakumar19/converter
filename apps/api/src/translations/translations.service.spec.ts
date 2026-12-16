import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test, TestingModule } from '@nestjs/testing';
import { AuditService } from '../audit/audit.service';
import { RolesGuard } from '../auth/roles.guard';
import { PrismaService } from '../prisma/prisma.service';
import { WorkflowsService } from '../workflows/workflows.service';
import { TranslationsService } from './translations.service';

describe('TranslationsService & RolesGuard', () => {
  let service: TranslationsService;
  let prismaMock: {
    transcript: { findFirst: jest.Mock };
    translation: { findMany: jest.Mock; findFirst: jest.Mock };
    translationSegment: { findMany: jest.Mock; count: jest.Mock };
    $transaction: jest.Mock;
  };
  let workflowsMock: {
    enqueueTranslation: jest.Mock;
    retryTranslation: jest.Mock;
    cancelTranslation: jest.Mock;
  };
  let auditMock: { record: jest.Mock };

  beforeEach(async () => {
    prismaMock = {
      transcript: { findFirst: jest.fn() },
      translation: { findMany: jest.fn(), findFirst: jest.fn() },
      translationSegment: { findMany: jest.fn(), count: jest.fn() },
      $transaction: jest.fn(),
    };
    workflowsMock = {
      enqueueTranslation: jest.fn().mockResolvedValue({
        translation: { id: 'tl-1', targetLanguage: 'hi', version: 1 },
        workflow: { id: 'wf-1', status: 'QUEUED' },
        duplicate: false,
      }),
      retryTranslation: jest.fn().mockResolvedValue({
        translation: { id: 'tl-1', status: 'QUEUED' },
      }),
      cancelTranslation: jest.fn().mockResolvedValue({
        id: 'tl-1',
        status: 'CANCELLED',
      }),
    };
    auditMock = { record: jest.fn().mockResolvedValue(undefined) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TranslationsService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: WorkflowsService, useValue: workflowsMock },
        { provide: AuditService, useValue: auditMock },
      ],
    }).compile();

    service = module.get<TranslationsService>(TranslationsService);
  });

  it('enforces tenant isolation when creating or reading translations', async () => {
    prismaMock.transcript.findFirst.mockResolvedValue(null);
    await expect(
      service.createForTranscript('org-2', 'user-2', 'tr-1', {
        targetLanguage: 'hi',
      }),
    ).rejects.toThrow(NotFoundException);

    prismaMock.translation.findFirst.mockResolvedValue(null);
    await expect(service.getTranslation('org-2', 'tl-1')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('creates translation and logs audit event', async () => {
    prismaMock.transcript.findFirst.mockResolvedValue({
      id: 'tr-1',
      organizationId: 'org-1',
      status: 'COMPLETED',
    });

    const result = await service.createForTranscript(
      'org-1',
      'user-1',
      'tr-1',
      { targetLanguage: 'hi' },
      '127.0.0.1',
    );

    expect(result.translation.id).toBe('tl-1');
    expect(auditMock.record).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'org-1',
        action: 'TRANSLATION_REQUESTED',
      }),
    );
  });

  it('returns paginated translated segments', async () => {
    prismaMock.translation.findFirst.mockResolvedValue({ id: 'tl-1' });
    prismaMock.$transaction.mockResolvedValue([
      [
        {
          id: 'tseg-1',
          segmentIndex: 0,
          sourceText: 'Hello',
          translatedText: 'नमस्ते',
          startTime: 0,
          endTime: 1.5,
          status: 'COMPLETED',
        },
      ],
      1,
    ]);

    const res = await service.getSegments('org-1', 'tl-1', {
      page: '1',
      limit: '50',
      q: 'नमस्ते',
    });

    expect(res.data).toHaveLength(1);
    expect(res.meta.total).toBe(1);
  });

  it('enforces role-based authorization via RolesGuard', () => {
    const reflector = {
      getAllAndOverride: jest
        .fn()
        .mockReturnValue(['Organization Admin', 'Editor']),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);

    const viewerCtx = {
      getHandler: () => ({}),
      getClass: () => ({}),
      switchToHttp: () => ({
        getRequest: () => ({ user: { roleName: 'Viewer' } }),
      }),
    } as unknown as ExecutionContext;
    expect(() => guard.canActivate(viewerCtx)).toThrow(ForbiddenException);

    const editorCtx = {
      getHandler: () => ({}),
      getClass: () => ({}),
      switchToHttp: () => ({
        getRequest: () => ({ user: { roleName: 'Editor' } }),
      }),
    } as unknown as ExecutionContext;
    expect(guard.canActivate(editorCtx)).toBe(true);
  });
});
