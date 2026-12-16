import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { AuditService } from '../audit/audit.service';
import configuration from '../config/configuration';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectsService } from '../projects/projects.service';
import { StorageService } from '../storage/storage.service';
import { WorkflowsService } from '../workflows/workflows.service';
import { VideosService } from './videos.service';

describe('VideosService', () => {
  let service: VideosService;
  let prismaMock: {
    mediaAsset: {
      create: jest.Mock;
      findFirst: jest.Mock;
      update: jest.Mock;
      delete: jest.Mock;
      findMany: jest.Mock;
      count: jest.Mock;
    };
    $transaction: jest.Mock;
  };
  let storageMock: {
    buildOriginalVideoKey: jest.Mock;
    getBucketName: jest.Mock;
    createPresignedUploadUrl: jest.Mock;
    createPresignedDownloadUrl: jest.Mock;
    headObject: jest.Mock;
    deleteObject: jest.Mock;
  };
  let projectsMock: { findOneOrThrow: jest.Mock };
  let workflowsMock: { enqueueMediaIngestion: jest.Mock };
  let auditMock: { record: jest.Mock };

  beforeEach(async () => {
    prismaMock = {
      mediaAsset: {
        create: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
      },
      $transaction: jest.fn(),
    };

    storageMock = {
      buildOriginalVideoKey: jest.fn().mockReturnValue({
        objectKey: 'organizations/org-1/projects/proj-1/originals/uuid.mp4',
        storedFilename: 'uuid.mp4',
      }),
      getBucketName: jest.fn().mockReturnValue('localization-media'),
      createPresignedUploadUrl: jest.fn().mockResolvedValue({
        url: 'http://localhost:9000/presigned-put',
        expiresIn: 900,
      }),
      createPresignedDownloadUrl: jest.fn().mockResolvedValue({
        url: 'http://localhost:9000/presigned-get',
        expiresIn: 900,
      }),
      headObject: jest.fn(),
      deleteObject: jest.fn(),
    };

    projectsMock = {
      findOneOrThrow: jest.fn().mockResolvedValue({ id: 'proj-1' }),
    };

    workflowsMock = {
      enqueueMediaIngestion: jest.fn().mockResolvedValue({
        id: 'wf-1',
        status: 'QUEUED',
        progressPercentage: 10,
        tasks: [],
      }),
    };

    auditMock = {
      record: jest.fn().mockResolvedValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [configuration],
        }),
      ],
      providers: [
        VideosService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: StorageService, useValue: storageMock },
        { provide: ProjectsService, useValue: projectsMock },
        { provide: WorkflowsService, useValue: workflowsMock },
        { provide: AuditService, useValue: auditMock },
      ],
    }).compile();

    service = module.get<VideosService>(VideosService);
  });

  it('initiates upload with valid metadata and randomized object key', async () => {
    prismaMock.mediaAsset.create.mockResolvedValue({
      id: 'media-1',
      organizationId: 'org-1',
      projectId: 'proj-1',
    });

    const result = await service.initiateUpload('org-1', 'user-1', {
      projectId: 'proj-1',
      filename: '../../malicious.mp4',
      contentType: 'video/mp4',
      fileSizeBytes: 1048576,
    });

    expect(result.mediaAssetId).toBe('media-1');
    expect(result.objectKey).toBe(
      'organizations/org-1/projects/proj-1/originals/uuid.mp4',
    );
    expect(result.uploadUrl).toBe('http://localhost:9000/presigned-put');
    expect(auditMock.record).toHaveBeenCalledTimes(1);
  });

  it('rejects unsupported file extension on upload initiation', async () => {
    await expect(
      service.initiateUpload('org-1', 'user-1', {
        projectId: 'proj-1',
        filename: 'payload.exe',
        contentType: 'video/mp4',
        fileSizeBytes: 1024,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('prevents cross-organization access when completing upload', async () => {
    prismaMock.mediaAsset.findFirst.mockResolvedValue(null);

    await expect(
      service.completeUpload('org-2', 'user-2', { mediaAssetId: 'media-1' }),
    ).rejects.toThrow(NotFoundException);
  });

  it('rejects upload completion when object is missing in MinIO', async () => {
    prismaMock.mediaAsset.findFirst.mockResolvedValue({
      id: 'media-1',
      organizationId: 'org-1',
      projectId: 'proj-1',
      originalStorageKey: 'organizations/org-1/projects/proj-1/originals/a.mp4',
      fileSizeBytes: BigInt(1024),
      status: 'UPLOADING',
    });
    storageMock.headObject.mockResolvedValue({ exists: false });

    await expect(
      service.completeUpload('org-1', 'user-1', { mediaAssetId: 'media-1' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('handles duplicate upload completion requests idempotently', async () => {
    prismaMock.mediaAsset.findFirst.mockResolvedValue({
      id: 'media-1',
      organizationId: 'org-1',
      projectId: 'proj-1',
      originalFilename: 'demo.mp4',
      storedFilename: 'uuid.mp4',
      mimeType: 'video/mp4',
      fileExtension: 'mp4',
      fileSizeBytes: BigInt(1024),
      originalStorageKey: 'organizations/org-1/projects/proj-1/originals/a.mp4',
      status: 'UPLOADED',
      metadata: {},
      createdBy: 'user-1',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const result = await service.completeUpload('org-1', 'user-1', {
      mediaAssetId: 'media-1',
    });

    expect(result.duplicate).toBe(true);
    expect(storageMock.headObject).not.toHaveBeenCalled();
    expect(workflowsMock.enqueueMediaIngestion).toHaveBeenCalledTimes(1);
  });

  it('completes upload, verifies size, and enqueues BullMQ job', async () => {
    const baseAsset = {
      id: 'media-1',
      organizationId: 'org-1',
      projectId: 'proj-1',
      originalFilename: 'demo.mp4',
      storedFilename: 'uuid.mp4',
      mimeType: 'video/mp4',
      fileExtension: 'mp4',
      fileSizeBytes: BigInt(2048),
      originalStorageKey: 'organizations/org-1/projects/proj-1/originals/a.mp4',
      status: 'UPLOADING',
      metadata: {},
      createdBy: 'user-1',
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    prismaMock.mediaAsset.findFirst.mockResolvedValue(baseAsset);
    storageMock.headObject.mockResolvedValue({
      exists: true,
      contentLength: 2048,
    });
    prismaMock.mediaAsset.update.mockResolvedValue({
      ...baseAsset,
      status: 'UPLOADED',
    });

    const result = await service.completeUpload('org-1', 'user-1', {
      mediaAssetId: 'media-1',
    });

    expect(result.duplicate).toBe(false);
    expect(result.mediaAsset.status).toBe('UPLOADED');
    expect(result.workflow.id).toBe('wf-1');
    expect(auditMock.record).toHaveBeenCalledTimes(1);
  });
});
