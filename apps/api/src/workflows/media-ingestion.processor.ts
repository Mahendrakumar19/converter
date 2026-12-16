import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { Job, UnrecoverableError } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { UsageService } from '../usage/usage.service';
import {
  MEDIA_INGESTION_QUEUE,
  MediaIngestionJobPayload,
} from './workflows.constants';

interface ValidationApiResponse {
  valid: boolean;
  durationSeconds: number;
  width: number;
  height: number;
  frameRate: number;
  videoCodec: string;
  audioCodec: string | null;
  hasAudioStream: boolean;
  containerFormat: string;
  fileSizeBytes: number;
  metadata: Record<string, unknown>;
}

interface ExtractAudioApiResponse {
  bucket: string;
  extractedAudioKey: string;
  sampleRate: number;
  channels: number;
  codec: string;
  durationSeconds: number;
  fileSizeBytes: number;
  requestId: string;
}

class NonRetryableProcessingError extends UnrecoverableError {
  constructor(
    public readonly errorCode: string,
    message: string,
  ) {
    super(message);
  }
}

@Processor(MEDIA_INGESTION_QUEUE)
export class MediaIngestionProcessor extends WorkerHost {
  private readonly logger = new Logger(MediaIngestionProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly storageService: StorageService,
    @Optional() private readonly usageService?: UsageService,
  ) {
    super();
  }

  async process(job: Job<MediaIngestionJobPayload>): Promise<void> {
    const { workflowId, mediaAssetId, organizationId, projectId, correlationId } =
      job.data;
    const attempt = job.attemptsMade + 1;

    this.logger.log(
      `[${correlationId}] Starting media ingestion workflow=${workflowId} asset=${mediaAssetId} attempt=${attempt}`,
    );

    const mediaAsset = await this.prisma.mediaAsset.findFirst({
      where: { id: mediaAssetId, organizationId },
    });

    if (!mediaAsset) {
      throw new NonRetryableProcessingError(
        'MEDIA_ASSET_NOT_FOUND',
        'Media asset record not found for workflow.',
      );
    }

    if (mediaAsset.status === 'COMPLETED' && mediaAsset.extractedAudioStorageKey) {
      this.logger.log(
        `[${correlationId}] Media asset ${mediaAssetId} already completed; skipping idempotently.`,
      );
      return;
    }

    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.workflow.update({
        where: { id: workflowId },
        data: {
          status: 'VALIDATING',
          progressPercentage: 25,
          startedAt: now,
          errorCode: null,
          errorMessage: null,
        },
      }),
      this.prisma.mediaAsset.update({
        where: { id: mediaAssetId },
        data: { status: 'VALIDATING', errorMessage: null },
      }),
      this.prisma.workflowTask.updateMany({
        where: {
          workflowId,
          taskType: { in: ['MEDIA_VALIDATION', 'VIDEO_METADATA_EXTRACTION'] },
        },
        data: { status: 'RUNNING', attempts: attempt, startedAt: now },
      }),
    ]);

    const validation = await this.callAiEngine<ValidationApiResponse>(
      '/internal/media/validate',
      {
        media_asset_id: mediaAssetId,
        bucket: mediaAsset.storageBucket,
        object_key: mediaAsset.originalStorageKey,
        expected_size_bytes: Number(mediaAsset.fileSizeBytes),
      },
      correlationId,
    );

    await this.prisma.$transaction([
      this.prisma.mediaAsset.update({
        where: { id: mediaAssetId },
        data: {
          durationSeconds: validation.durationSeconds,
          width: validation.width,
          height: validation.height,
          frameRate: validation.frameRate,
          videoCodec: validation.videoCodec,
          audioCodec: validation.audioCodec,
          metadata: validation.metadata as Prisma.InputJsonValue,
          status: 'EXTRACTING_AUDIO',
        },
      }),
      this.prisma.workflowTask.updateMany({
        where: {
          workflowId,
          taskType: { in: ['MEDIA_VALIDATION', 'VIDEO_METADATA_EXTRACTION'] },
        },
        data: {
          status: 'COMPLETED',
          completedAt: new Date(),
          outputMetadata: validation as unknown as Prisma.InputJsonValue,
        },
      }),
      this.prisma.workflow.update({
        where: { id: workflowId },
        data: {
          status: 'EXTRACTING_AUDIO',
          progressPercentage: 60,
        },
      }),
      this.prisma.workflowTask.updateMany({
        where: {
          workflowId,
          taskType: { in: ['AUDIO_EXTRACTION', 'AUDIO_STORAGE'] },
        },
        data: {
          status: 'RUNNING',
          attempts: attempt,
          startedAt: new Date(),
        },
      }),
    ]);

    const targetAudioKey = this.storageService.buildExtractedAudioKey(
      organizationId,
      projectId,
      mediaAssetId,
    );

    const extraction = await this.callAiEngine<ExtractAudioApiResponse>(
      '/internal/media/extract-audio',
      {
        media_asset_id: mediaAssetId,
        bucket: mediaAsset.storageBucket,
        source_object_key: mediaAsset.originalStorageKey,
        target_audio_key: targetAudioKey,
        sample_rate: 16000,
        channels: 1,
      },
      correlationId,
    );

    const completedAt = new Date();
    await this.prisma.$transaction([
      this.prisma.mediaAsset.update({
        where: { id: mediaAssetId },
        data: {
          extractedAudioStorageKey: extraction.extractedAudioKey,
          audioSampleRate: extraction.sampleRate,
          audioChannels: extraction.channels,
          status: 'COMPLETED',
          errorMessage: null,
        },
      }),
      this.prisma.workflowTask.updateMany({
        where: {
          workflowId,
          taskType: {
            in: [
              'AUDIO_EXTRACTION',
              'AUDIO_STORAGE',
              'MEDIA_INGESTION_COMPLETED',
            ],
          },
        },
        data: {
          status: 'COMPLETED',
          completedAt,
          outputMetadata: extraction as unknown as Prisma.InputJsonValue,
        },
      }),
      this.prisma.workflow.update({
        where: { id: workflowId },
        data: {
          status: 'COMPLETED',
          progressPercentage: 100,
          completedAt,
          errorCode: null,
          errorMessage: null,
        },
      }),
    ]);

    if (this.usageService) {
      await this.usageService.recordIdempotent({
        organizationId,
        projectId,
        userId: mediaAsset.createdBy,
        workflowId,
        resourceType: 'VIDEO_DURATION_SECONDS',
        operationType: 'AUDIO_EXTRACTION',
        quantity: validation.durationSeconds,
        unit: 'SECONDS',
        provider: 'ffprobe',
        idempotencyKey: `usage:video_duration:${mediaAssetId}`,
      });
      await this.usageService.recordIdempotent({
        organizationId,
        projectId,
        userId: mediaAsset.createdBy,
        workflowId,
        resourceType: 'AUDIO_DURATION_SECONDS',
        operationType: 'AUDIO_EXTRACTION',
        quantity: extraction.durationSeconds,
        unit: 'SECONDS',
        provider: 'ffmpeg',
        idempotencyKey: `usage:audio_duration:${mediaAssetId}`,
      });
    }

    this.logger.log(
      `[${correlationId}] Completed media ingestion workflow=${workflowId} asset=${mediaAssetId}`,
    );
  }

  @OnWorkerEvent('failed')
  async onFailed(
    job: Job<MediaIngestionJobPayload> | undefined,
    error: Error,
  ): Promise<void> {
    if (!job) {
      return;
    }

    const { workflowId, mediaAssetId, correlationId } = job.data;
    const maxAttempts = job.opts.attempts ?? 3;
    const isUnrecoverable =
      error instanceof UnrecoverableError ||
      error.name === 'UnrecoverableError' ||
      error.name === 'NonRetryableProcessingError';
    const isFinalFailure = isUnrecoverable || job.attemptsMade >= maxAttempts;

    const errorCode =
      error instanceof NonRetryableProcessingError
        ? error.errorCode
        : 'MEDIA_PROCESSING_ERROR';
    const sanitizedMessage = error.message.slice(0, 500);

    this.logger.error(
      `[${correlationId}] Workflow=${workflowId} failed (attempt ${job.attemptsMade}/${maxAttempts}, final=${isFinalFailure}): ${sanitizedMessage}`,
    );

    const nextStatus = isFinalFailure ? 'FAILED' : 'RETRYING';

    await this.prisma.$transaction([
      this.prisma.workflow.update({
        where: { id: workflowId },
        data: {
          status: nextStatus,
          errorCode,
          errorMessage: sanitizedMessage,
        },
      }),
      this.prisma.mediaAsset.update({
        where: { id: mediaAssetId },
        data: {
          status: nextStatus,
          errorMessage: sanitizedMessage,
        },
      }),
      this.prisma.workflowTask.updateMany({
        where: { workflowId, status: 'RUNNING' },
        data: {
          status: isFinalFailure ? 'FAILED' : 'RETRYING',
          errorMessage: sanitizedMessage,
        },
      }),
    ]);
  }

  private async callAiEngine<T>(
    path: string,
    body: Record<string, unknown>,
    correlationId: string,
  ): Promise<T> {
    const baseUrl = this.configService.get<string>(
      'aiEngine.url',
      'http://localhost:8000',
    );
    const token = this.configService.get<string>('aiEngine.internalToken', '');
    const timeoutMs = this.configService.get<number>(
      'aiEngine.timeoutMs',
      300000,
    );

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(`${baseUrl}${path}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Internal-Token': token,
          'X-Request-ID': correlationId,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      const payload = (await response.json().catch(() => ({}))) as Record<
        string,
        unknown
      >;

      if (!response.ok) {
        const detail =
          (payload.detail as Record<string, unknown> | undefined) ?? payload;
        const errorCode =
          typeof detail.errorCode === 'string'
            ? detail.errorCode
            : `AI_ENGINE_HTTP_${response.status}`;
        const message =
          typeof detail.message === 'string'
            ? detail.message
            : typeof payload.detail === 'string'
              ? payload.detail
              : `AI Engine request failed with status ${response.status}`;

        if (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429) {
          throw new NonRetryableProcessingError(errorCode, message);
        }

        throw new Error(`${errorCode}: ${message}`);
      }

      return payload as T;
    } finally {
      clearTimeout(timer);
    }
  }
}
