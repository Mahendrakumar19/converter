import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MediaAsset, MediaAssetStatus, Prisma } from '@prisma/client';
import { extname } from 'path';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectsService } from '../projects/projects.service';
import { StorageService } from '../storage/storage.service';
import { REVIEWED_DUB_FILES, reviewedDubPrefix } from './reviewed-dubbing.files';
import { UsageService } from '../usage/usage.service';
import { WorkflowsService } from '../workflows/workflows.service';
import {
  CompleteUploadDto,
  InitiateUploadDto,
  ListVideosQueryDto,
} from './dto/video.dto';

@Injectable()
export class VideosService {
  private readonly logger = new Logger(VideosService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly storageService: StorageService,
    private readonly projectsService: ProjectsService,
    private readonly workflowsService: WorkflowsService,
    private readonly auditService: AuditService,
    @Optional() private readonly usageService?: UsageService,
  ) {}

  async initiateUpload(
    organizationId: string,
    userId: string,
    dto: InitiateUploadDto,
    ipAddress?: string,
  ) {
    await this.projectsService.findOneOrThrow(organizationId, dto.projectId);

    const maxSizeBytes = this.configService.get<number>(
      'media.maxUploadSizeBytes',
      2048 * 1024 * 1024,
    );
    const allowedExtensions = this.configService.get<string[]>(
      'media.allowedExtensions',
      ['mp4', 'mov', 'mkv'],
    );
    const allowedMimeTypes = this.configService.get<string[]>(
      'media.allowedMimeTypes',
      ['video/mp4', 'video/quicktime', 'video/x-matroska'],
    );

    const ext = extname(dto.filename).replace('.', '').toLowerCase();
    if (!ext || !allowedExtensions.includes(ext)) {
      throw new BadRequestException({
        errorCode: 'UNSUPPORTED_VIDEO_EXTENSION',
        message: `Unsupported file extension. Allowed: ${allowedExtensions.join(', ')}.`,
      });
    }

    const normalizedMime = dto.contentType.trim().toLowerCase();
    if (!allowedMimeTypes.includes(normalizedMime)) {
      throw new BadRequestException({
        errorCode: 'UNSUPPORTED_MEDIA_TYPE',
        message: `Unsupported content type '${dto.contentType}'.`,
      });
    }

    if (dto.fileSizeBytes <= 0 || dto.fileSizeBytes > maxSizeBytes) {
      throw new BadRequestException({
        errorCode: 'FILE_SIZE_OUT_OF_RANGE',
        message: `File size must be between 1 byte and ${maxSizeBytes} bytes.`,
      });
    }

    const { objectKey, storedFilename } =
      this.storageService.buildOriginalVideoKey(
        organizationId,
        dto.projectId,
        ext,
      );

    const bucket = this.storageService.getBucketName();

    const mediaAsset = await this.prisma.mediaAsset.create({
      data: {
        organizationId,
        projectId: dto.projectId,
        originalFilename: dto.filename.trim(),
        storedFilename,
        mimeType: normalizedMime,
        fileExtension: ext,
        fileSizeBytes: BigInt(dto.fileSizeBytes),
        storageBucket: bucket,
        originalStorageKey: objectKey,
        status: 'UPLOADING',
        createdBy: userId,
      },
    });

    const presigned = await this.storageService.createPresignedUploadUrl(
      objectKey,
      normalizedMime,
    );

    await this.auditService.record({
      organizationId,
      userId,
      action: 'VIDEO_UPLOAD_INITIATED',
      resourceType: 'media_asset',
      resourceId: mediaAsset.id,
      ipAddress,
      metadata: {
        projectId: dto.projectId,
        fileExtension: ext,
        fileSizeBytes: dto.fileSizeBytes,
      },
    });

    return {
      mediaAssetId: mediaAsset.id,
      uploadUrl: presigned.url,
      objectKey,
      expiresIn: presigned.expiresIn,
    };
  }

  async completeUpload(
    organizationId: string,
    userId: string,
    dto: CompleteUploadDto,
    ipAddress?: string,
  ) {
    const mediaAsset = await this.prisma.mediaAsset.findFirst({
      where: { id: dto.mediaAssetId, organizationId },
    });

    if (!mediaAsset) {
      throw new NotFoundException({
        errorCode: 'MEDIA_ASSET_NOT_FOUND',
        message: 'Media asset not found in your organization.',
      });
    }

    const alreadyProcessingStatuses: MediaAssetStatus[] = [
      'UPLOADED',
      'VALIDATING',
      'EXTRACTING_AUDIO',
      'COMPLETED',
    ];

    if (alreadyProcessingStatuses.includes(mediaAsset.status)) {
      const existingWorkflow =
        await this.workflowsService.enqueueMediaIngestion(mediaAsset);
      return {
        mediaAsset: this.serializeMediaAsset(mediaAsset),
        workflow: existingWorkflow,
        duplicate: true,
      };
    }

    const objectMeta = await this.storageService.headObject(
      mediaAsset.originalStorageKey,
    );

    if (!objectMeta.exists) {
      throw new BadRequestException({
        errorCode: 'STORAGE_OBJECT_MISSING',
        message:
          'Uploaded video object was not found in storage. Upload the file before completing.',
      });
    }

    const maxSizeBytes = this.configService.get<number>(
      'media.maxUploadSizeBytes',
      2048 * 1024 * 1024,
    );
    const actualSize = objectMeta.contentLength ?? 0;

    if (actualSize <= 0 || actualSize > maxSizeBytes) {
      throw new BadRequestException({
        errorCode: 'INVALID_UPLOADED_OBJECT_SIZE',
        message: `Uploaded object size (${actualSize} bytes) is invalid or exceeds limit.`,
      });
    }

    const expectedSize = Number(mediaAsset.fileSizeBytes);
    if (expectedSize !== actualSize) {
      throw new BadRequestException({
        errorCode: 'OBJECT_SIZE_MISMATCH',
        message: `Uploaded object size (${actualSize} bytes) does not match declared size (${expectedSize} bytes).`,
      });
    }

    const updatedAsset = await this.prisma.mediaAsset.update({
      where: { id: mediaAsset.id },
      data: { status: 'UPLOADED', errorMessage: null },
    });

    const workflow =
      await this.workflowsService.enqueueMediaIngestion(updatedAsset);

    await this.auditService.record({
      organizationId,
      userId,
      action: 'VIDEO_UPLOAD_COMPLETED',
      resourceType: 'media_asset',
      resourceId: mediaAsset.id,
      ipAddress,
      metadata: {
        workflowId: workflow.id,
        actualSize,
      },
    });

    if (this.usageService) {
      await this.usageService.recordIdempotent({
        organizationId,
        projectId: mediaAsset.projectId,
        userId,
        workflowId: workflow.id,
        resourceType: 'STORAGE_BYTES',
        operationType: 'UPLOAD',
        quantity: actualSize,
        unit: 'BYTES',
        provider: 's3',
        idempotencyKey: `usage:video_upload:${mediaAsset.id}`,
        metadata: { originalFilename: mediaAsset.originalFilename },
      });
    }

    return {
      mediaAsset: this.serializeMediaAsset(updatedAsset),
      workflow,
      duplicate: false,
    };
  }

  async findAll(organizationId: string, query: ListVideosQueryDto) {
    const page = Math.max(1, parseInt(query.page ?? '1', 10) || 1);
    const limit = Math.min(
      100,
      Math.max(1, parseInt(query.limit ?? '20', 10) || 20),
    );
    const skip = (page - 1) * limit;

    const where: Prisma.MediaAssetWhereInput = {
      organizationId,
      ...(query.projectId ? { projectId: query.projectId } : {}),
      ...(query.status
        ? { status: query.status.toUpperCase() as MediaAssetStatus }
        : {}),
      ...(query.search
        ? {
            originalFilename: {
              contains: query.search.trim(),
              mode: 'insensitive',
            },
          }
        : {}),
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.mediaAsset.findMany({
        where,
        orderBy: { createdAt: query.sortOrder === 'asc' ? 'asc' : 'desc' },
        skip,
        take: limit,
        include: {
          project: { select: { id: true, name: true } },
          workflows: {
            where: { workflowType: 'MEDIA_INGESTION' },
            orderBy: { createdAt: 'desc' },
            take: 1,
            include: { tasks: { orderBy: { createdAt: 'asc' } } },
          },
        },
      }),
      this.prisma.mediaAsset.count({ where }),
    ]);

    return {
      data: items.map((item) => ({
        ...this.serializeMediaAsset(item),
        project: item.project,
        latestWorkflow: item.workflows[0] ?? null,
      })),
      meta: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  async findOne(organizationId: string, id: string) {
    const asset = await this.prisma.mediaAsset.findFirst({
      where: { id, organizationId },
      include: {
        project: { select: { id: true, name: true } },
        workflows: {
          where: { workflowType: 'MEDIA_INGESTION' },
          orderBy: { createdAt: 'desc' },
          take: 1,
          include: { tasks: { orderBy: { createdAt: 'asc' } } },
        },
      },
    });

    if (!asset) {
      throw new NotFoundException({
        errorCode: 'MEDIA_ASSET_NOT_FOUND',
        message: 'Media asset not found in your organization.',
      });
    }

    let videoPreviewUrl: string | null = null;
    let extractedAudioUrl: string | null = null;

    if (
      asset.status !== 'PENDING' &&
      asset.status !== 'UPLOADING' &&
      asset.originalStorageKey
    ) {
      const signedVideo = await this.storageService
        .createPresignedDownloadUrl(asset.originalStorageKey)
        .catch(() => null);
      videoPreviewUrl = signedVideo?.url ?? null;
    }

    if (asset.extractedAudioStorageKey) {
      const signedAudio = await this.storageService
        .createPresignedDownloadUrl(asset.extractedAudioStorageKey)
        .catch(() => null);
      extractedAudioUrl = signedAudio?.url ?? null;
    }

    return {
      ...this.serializeMediaAsset(asset),
      project: asset.project,
      latestWorkflow: asset.workflows[0] ?? null,
      videoPreviewUrl,
      extractedAudioUrl,
    };
  }

  async remove(
    organizationId: string,
    userId: string,
    id: string,
    ipAddress?: string,
  ) {
    const asset = await this.prisma.mediaAsset.findFirst({
      where: { id, organizationId },
      include: { reviewedDubs: { select: { id: true, status: true } } },
    });

    if (!asset) {
      return { deleted: true, id };
    }

    if (
      asset.status === 'VALIDATING' ||
      asset.status === 'EXTRACTING_AUDIO'
    ) {
      throw new ConflictException({
        errorCode: 'MEDIA_ASSET_PROCESSING',
        message:
          'Cannot delete a video while media validation or audio extraction is actively running.',
      });
    }

    const keysToDelete = [asset.originalStorageKey];
    for (const version of asset.reviewedDubs ?? []) {
      if (['QUEUED', 'RENDERING'].includes(version.status)) {
        throw new ConflictException('Wait until reviewed dubbing finishes before deleting this video.');
      }
      const prefix = reviewedDubPrefix(organizationId, asset.id, version.id);
      keysToDelete.push(...Object.values(REVIEWED_DUB_FILES).map((file) => `${prefix}/${file}`));
    }
    if (asset.extractedAudioStorageKey) {
      keysToDelete.push(asset.extractedAudioStorageKey);
    }

    for (const key of keysToDelete) {
      try {
        await this.storageService.deleteObject(key);
      } catch (error) {
        this.logger.warn(
          `Failed deleting storage key ${key}: ${error instanceof Error ? error.message : 'unknown error'}`,
        );
        throw error;
      }
    }

    const removed = await this.prisma.mediaAsset.deleteMany({
      where: { id: asset.id, organizationId },
    });
    if (!removed.count) return { deleted: true, id };

    await this.auditService.record({
      organizationId,
      userId,
      action: 'VIDEO_DELETED',
      resourceType: 'media_asset',
      resourceId: asset.id,
      ipAddress,
      metadata: {
        originalFilename: asset.originalFilename,
      },
    });

    return { deleted: true, id: asset.id };
  }

  private serializeMediaAsset(asset: MediaAsset) {
    return {
      id: asset.id,
      organizationId: asset.organizationId,
      projectId: asset.projectId,
      originalFilename: asset.originalFilename,
      storedFilename: asset.storedFilename,
      mimeType: asset.mimeType,
      fileExtension: asset.fileExtension,
      fileSizeBytes: Number(asset.fileSizeBytes),
      durationSeconds: asset.durationSeconds,
      width: asset.width,
      height: asset.height,
      frameRate: asset.frameRate,
      videoCodec: asset.videoCodec,
      audioCodec: asset.audioCodec,
      originalStorageKey: asset.originalStorageKey,
      extractedAudioStorageKey: asset.extractedAudioStorageKey,
      audioSampleRate: asset.audioSampleRate,
      audioChannels: asset.audioChannels,
      status: asset.status,
      errorMessage: asset.errorMessage,
      metadata: asset.metadata,
      createdBy: asset.createdBy,
      createdAt: asset.createdAt,
      updatedAt: asset.updatedAt,
    };
  }
}
